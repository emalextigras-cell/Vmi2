import test from 'node:test';
import assert from 'node:assert/strict';
import { replayBluetoothNotifications } from '../js/modules/bluetooth-replay.js';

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

const row = '03/12/2026 10:00:00;35;337;1;4;0;28;25;09,3;1;6.4.2;1';
const fragments = [row.slice(0, 13), row.slice(13, 26), row.slice(26, 39), row.slice(39, 52), row.slice(52)];
const metadata = () => Array.from({ length: 25 }, (_, sequence) => ({
  bytes: historyFrame(sequence, 0, 'metadata\r\n')
}));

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
\ntest('refuse les entrées mal formées et les flux hors limite', () => {
  assert.throws(() => replayBluetoothNotifications([{ bytes: 'xyz' }]), /hexadécimale/);
  assert.throws(() => replayBluetoothNotifications(new Array(100001).fill({ bytes: [] })), /Limite/);
});
