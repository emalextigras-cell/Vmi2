import test from 'node:test';
import assert from 'node:assert/strict';
import { extractBtsnoopAttNotifications, replayBluetoothNotifications, replayBtsnoopHciCapture } from '../js/modules/bluetooth-replay.js';

function historyFrame(sequence, chunkIndex, payload) {
  const bytes = new Uint8Array(116);
  bytes[0] = 0xA5;
  bytes[1] = 0xB6;
  bytes[2] = 0x30;
  bytes[4] = 110;
  bytes[9] = sequence & 0xFF;
  bytes[10] = sequence >> 8;
  bytes[12] = chunkIndex;
  bytes.set(new TextEncoder().encode(payload), 14);
  let checksum = 0;
  for (let index = 2; index < 114; index++) checksum ^= bytes[index];
  bytes[115] = checksum;
  return bytes;
}


function btsnoopCapture(packets) {
  const size = 16 + packets.reduce((total, packet) => total + 24 + packet.length, 0);
  const bytes = new Uint8Array(size);
  bytes.set([0x62, 0x74, 0x73, 0x6E, 0x6F, 0x6F, 0x70, 0x00]);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 1, false);
  view.setUint32(12, 1002, false);
  let offset = 16;
  packets.forEach((packet, index) => {
    view.setUint32(offset, packet.length, false);
    view.setUint32(offset + 4, packet.length, false);
    view.setUint32(offset + 8, 0, false);
    view.setUint32(offset + 12, 0, false);
    view.setBigUint64(offset + 16, BigInt(0x00dcddb30f2f8000 + index), false);
    offset += 24;
    bytes.set(packet, offset);
    offset += packet.length;
  });
  return bytes;
}

function hciAttNotification(value, attributeHandle = 0x0013) {
  const att = Uint8Array.from([0x1B, attributeHandle & 0xFF, attributeHandle >> 8, ...value]);
  const l2cap = Uint8Array.from([att.length & 0xFF, att.length >> 8, 0x04, 0x00, ...att]);
  const packet = new Uint8Array(5 + l2cap.length);
  packet[0] = 0x02;
  packet[1] = 0x40;
  packet[2] = 0x20;
  packet[3] = l2cap.length & 0xFF;
  packet[4] = l2cap.length >> 8;
  packet.set(l2cap, 5);
  return packet;
}

function hciAttNotificationFragments(value, attributeHandle = 0x0013) {
  const complete = hciAttNotification(value, attributeHandle);
  const first = complete.slice(0, -4);
  const continuation = new Uint8Array(9);
  const connectionHandle = (complete[1] | (complete[2] << 8)) & 0x0FFF;
  continuation[0] = 0x02;
  continuation[1] = connectionHandle & 0xFF;
  continuation[2] = ((connectionHandle >> 8) & 0x0F) | 0x10;
  continuation[3] = 4;
  continuation[4] = 0;
  continuation.set(complete.slice(-4), 5);
  first[3] = (first.length - 5) & 0xFF;
  first[4] = (first.length - 5) >> 8;
  return [first, continuation];
}

const row = '03/12/2026 10:00:00;35;337;1;4;0;28;25;09,3;1;6.4.2;1';
const fragments = [row.slice(0, 20), row.slice(20, 30), row.slice(30, 40), row.slice(40, 50), row.slice(50)];
const metadata = () => Array.from({ length: 25 }, (_, sequence) => ({
  bytes: historyFrame(sequence, 0, 'metadata\r\n')
}));


test('extrait les notifications ATT d’un conteneur btsnoop HCI/H4', () => {
  const notification = historyFrame(0, 0, 'metadata\\r\\n');
  const capture = btsnoopCapture([hciAttNotification(notification)]);
  const extracted = extractBtsnoopAttNotifications(capture);
  assert.equal(extracted.recordCount, 1);
  assert.equal(extracted.aclPackets, 1);
  assert.equal(extracted.attNotifications, 1);
  assert.equal(extracted.frames[0].attributeHandle, 0x0013);
  assert.equal(extracted.frames[0].timestampMicros, 0);
  assert.deepEqual([...extracted.frames[0].bytes], [...notification]);

  const replay = replayBtsnoopHciCapture(capture);
  assert.equal(replay.replay.frames, 1);
  assert.equal(replay.replay.historyFrames, 1);
  assert.equal(replay.replay.gaps, 0);
  assert.equal(replay.captureTruncated, false);
});



test('ignore les fragments ACL de continuation sans les prendre pour une trame ATT autonome', () => {
  const packet = hciAttNotification(historyFrame(0, 0, 'metadata\\r\\n'));
  packet[2] = 0x10;
  const result = extractBtsnoopAttNotifications(btsnoopCapture([packet]));
  assert.equal(result.aclContinuations, 1);
  assert.equal(result.attNotifications, 0);
});
test('conserve une notification complète malgré une longueur L2CAP déclarée supérieure', () => {
  const packet = hciAttNotification(historyFrame(0, 0, 'metadata\\r\\n'));
  packet[5] += 4;
  const result = extractBtsnoopAttNotifications(btsnoopCapture([packet]));
  assert.equal(result.l2capLengthMismatch, 1);
  assert.equal(result.attNotifications, 1);
  assert.equal(result.frames[0].bytes.length, 116);
});
test('réassemble une notification ATT répartie sur un paquet ACL initial et une continuation', () => {
  const notification = historyFrame(25, 0, 'metadata\\r\\n');
  const [first, continuation] = hciAttNotificationFragments(notification);
  const result = extractBtsnoopAttNotifications(btsnoopCapture([first, continuation]));
  assert.equal(result.aclContinuations, 1);
  assert.equal(result.orphanAclContinuations, 0);
  assert.equal(result.incompleteL2cap, 0);
  assert.equal(result.l2capLengthMismatch, 0);
  assert.equal(result.attNotifications, 1);
  assert.deepEqual([...result.frames[0].bytes], [...notification]);
});

test('ne transforme pas un premier fragment ACL incomplet en notification autonome', () => {
  const notification = historyFrame(25, 0, 'metadata\\r\\n');
  const [first] = hciAttNotificationFragments(notification);
  const result = extractBtsnoopAttNotifications(btsnoopCapture([first]));
  assert.equal(result.attNotifications, 0);
  assert.equal(result.incompleteL2cap, 1);
});

test('signale un enregistrement btsnoop tronqué sans inventer de notification', () => {
  const capture = btsnoopCapture([hciAttNotification(historyFrame(0, 0, 'metadata\\r\\n'))]);
  const truncated = capture.slice(0, capture.length - 2);
  const result = extractBtsnoopAttNotifications(truncated);
  assert.equal(result.captureTruncated, true);
  assert.equal(result.attNotifications, 0);
});

test('rejoue cinq fragments historiques et reconstitue une ligne valide', () => {
  const frames = metadata();
  fragments.forEach((payload, index) => {
    frames.push({ bytes: historyFrame(25, index * 10, payload) });
  });
  frames.push({ bytes: historyFrame(26, 0, '\r\n') });

  const result = replayBluetoothNotifications(frames);
  assert.equal(result.frames, 31);
  assert.equal(result.historyFrames, 31);
  assert.equal(result.gaps, 0);
  assert.equal(result.validRows, 1);
  assert.deepEqual(result.rows, [row]);
  assert.equal(result.transferComplete, false);
});

test('détecte un doublon strict sans le compter comme progression', () => {
  const frames = metadata();
  const first = historyFrame(25, 0, fragments[0]);
  frames.push({ bytes: first }, { bytes: first }, { bytes: historyFrame(25, 10, fragments[1]) });
  const result = replayBluetoothNotifications(frames);
  assert.equal(result.duplicates, 1);
  assert.equal(result.gaps, 0);
});


test('préserve une ligne complète avant le reset causé par le fragment 0 manquant suivant', () => {
  const frames = metadata();
  fragments.forEach((payload, index) => {
    frames.push({ bytes: historyFrame(25, index * 10, payload) });
  });
  frames.push({ bytes: historyFrame(26, 10, 'suite') });
  const result = replayBluetoothNotifications(frames);
  assert.equal(result.gaps, 1);
  assert.equal(result.validRows, 1);
  assert.deepEqual(result.rows, [row]);
});
test('signale une lacune de fragments et ne reconstitue pas de ligne', () => {
  const frames = metadata();
  frames.push(
    { bytes: historyFrame(25, 0, fragments[0]) },
    { bytes: historyFrame(25, 20, fragments[2]) },
    { bytes: historyFrame(25, 30, fragments[3]) }
  );
  const result = replayBluetoothNotifications(frames);
  assert.equal(result.gaps, 1);
  assert.equal(result.validRows, 0);
});

test('sépare les notifications inconnues et les notifications sans en-tête', () => {
  const unknown = new Uint8Array([0xA5, 0xB6, 0x50, 0, 0]);
  const result = replayBluetoothNotifications([
    { bytes: unknown },
    { bytes: new Uint8Array([0x01, 0x02, 0x03]) }
  ]);
  assert.equal(result.unknown, 1);
  assert.equal(result.missingHeader, 1);
});


test('compte séparément une trame historique dont le XOR est invalide', () => {
  const corrupt = historyFrame(0, 0, 'metadata\\r\\n');
  corrupt[115] ^= 0x01;
  const result = replayBluetoothNotifications([{ bytes: corrupt }]);
  assert.equal(result.historyFrames, 1);
  assert.equal(result.invalidHistoryFrames, 1);
  assert.equal(result.invalid, 0);
  assert.equal(result.gaps, 1);
});
test('refuse les entrées mal formées et les flux hors limite', () => {
  assert.throws(() => replayBluetoothNotifications([{ bytes: 'xyz' }]), /hexadécimale/);
  assert.throws(() => replayBluetoothNotifications(new Array(100001).fill({ bytes: [] })), /Limite/);
});
