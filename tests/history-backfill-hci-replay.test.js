import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { replayBluetoothNotifications } from '../js/modules/bluetooth-replay.js';

const fixture = JSON.parse(readFileSync(
  new URL('./fixtures/history-backfill-hci-trace.json', import.meta.url),
  'utf8'
));

function readTrace() {
  const packed = inflateSync(Buffer.from(fixture.recordsZlibBase64, 'base64'));
  assert.equal(packed.length, fixture.recordCount * fixture.recordSize);
  const records = [];
  let previousTime = -1;

  for (let offset = 0; offset < packed.length; offset += fixture.recordSize) {
    const relativeTimeMs = packed.readUIntBE(offset, 3);
    const type = packed[offset + 3];
    const sequence = packed.readUInt16BE(offset + 4);
    const chunkIndex = packed[offset + 6];
    const checksumStatus = packed[offset + 7];
    const payloadLength = packed[offset + 8];
    assert.ok(relativeTimeMs >= previousTime, 'l’ordre temporel doit être conservé');
    previousTime = relativeTimeMs;
    records.push({ relativeTimeMs, type, sequence, chunkIndex, checksumStatus, payloadLength });
  }
  return records;
}

function checksum(bytes) {
  let value = 0;
  for (let index = 2; index < bytes.length - 2; index++) value ^= bytes[index];
  bytes[bytes.length - 1] = value;
  return bytes;
}

function syntheticHistoryFrame(record) {
  const { sequence, chunkIndex, checksumStatus, payloadLength } = record;
  const bytes = new Uint8Array(116);
  bytes[0] = 0xA5;
  bytes[1] = 0xB6;
  bytes[2] = 0x30;
  bytes[3] = 0x06;
  bytes[4] = 110;
  bytes[9] = sequence & 0xFF;
  bytes[10] = sequence >> 8;
  bytes[11] = sequence < 25 ? 1 : 5;
  bytes[12] = chunkIndex;

  let payload;
  if (sequence < 25) {
    payload = 'M'.repeat(payloadLength);
  } else {
    const hour = String(sequence % 24).padStart(2, '0');
    const minute = String(sequence % 60).padStart(2, '0');
    const date = `01/12/2026 ${hour}:${minute}:00`;
    const prefix = `${date};1;2;3;4;5;6;7;8;9;10;0`;
    const row = prefix + ';' + 'X'.repeat(347 - prefix.length - 1);
    const syntheticLine = '\n' + row;
    const start = (chunkIndex / 10) * 85;
    payload = syntheticLine.slice(start, start + payloadLength).padEnd(payloadLength, 'X');
  }

  bytes.set(new TextEncoder().encode(payload), 14);
  checksum(bytes);
  if (checksumStatus === 1) bytes[115] ^= 0x01;
  return bytes;
}

function syntheticNonHistoryFrame(type) {
  if (type === 0) return Uint8Array.from([0x52, 0x45, 0x44, 0x41, 0x43, 0x54]);
  if (type === 0x50) return Uint8Array.from([0xA5, 0xB6, type]);

  const lengths = { 0x01: 61, 0x02: 15, 0x03: 15, 0x04: 11, 0x23: 6 };
  const length = lengths[type];
  assert.ok(length, `type inattendu dans la trace : 0x${type.toString(16)}`);
  const bytes = new Uint8Array(length);
  bytes[0] = 0xA5;
  bytes[1] = 0xB6;
  bytes[2] = type;
  bytes[4] = length - 6;
  if (type === 0x04) {
    bytes[5] = 0x02;
    bytes[6] = 0x38;
    bytes[7] = 0x03;
  }
  return checksum(bytes);
}

test('rejoue la trace complète des 1 890 notifications du canal capteurs sans données privées', () => {
  assert.equal(fixture.attributeHandle, 0x000E);
  assert.equal(fixture.recordCount, 1890);
  assert.equal(fixture.historyFrameCount, 1880);
  assert.equal(fixture.invalidHistoryFrameCount, 10);
  assert.equal(fixture.missingHeaderCount, 4);
  assert.match(fixture.sourceSha256, /^[a-f0-9]{64}$/);

  const records = readTrace();
  const sequences = new Map();
  const frames = records.map(record => {
    if (record.type === 0x30) {
      if (!sequences.has(record.sequence)) sequences.set(record.sequence, new Map());
      sequences.get(record.sequence).set(record.chunkIndex, record.checksumStatus === 0);
      return syntheticHistoryFrame(record);
    }
    return syntheticNonHistoryFrame(record.type);
  });

  assert.equal(frames.length, 1890);
  assert.equal(sequences.size, 400);
  assert.equal(Math.min(...sequences.keys()), 0);
  assert.equal(Math.max(...sequences.keys()), 399);

  const completeDataRows = [...sequences.entries()].filter(([sequence, chunks]) =>
    sequence >= 25 && sequence <= 398 &&
    [0, 10, 20, 30, 40].every(index => chunks.get(index) === true)
  ).length;
  assert.equal(completeDataRows, 356);

  const replay = replayBluetoothNotifications(frames);
  assert.equal(replay.frames, 1890);
  assert.equal(replay.historyFrames, 1880);
  assert.equal(replay.invalidHistoryFrames, 10);
  assert.equal(replay.missingHeader, 4);
  assert.equal(replay.validRows, 356);
  assert.equal(replay.invalidRows, 0);
  assert.ok(replay.gaps >= 19);
  assert.equal(replay.finalSequence, 399);
  assert.equal(replay.expectedNextChunk, 10);
  assert.equal(replay.expectedFragments, 5);
  assert.equal(replay.finalSequenceComplete, false);
  assert.equal(replay.transferComplete, false);
  assert.ok(replay.pendingTail.length > 0);
});
