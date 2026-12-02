import test from 'node:test';
import assert from 'node:assert/strict';
import { localDateKey } from '../js/modules/date-utils.js';

import {
  analyzeHourlyPatterns,
  detectRapidChanges,
  summarizeDailyTrends
} from '../js/modules/analysis.js';

const at = (day, hour = 8) => new Date(2026, 9, day, hour, 0, 0).getTime();

test('analyzeHourlyPatterns rejette un minimum de mesures invalide', () => {
  for (const minSamples of [0, -1, 1.5, Infinity, NaN]) {
    assert.throws(
      () => analyzeHourlyPatterns([], minSamples),
      RangeError
    );
  }
});

test('analyzeHourlyPatterns conserve son seuil par défaut et accepte un entier positif', () => {
  assert.equal(analyzeHourlyPatterns([]).minSamples, 3);
  assert.equal(analyzeHourlyPatterns([], 1).minSamples, 1);
});

test('detectRapidChanges rejette des seuils invalides', () => {
  for (const options of [
    { maxGapHours: 0 },
    { maxGapHours: -1 },
    { maxGapHours: Infinity },
    { maxGapHours: NaN },
    { rhJump: 0 },
    { rhJump: -1 },
    { rhJump: Infinity },
    { absoluteHumidityJump: 0 },
    { absoluteHumidityJump: -1 },
    { absoluteHumidityJump: NaN }
  ]) {
    assert.throws(
      () => detectRapidChanges([], options),
      RangeError
    );
  }
});

test('detectRapidChanges conserve ses seuils par défaut et accepte des seuils positifs', () => {
  assert.deepEqual(detectRapidChanges([]), []);
  assert.deepEqual(detectRapidChanges([], {
    maxGapHours: 1,
    rhJump: 5,
    absoluteHumidityJump: 1
  }), []);
});

test('detectRapidChanges applique le seuil RH par défaut de 15 points aux bornes', () => {
  const start = Date.UTC(2026, 0, 1, 8);
  const makeRows = jump => [
    { t: start, st: 20, sh: 50 },
    { t: start + 60 * 60 * 1000, st: 20, sh: 50 + jump }
  ];

  // À 14 points, aucun changement rapide ne doit être signalé.
  assert.deepEqual(detectRapidChanges(makeRows(14)), []);

  // À 16 points, le seuil par défaut de 15 points doit être franchi.
  const result = detectRapidChanges(makeRows(16));
  assert.equal(result.length, 1);
  assert.equal(result[0].deltaRH, 16);
  assert.deepEqual(result[0].reasons, ['relative-humidity']);
});

test('analyzeHourlyPatterns ignore les horodatages hors plage JavaScript', () => {
  const invalidTimestamp = {
    t: 8640000000000001,
    st: 20,
    sh: 50,
    te: 10,
    he: 60
  };

  const result = analyzeHourlyPatterns([invalidTimestamp]);

  assert.equal(result.buckets.reduce((sum, bucket) => sum + bucket.sampleCount, 0), 0);
  assert.ok(result.buckets.every(bucket => bucket.medianRH === null && bucket.medianDelta === null));
});

test('summarizeDailyTrends ignore les horodatages hors plage JavaScript', () => {
  const result = summarizeDailyTrends([
    { t: 8640000000000001, st: 20, sh: 50 },
    { t: at(12), st: 20, sh: 50 },
    { t: at(12, 10), st: 21, sh: 52 },
    { t: at(12, 12), st: 19, sh: 48 }
  ]);

  assert.equal(result.days.length, 1);
  assert.equal(result.days[0].date, '2026-10-12');
  assert.equal(result.days[0].sampleCount, 3);
  assert.equal(result.sampledDays, 1);
});

test('detectRapidChanges ignore les horodatages hors plage JavaScript', () => {
  const boundaryTimestamp = 8640000000000000;
  const result = detectRapidChanges([
    { t: boundaryTimestamp, st: 20, sh: 40 },
    { t: boundaryTimestamp + 1, st: 20, sh: 60 }
  ]);

  assert.deepEqual(result, []);
});

test('summarizeDailyTrends ne compte qu une observation par horodatage', () => {
  const timestamp = at(12);
  const result = summarizeDailyTrends([
    { t: timestamp, st: 20, sh: 50 },
    { t: timestamp, st: 21, sh: 52 },
    { t: timestamp, st: 22, sh: 54 }
  ]);

  assert.equal(result.days.length, 1);
  assert.equal(result.days[0].sampleCount, 1);
  assert.equal(result.sampledDays, 0);
  assert.equal(result.latest, null);
});

test('analyzeHourlyPatterns ne compte qu une observation par horodatage', () => {
  const timestamp = at(12, 8);
  const result = analyzeHourlyPatterns([
    { t: timestamp, st: 20, sh: 50, te: 10, he: 60 },
    { t: timestamp, st: 20, sh: 60, te: 10, he: 60 },
    { t: timestamp, st: 20, sh: 70, te: 10, he: 60 }
  ], 3);
  const morning = result.buckets[1];

  assert.equal(morning.sampleCount, 1);
  assert.equal(morning.medianRH, null);
  assert.equal(morning.medianDelta, null);
});

test('detectRapidChanges ne compare que la dernière observation valide de chaque horodatage', () => {
  const first = at(16, 8);
  const second = at(16, 9);
  const result = detectRapidChanges([
    { t: first, st: 20, sh: 50 },
    { t: second, st: 20, sh: 90 },
    { t: second, st: 20, sh: 50 }
  ]);

  assert.deepEqual(result, []);
});

test('localDateKey formate les timestamps selon le jour civil local', () => {
  const late = new Date(2026, 9, 12, 23, 30).getTime();
  const nextMorning = new Date(2026, 9, 13, 0, 15).getTime();

  assert.equal(localDateKey(late), '2026-10-12');
  assert.equal(localDateKey(nextMorning), '2026-10-13');
});
