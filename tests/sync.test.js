import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findNewestCounterRecord,
  classifyHistoryDownloadRow,
  createHistoryDownloadContext
} from '../js/modules/sync.js';
import { mergeImportedHistory } from '../js/modules/history.js';
import { markHistoryRows } from '../js/modules/bluetooth-history-stream.js';

test('retient le compteur de la dernière ligne reçue, pas le premier compteur', () => {
  const records = [{ d: 180 }, { d: 181 }, { d: 182 }];
  assert.equal(findNewestCounterRecord(records), records[2]);
});

test('respecte l’ordre du flux après une remise à zéro du compteur', () => {
  const records = [{ d: 190 }, { d: 191 }, { d: 2 }, { d: 3 }];
  assert.equal(findNewestCounterRecord(records), records[3]);
  assert.equal(findNewestCounterRecord(records).d, 3);
});

test('ignore les compteurs absents, fractionnaires ou négatifs en remontant le flux', () => {
  const records = [{ d: 5 }, { d: -1 }, { d: 2.5 }, {}, { d: 6 }];
  assert.equal(findNewestCounterRecord(records), records[4]);
  assert.equal(findNewestCounterRecord([{ d: -1 }, { d: 1.5 }, {}]), null);
});

test('retourne null pour un historique vide ou mal formé', () => {
  assert.equal(findNewestCounterRecord([]), null);
  assert.equal(findNewestCounterRecord(null), null);
});

test('le bootstrap recollecte une ligne partielle connue une seule fois', () => {
  const partialA = '01/05/2018 23:34:40|178';
  const partialB = '01/05/2018 22:34:40|178';
  const unknown = '01/05/2018 21:34:40|178';
  const options = {
    baselineSignatures: new Set(),
    knownSignatures: new Set([partialA, partialB]),
    partialSignatures: new Set([partialA, partialB]),
    seenSignatures: new Set(),
    bootstrap: true
  };

  assert.equal(classifyHistoryDownloadRow(partialA, options), 'collect');
  assert.equal(classifyHistoryDownloadRow(partialA, options), 'skip');
  assert.equal(classifyHistoryDownloadRow(partialB, options), 'collect');
  assert.equal(classifyHistoryDownloadRow(unknown, options), 'collect');
  assert.equal(classifyHistoryDownloadRow(unknown, options), 'skip');
});

test('une borne complète coupe toujours après la recollecte des partielles connues', () => {
  const partial = '01/05/2018 23:34:40|178';
  const baseline = '12/04/2018 07:24:02|159';
  const options = {
    baselineSignatures: new Set([baseline]),
    knownSignatures: new Set([partial, baseline]),
    partialSignatures: new Set([partial]),
    seenSignatures: new Set(),
    bootstrap: false
  };

  assert.equal(classifyHistoryDownloadRow(partial, options), 'collect');
  assert.equal(classifyHistoryDownloadRow(partial, options), 'skip');
  assert.equal(classifyHistoryDownloadRow(baseline, options), 'cut');
});

test('une synchronisation suivante confirme une ligne partielle avant la borne complète', () => {
  const timestamp = Date.UTC(2026, 0, 1, 12);
  const baselineTimestamp = Date.UTC(2025, 11, 31, 23);
  const signature = '01/01/2026 12:00:00|10';
  const baselineSignature = '31/12/2025 23:00:00|9';
  let history = [{
    t: baselineTimestamp, rk: '31/12/2025 23:00:00', d: 9, sh: 44, syncPartial: false
  }];

  // Premier transfert interrompu avant d'atteindre la borne locale complète.
  const firstContext = createHistoryDownloadContext(history);
  assert.equal(firstContext.bootstrap, false);
  assert.equal(classifyHistoryDownloadRow(signature, {
    baselineSignatures: firstContext.sigs,
    knownSignatures: firstContext.knownSigs,
    partialSignatures: firstContext.partialSigs,
    seenSignatures: firstContext.seenSigs,
    bootstrap: firstContext.bootstrap
  }), 'collect');
  history = mergeImportedHistory(history, markHistoryRows([{
    t: timestamp, rk: '01/01/2026 12:00:00', d: 10, sh: 47, st: 18.4
  }], false), timestamp + 1000);

  assert.equal(history.length, 2);
  assert.equal(history.find(row => row.t === timestamp).syncPartial, true);

  // Deuxième transfert : la ligne partielle est recollectée, puis la borne complète coupe le flux.
  const secondContext = createHistoryDownloadContext(history);
  assert.equal(secondContext.bootstrap, false);
  assert.equal(secondContext.partialSigs.has(signature), true);
  assert.equal(secondContext.sigs.has(signature), false);
  assert.equal(classifyHistoryDownloadRow(signature, {
    baselineSignatures: secondContext.sigs,
    knownSignatures: secondContext.knownSigs,
    partialSignatures: secondContext.partialSigs,
    seenSignatures: secondContext.seenSigs,
    bootstrap: secondContext.bootstrap
  }), 'collect');
  assert.equal(classifyHistoryDownloadRow(signature, {
    baselineSignatures: secondContext.sigs,
    knownSignatures: secondContext.knownSigs,
    partialSignatures: secondContext.partialSigs,
    seenSignatures: secondContext.seenSigs,
    bootstrap: secondContext.bootstrap
  }), 'skip');
  assert.equal(classifyHistoryDownloadRow(baselineSignature, {
    baselineSignatures: secondContext.sigs,
    knownSignatures: secondContext.knownSigs,
    partialSignatures: secondContext.partialSigs,
    seenSignatures: secondContext.seenSigs,
    bootstrap: secondContext.bootstrap
  }), 'cut');

  history = mergeImportedHistory(history, markHistoryRows([{
    t: timestamp, rk: '01/01/2026 12:00:00', d: 10, sh: 49, te: 15.2
  }], true), timestamp + 2000);

  const confirmed = history.find(row => row.t === timestamp);
  assert.equal(history.length, 2);
  assert.equal(confirmed.syncPartial, false);
  assert.equal(confirmed.sh, 49);
  assert.equal(confirmed.st, 18.4);
  assert.equal(confirmed.te, 15.2);
  assert.equal(history.find(row => row.t === baselineTimestamp).sh, 44);
});


test('trace séparément les lignes examinées, rejetées, ignorées, coupées et collectées', async () => {
  const { createHistoryDownloadDiagnostics, recordHistoryDownloadEvent, formatHistoryDownloadDiagnostics } =
    await import('../js/modules/sync.js');
  const diagnostics = createHistoryDownloadDiagnostics();
  for (const event of ['line', 'header', 'line', 'valid', 'invalid', 'skipped', 'cut', 'collected', 'parseFailure']) {
    recordHistoryDownloadEvent(diagnostics, event);
  }
  assert.deepEqual(diagnostics, {
    linesSeen: 2, headerLines: 1, validRows: 1, invalidRows: 1, skippedRows: 1,
    cutRows: 1, collectedRows: 1, parseFailures: 1
  });
  assert.equal(formatHistoryDownloadDiagnostics(diagnostics),
    'lignes examinées 2 · en-têtes 1 · valides 1 · rejetées 1 · ignorées 1 · borne 1 · collectées 1 · échecs de décodage 1');
});
