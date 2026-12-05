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
  const expectedSize = fixture.sequenceCount * fixture.sequenceRecordSize +
    fixture.nonHistoryEventCount * fixture.nonHistoryEventRecordSize;
  assert.equal(packed.length, expectedSize);

  const historyFrames = [];
  let sequenceTime50ms = fixture.firstSequenceStartTime50ms;
  let offset = 0;
  for (let sequence = 0; sequence < fixture.sequenceCount; sequence++) {
    const deltaTime50ms = packed[offset];
    const presentMask = packed[offset + 1];
    const invalidMask = packed[offset + 2];
    const chunk30PayloadLength = packed[offset + 3];
    const chunk40PayloadLength = packed[offset + 4];
    offset += fixture.sequenceRecordSize;
    if (sequence > 0) sequenceTime50ms += deltaTime50ms;

    [0, 10, 20, 30, 40].forEach((chunkIndex, bit) => {
      if ((presentMask & (1 << bit)) === 0) return;
      const payloadLength = sequence < 25
        ? 8
        : chunkIndex === 30 ? chunk30PayloadLength
          : chunkIndex === 40 ? chunk40PayloadLength : 85;
      historyFrames.push({
        type: 0x30,
        sequence,
        chunkIndex,
        checksumStatus: (invalidMask & (1 << bit)) === 0 ? 0 : 1,
        payloadLength,
        relativeTime50ms: sequenceTime50ms
      });
    });
  }

  const events = [];
  let previousEventTime = -1;
  for (let index = 0; index < fixture.nonHistoryEventCount; index++) {
    const historyFramesBefore = packed.readUInt16BE(offset);
    const relativeTime50ms = packed.readUInt16BE(offset + 2);
    const type = packed[offset + 4];
    const payloadLength = packed[offset + 5];
    offset += fixture.nonHistoryEventRecordSize;
    assert.ok(relativeTime50ms >= previousEventTime, 'les horodatages des événements doivent être ordonnés');
    previousEventTime = relativeTime50ms;
    events.push({ historyFramesBefore, relativeTime50ms, type, payloadLength });
  }

  assert.equal(offset, packed.length);
  assert.equal(sequenceTime50ms, fixture.lastSequenceStartTime50ms);
  return { historyFrames, events };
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

function syntheticNonHistoryFrame(event) {
  const { type, payloadLength } = event;
  if (type === 0) return new Uint8Array(payloadLength).fill(0x52);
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
  assert.equal(fixture.sequenceCount, 400);
  assert.equal(fixture.historyFrameCount, 1880);
  assert.equal(fixture.invalidHistoryFrameCount, 10);
  assert.equal(fixture.missingHeaderCount, 4);
  assert.match(fixture.sourceSha256, /^[a-f0-9]{64}$/);

  const { historyFrames, events } = readTrace();
  assert.equal(historyFrames.length, 1880);
  assert.equal(events.length, 10);

  const sequences = new Map();
  historyFrames.forEach(record => {
    if (!sequences.has(record.sequence)) sequences.set(record.sequence, new Map());
    sequences.get(record.sequence).set(record.chunkIndex, record.checksumStatus === 0);
  });
  assert.equal(sequences.size, 400);
  assert.equal(Math.min(...sequences.keys()), 0);
  assert.equal(Math.max(...sequences.keys()), 399);

  const completeDataRows = [...sequences.entries()].filter(([sequence, chunks]) =>
    sequence >= 25 && sequence <= 398 &&
    [0, 10, 20, 30, 40].every(index => chunks.get(index) === true)
  ).length;
  assert.equal(completeDataRows, 356);

  const frames = [];
  let eventIndex = 0;
  for (let historyIndex = 0; historyIndex <= historyFrames.length; historyIndex++) {
    while (eventIndex < events.length && events[eventIndex].historyFramesBefore === historyIndex) {
      frames.push(syntheticNonHistoryFrame(events[eventIndex]));
      eventIndex++;
    }
    if (historyIndex < historyFrames.length) {
      frames.push(syntheticHistoryFrame(historyFrames[historyIndex]));
    }
  }

  assert.equal(eventIndex, events.length);
  assert.equal(frames.length, 1890);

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
