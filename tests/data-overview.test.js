import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDataOverview } from '../js/modules/data-overview.js';

test('le bilan distingue historique, admissibilité et provenance réellement disponible', () => {
  const history = [
    { t: 1_800_000_000_000, sourceArchiveId: 'archive-a', sourceRow: 5, sh: 50, st: 20, he: 60, te: 10 },
    { t: 1_800_000_060_000, sourceArchiveId: 'archive-missing', sourceRow: 6, sh: 51, st: 20, he: 61, te: 10 },
    { t: 1_800_000_120_000, sh: null, st: null, he: null, te: null }
  ];
  const result = buildDataOverview({
    history,
    analysisHistory: history.slice(0, 2),
    sourceArchives: [{ id: 'archive-a' }],
    liveSamples: [{ t: 1 }],
    stateTelemetry: [{ t: 2 }],
    formatNumber: String
  });

  assert.equal(result.storedCount, 3);
  assert.equal(result.eligibleCount, 2);
  assert.equal(result.excludedCount, 1);
  assert.equal(result.periodStart, history[0].t);
  assert.equal(result.periodEnd, history[1].t);
  assert.equal(result.sourceArchiveCount, 1);
  assert.equal(result.recordsWithArchiveReferenceCount, 2);
  assert.equal(result.recordsWithAvailableArchiveCount, 1);
  assert.equal(result.recordsWithMissingArchiveCount, 1);
  assert.equal(result.recordsWithoutArchiveReferenceCount, 1);
  assert.equal(result.recordsWithSourceRowCount, 2);
  assert.equal(result.liveSampleCount, 1);
  assert.equal(result.stateTelemetryCount, 1);
  assert.equal(result.quality.completeHygrometricRecords, 2);
});

test('les mesures absentes restent absentes et réduisent la couverture exploitable', () => {
  const history = [
    { t: 1_800_000_000_000, sh: 50, st: 20, he: 60, te: 10 },
    { t: 1_800_000_060_000, sh: 50, st: 20, he: null, te: 10 }
  ];
  const result = buildDataOverview({ history, analysisHistory: history });

  assert.equal(result.quality.total, 2);
  assert.equal(result.quality.presentHygrometricRecords, 1);
  assert.equal(result.quality.completeHygrometricRecords, 1);
  assert.equal(result.quality.fieldCoverage.find(field => field.key === 'he').missingCount, 1);
  assert.match(result.qualityMessage.text, /Mesures cœur absentes/);
  assert.doesNotMatch(JSON.stringify(history), /"he":0/);
});

test('les motifs d’exclusion sont détaillés sans retirer les relevés', () => {
  const history = [
    { t: 1_800_000_000_000, sh: 50, st: 20, he: 60, te: 10 },
    { t: 1_800_000_060_000, factoryTest: true, sh: 50, st: 20, he: 60, te: 10 },
    { t: 1_800_000_120_000, rk: '12/04/2018 07:24:02', sh: 50, st: 20, he: 60, te: 10 },
    { t: 0, sh: 50, st: 20, he: 60, te: 10 }
  ];
  const result = buildDataOverview({
    history,
    analysisHistory: [history[0]],
    now: 1_900_000_000_000
  });

  assert.equal(result.excludedCount, 3);
  assert.equal(result.exclusionReasons.factoryTestCount, 1);
  assert.equal(result.exclusionReasons.rawDateIneligibleCount, 1);
  assert.equal(result.exclusionReasons.invalidTimestampCount, 1);
  assert.equal(result.exclusionReasons.otherCount, 0);
  assert.equal(history.length, 4);
});

test('les références d’archive ne sont pas déclarées manquantes avant la lecture de l’index', () => {
  const history = [{ t: 1_800_000_000_000, sourceArchiveId: 'archive-a', sh: 50, st: 20, he: 60, te: 10 }];
  const result = buildDataOverview({ history, analysisHistory: history, sourceArchivesLoaded: false });
  assert.equal(result.sourceArchiveCount, null);
  assert.equal(result.recordsWithAvailableArchiveCount, null);
  assert.equal(result.recordsWithMissingArchiveCount, null);
  assert.equal(result.recordsWithoutArchiveReferenceCount, 0);
});

test('un historique vide ne fabrique ni période ni mesure', () => {
  const result = buildDataOverview();
  assert.equal(result.storedCount, 0);
  assert.equal(result.eligibleCount, 0);
  assert.equal(result.periodStart, null);
  assert.equal(result.periodEnd, null);
  assert.equal(result.quality.total, 0);
  assert.match(result.qualityMessage.text, /Aucun relevé historique/);
});

test('retire les lignes en quarantaine des compteurs et bornes globaux sans toucher à leur provenance', () => {
  const quarantined = {
    t: new Date(2026, 5, 11, 0, 47, 33).getTime(),
    rk: '11/06/2026 00:47:33',
    sourceArchiveId: '6192a3f4e9f5a0b4abbecaeb8e784155c9b9d4f914093073a97ebe51de6d016a',
    sourceFileName: '00_A0_50_48_B4_A3-2026-11-08-21_06.xlsx',
    sourceRow: 5,
    sh: 50, st: 20, he: 60, te: 10
  };
  const legitimate = {
    t: new Date(2026, 9, 18, 6, 33, 12).getTime(),
    rk: '18/10/2026 06:33:12',
    sh: 51, st: 20, he: 58, te: 10
  };
  const history = [quarantined, legitimate];
  const before = history.map(row => ({ ...row }));
  const result = buildDataOverview({
    history,
    analysisHistory: history,
    sourceArchives: [{
      id: quarantined.sourceArchiveId,
      fileName: quarantined.sourceFileName
    }],
    now: new Date(2026, 11, 31).getTime()
  });

  assert.equal(result.storedCount, 2);
  assert.equal(result.eligibleCount, 1);
  assert.equal(result.excludedCount, 1);
  assert.equal(result.exclusionReasons.knownAnalysisExclusionCount, 1);
  assert.equal(result.periodStart, legitimate.t);
  assert.equal(result.periodEnd, legitimate.t);
  assert.equal(result.quality.total, 1);
  assert.equal(result.recordsWithArchiveReferenceCount, 1);
  assert.deepEqual(history, before);
});
