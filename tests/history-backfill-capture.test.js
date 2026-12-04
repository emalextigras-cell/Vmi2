import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeVmiNotification } from '../js/modules/bluetooth-decoder.js';
import { parseCell, recFrom } from '../js/modules/dataio.js';
import { validateBluetoothHistoryRow } from '../js/modules/bluetooth-history-row.js';
import { classifyHistoryDownloadRow, createHistoryDownloadContext, createHistoryDownloadDiagnostics, processHistoryDownloadLine } from '../js/modules/sync.js';
import { createHistoryBackfillSession, selectHistoryBackfillWindow, buildHistoryBackfillCandidateDiagnostics, bindHistoryBackfillCandidateRecords } from '../js/modules/history-backfill.js';
import { markHistoryRows } from '../js/modules/bluetooth-history-stream.js';
import { fixClock } from '../js/modules/clock-correction.js';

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


test('le chemin réel de parsing coupe en incrémental puis collecte 148 en backfill et recale sa date', () => {
  const baselineLine = reconstructHistoryLine(25);
  const targetLine = reconstructHistoryLine(148);
  const baseline = recordFromCapture(25);
  assert.ok(baselineLine);
  assert.ok(targetLine);
  assert.ok(baseline);

  const context = createHistoryDownloadContext([baseline]);
  const handlersFor = backfillSession => ({
    validateRow: validateBluetoothHistoryRow,
    parseDate: parseCell,
    counter: value => Number(value),
    parseRecord: fields => {
      const parsedDate = parseCell(fields[0]);
      const record = recFrom(fields);
      return parsedDate && record ? { ...record, rk: parsedDate.rk } : null;
    },
    classifyIncremental: signature => classifyHistoryDownloadRow(signature, {
      baselineSignatures: context.sigs,
      knownSignatures: context.knownSigs,
      partialSignatures: context.partialSigs,
      seenSignatures: context.seenSigs,
      bootstrap: context.bootstrap
    }),
    classifyBackfill: record => backfillSession.classify(record, 1_000),
    getBackfillStopReason: () => backfillSession.snapshot().stopReason
  });
  const makeDownload = mode => ({
    on: true,
    reachedCut: false,
    dataStarted: true,
    mode,
    rows: [],
    diagnostics: createHistoryDownloadDiagnostics(),
    invalidRows: 0,
    sigs: context.sigs,
    knownSigs: context.knownSigs,
    partialSigs: context.partialSigs,
    seenSigs: new Set(),
    bootstrap: false
  });

  // Le transfert incrémental s'arrête sur la première signature complète connue.
  const incremental = makeDownload('incremental');
  const incrementalHandlers = handlersFor(null);
  assert.equal(processHistoryDownloadLine(baselineLine, incremental, incrementalHandlers), 'cut');
  assert.equal(incremental.reachedCut, true);
  assert.equal(processHistoryDownloadLine(targetLine, incremental, incrementalHandlers), 'ignored');
  assert.deepEqual(incremental.rows, []);

  // Le rattrapage possède son propre classifieur : la borne est ignorée,
  // puis la ligne 148 inconnue est collectée dans les limites explicites.
  const backfillSession = createHistoryBackfillSession({
    records: [baseline],
    fromTimestamp: new Date(2026, 10, 10).getTime(),
    toTimestamp: new Date(2026, 10, 13).getTime(),
    maxRows: 30,
    maxDurationMs: 10 * 60_000,
    startedAt: 0
  });
  const backfill = makeDownload('backfill');
  const backfillHandlers = handlersFor(backfillSession);
  assert.equal(processHistoryDownloadLine(baselineLine, backfill, backfillHandlers), 'skipped');

  // La ligne de 07 h ne suffit pas seule : l'épisode doit aussi contenir un repère >= 10 h.
  const targetOnly = recordFromCapture(148);
  const targetOnlyCopy = { ...targetOnly };
  const historyReferences = [
    { t: new Date(2026, 10, 10, 10, 0).getTime(), rk: '10/11/2026 10:00:00', d: 186 },
    { t: new Date(2026, 10, 11, 10, 0).getTime(), rk: '11/11/2026 10:00:00', d: 187 }
  ];
  const clockOptions = {
    allowPre2020RawDates: true,
    counterPreviousDays: 209,
    skipCounterResetDetection: true
  };
  const isolated = fixClock(
    [targetOnlyCopy],
    historyReferences,
    new Date(2025, 0, 1).getTime(),
    new Date(2026, 11, 3).getTime(),
    clockOptions
  );
  assert.equal(isolated.fixed, 0);
  assert.deepEqual(isolated.kept, []);

  // Un ancrage du même épisode (10/05/2018, 10 h, d=187) permet de recaler la ligne 148.
  const anchorFields = targetLine.split(';');
  anchorFields[0] = '10/05/2018 10:00:00';
  anchorFields[11] = '187';
  const anchorLine = anchorFields.join(';');
  assert.equal(processHistoryDownloadLine(anchorLine, backfill, backfillHandlers), 'collected');
  assert.equal(processHistoryDownloadLine(targetLine, backfill, backfillHandlers), 'collected');
  assert.equal(backfill.rows.length, 2);
  assert.equal(backfill.rows.find(record => record.rk === '09/05/2018 07:00:50')?.d, 186);
  assert.equal(backfill.diagnostics.skippedRows, 1);
  assert.equal(backfill.diagnostics.collectedRows, 2);

  const corrected = fixClock(
    backfill.rows,
    historyReferences,
    new Date(2025, 0, 1).getTime(),
    new Date(2026, 11, 3).getTime(),
    clockOptions
  );
  assert.equal(corrected.counterReset, false);
  assert.equal(corrected.fixed, 2);
  const correctedTarget = backfill.rows.find(record => record.rk === '09/05/2018 07:00:50');
  assert.ok(correctedTarget);
  assert.equal(new Date(correctedTarget.t).getFullYear(), 2026);
  assert.equal(new Date(correctedTarget.t).getMonth(), 10);
  assert.equal(new Date(correctedTarget.t).getDate(), 10);
  assert.equal(new Date(correctedTarget.t).getHours(), 7);

  const window = selectHistoryBackfillWindow(corrected.kept, {
    fromTimestamp: new Date(2026, 10, 10).getTime(),
    toTimestamp: new Date(2026, 10, 12).getTime()
  });
  assert.equal(window.inRange.length, 2);
  assert.equal(window.outsideRange.length, 0);
  assert.equal(window.undated.length, 0);
});


test('expose un diagnostic minimal par candidat après correction sans valeurs de capteurs', () => {
  const eligible = { rk: '09/05/2018 07:00:50', d: 186, t: Date.UTC(2026, 10, 10, 6), fixed: true, sh: 45 };
  const outside = { rk: '08/05/2018 07:00:50', d: 185, t: Date.UTC(2026, 10, 9, 6), fixed: true, te: 18 };
  const discarded = { rk: '01/01/2010 07:00:00', d: 1, t: Date.UTC(2010, 0, 1), sh: 40 };
  const conflict = { rk: '10/11/2026 10:00:00', d: 187, t: Date.UTC(2026, 10, 10, 9), st: 19 };
  const factory = { rk: '11/11/2026 10:00:00', d: 188, t: Date.UTC(2026, 10, 11, 9), factoryTest: true };
  const candidates = [eligible, outside, discarded, conflict, factory].map(record => ({
    record, rawDate: record.rk, counter: record.d
  }));
  const result = buildHistoryBackfillCandidateDiagnostics(candidates, {
    discardedRecords: [discarded],
    windowExcludedRecords: [outside],
    selectedRecords: [eligible, conflict, factory],
    importableRecords: [eligible],
    conflictingRecords: [conflict],
    factoryTestRecords: [factory]
  });

  assert.deepEqual(result.map(candidate => candidate.outcome),
    ['eligible', 'outside-window', 'discarded', 'conflict', 'factory-test']);
  assert.equal(result[0].rawDate, '09/05/2018 07:00:50');
  assert.equal(result[0].counter, 186);
  assert.equal(result[0].correctedTimestamp, Date.UTC(2026, 10, 10, 6));
  assert.equal(result[0].fixed, true);
  assert.deepEqual(Object.keys(result[0]).sort(),
    ['correctedTimestamp', 'counter', 'fixed', 'outcome', 'rawDate']);
  assert.equal(JSON.stringify(result).includes('"sh"'), false);
  assert.equal(JSON.stringify(result).includes('"te"'), false);
  assert.equal(JSON.stringify(result).includes('"st"'), false);
});


test('relie les candidats aux objets clonés réellement corrigés par ingest', () => {
  const rawRecord = {
    rk: '09/05/2018 07:00:50',
    d: 186,
    t: Date.UTC(2018, 4, 9, 5),
    fixed: false,
    sh: 45
  };
  const collectedCandidates = [{
    record: rawRecord,
    rawDate: rawRecord.rk,
    counter: rawRecord.d
  }];
  const incomingRows = markHistoryRows([rawRecord], true);

  assert.notEqual(incomingRows[0], rawRecord);
  const boundCandidates = bindHistoryBackfillCandidateRecords(collectedCandidates, incomingRows);
  assert.equal(boundCandidates[0].record, incomingRows[0]);

  // Simule les mutations effectuées par fixClock() sur l'objet réellement ingéré.
  incomingRows[0].t = Date.UTC(2026, 10, 10, 6);
  incomingRows[0].fixed = true;
  const result = buildHistoryBackfillCandidateDiagnostics(boundCandidates, {
    selectedRecords: incomingRows,
    importableRecords: incomingRows
  });

  assert.equal(result.length, 1);
  assert.equal(result[0].outcome, 'eligible');
  assert.equal(result[0].rawDate, '09/05/2018 07:00:50');
  assert.equal(result[0].counter, 186);
  assert.equal(result[0].correctedTimestamp, Date.UTC(2026, 10, 10, 6));
  assert.equal(result[0].fixed, true);
  assert.equal(JSON.stringify(result).includes('"sh"'), false);
  assert.deepEqual(bindHistoryBackfillCandidateRecords(collectedCandidates, []), []);
});
