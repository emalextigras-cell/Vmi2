import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeVmiNotification } from '../js/modules/bluetooth-decoder.js';
import { parseCell, recFrom } from '../js/modules/dataio.js';
import { validateBluetoothHistoryRow } from '../js/modules/bluetooth-history-row.js';
import { classifyHistoryDownloadRow, createHistoryDownloadContext } from '../js/modules/sync.js';

const fixture = JSON.parse(readFileSync(
  new URL('./fixtures/history-backfill-hci-capture.json', import.meta.url),
  'utf8'
));
const EXPECTED_CHUNKS = [0, 10, 20, 30, 40];

function reconstructHistoryLine(sequence) {
  const source = fixture.records[String(sequence)] || [];
  const decoded = source.map(({ chunkIndex, frameBase64 }) => {
    const frame = Buffer.from(frameBase64, 'base64');
    const notification = decodeVmiNotification(frame);
    assert.equal(notification?.kind, 'history');
    assert.equal(notification.valid, true);
    assert.equal(notification.sequence, sequence);
    assert.equal(notification.chunkIndex, chunkIndex);
    return { chunkIndex, payload: notification.payload };
  }).sort((a, b) => a.chunkIndex - b.chunkIndex);

  if (decoded.length !== EXPECTED_CHUNKS.length ||
      decoded.some((fragment, index) => fragment.chunkIndex !== EXPECTED_CHUNKS[index])) {
    return null;
  }

  const raw = Buffer.concat(decoded.map(fragment => Buffer.from(fragment.payload))).toString('utf8');
  return raw.split(/\r?\n/).map(line => line.trim()).find(Boolean) || null;
}

function recordFromCapture(sequence) {
  const line = reconstructHistoryLine(sequence);
  if (!line) return null;
  const validation = validateBluetoothHistoryRow(line);
  if (!validation.valid) return null;
  const parsedDate = parseCell(validation.fields[0]);
  const record = recFrom(validation.fields);
  return parsedDate && record ? { ...record, rk: parsedDate.rk } : null;
}

test('rejoue la borne connue puis retrouve la séquence 148 au-delà de cette borne', () => {
  assert.equal(fixture.announcedHistoryRows, 824);
  assert.equal(fixture.captureEnd.complete, false);

  const baseline = recordFromCapture(25);
  const target = recordFromCapture(148);
  assert.ok(baseline);
  assert.ok(target);
  assert.equal(baseline.rk, '12/11/2026 14:31:00');
  assert.equal(baseline.d, 188);
  assert.equal(target.rk, '09/05/2018 07:00:50');
  assert.equal(target.d, 186);

  const context = createHistoryDownloadContext([baseline]);
  const baselineSignature = baseline.rk + '|' + baseline.d;
  const targetSignature = target.rk + '|' + target.d;

  assert.equal(classifyHistoryDownloadRow(baselineSignature, {
    baselineSignatures: context.sigs,
    knownSignatures: context.knownSigs,
    partialSignatures: context.partialSigs,
    seenSignatures: context.seenSigs,
    bootstrap: context.bootstrap
  }), 'cut');

  const options = {
    baselineSignatures: context.sigs,
    knownSignatures: context.knownSigs,
    partialSignatures: context.partialSigs,
    seenSignatures: context.seenSigs,
    bootstrap: context.bootstrap
  };
  assert.equal(classifyHistoryDownloadRow(targetSignature, options), 'collect');
  assert.equal(classifyHistoryDownloadRow(targetSignature, options), 'skip');
});

test('ne reconstruit pas la séquence 149 dont le fragment initial manque', () => {
  const fragments = fixture.records['149'].map(({ chunkIndex, frameBase64 }) => {
    const notification = decodeVmiNotification(Buffer.from(frameBase64, 'base64'));
    assert.equal(notification?.kind, 'history');
    assert.equal(notification.valid, true);
    assert.equal(notification.sequence, 149);
    assert.equal(notification.chunkIndex, chunkIndex);
    return chunkIndex;
  }).sort((a, b) => a - b);

  assert.deepEqual(fragments, [10, 20, 30, 40]);
  assert.equal(reconstructHistoryLine(149), null);
  assert.equal(recordFromCapture(149), null);
});
