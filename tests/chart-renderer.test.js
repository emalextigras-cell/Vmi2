import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSeriesBreaks, buildChartSelection, createBlockedTimeIndex, fillMissing, hasBlockedBetween, sampleChartPoints } from '../js/modules/chart-renderer.js';

test('une interruption par trame de remplacement est identifiée sans modifier les points', () => {
  const points = [
    { t: 0, v: 20 },
    { t: 60_000, v: null, blocked: true, reason: 'placeholder' },
    { t: 120_000, v: 21 }
  ];
  const before = JSON.stringify(points);
  const result = analyzeSeriesBreaks(points);
  assert.equal(result.breaks.length, 1);
  assert.deepEqual(result.breaks[0].reasons, ['placeholder']);
  assert.equal(JSON.stringify(points), before);
});

test('les mesures absentes et les valeurs invalides sont distinguées', () => {
  const points = [
    { t: 0, v: 20 },
    { t: 60_000, v: null, blocked: true, reason: 'missing' },
    { t: 120_000, v: 21 },
    { t: 180_000, v: null, blocked: true, reason: 'invalid' },
    { t: 240_000, v: 22 }
  ];
  const result = analyzeSeriesBreaks(points);
  assert.deepEqual(result.breaks.map(item => item.reasons), [
    ['missing'],
    ['invalid']
  ]);
});

test('un intervalle supérieur au seuil adaptatif est identifié comme trou temporel', () => {
  const points = [
    { t: 0, v: 20 },
    { t: 3_600_000, v: 21 },
    { t: 7_200_000, v: 22 },
    { t: 36_000_000, v: 23 }
  ];
  const result = analyzeSeriesBreaks(points);
  assert.equal(result.thresholdMs, 21_600_000);
  assert.equal(result.breaks.length, 1);
  assert.deepEqual(result.breaks[0].reasons, ['time-gap']);
  assert.equal(result.breaks[0].gapMs, 28_800_000);
});

test('un trou temporel et une mesure absente peuvent expliquer la même rupture', () => {
  const points = [
    { t: 0, v: 20 },
    { t: 60_000, v: null, blocked: true, reason: 'missing' },
    { t: 120_000, v: 21 },
    { t: 180_000, v: 21 },
    { t: 14_580_000, v: null, blocked: true, reason: 'invalid' },
    { t: 36_000_000, v: 22 }
  ];
  const result = analyzeSeriesBreaks(points);
  assert.deepEqual(result.breaks.at(-1).reasons, ['time-gap', 'invalid']);
});

test('fillMissing conserve la cause du point bloqué', () => {
  const result = fillMissing([
    { t: 0, v: null, blocked: true, reason: 'placeholder' },
    { t: 1, v: 20 }
  ]);
  assert.equal(result[0].reason, 'placeholder');
  assert.equal(result[0].blocked, true);
  assert.equal(result[1].reason, undefined);
});


test('la recherche indexée conserve les bornes ouvertes et les timestamps répétés', () => {
  const points = [
    { t: 30, blocked: true },
    { t: 10, blocked: true },
    { t: 20, blocked: false },
    { t: 20, blocked: true },
    { t: 40, blocked: true }
  ];
  const index = createBlockedTimeIndex(points);
  assert.deepEqual(index, [10, 20, 30, 40]);
  assert.equal(hasBlockedBetween(points, 10, 20, index), false);
  assert.equal(hasBlockedBetween(points, 19, 20, index), false);
  assert.equal(hasBlockedBetween(points, 19, 21, index), true);
  assert.equal(hasBlockedBetween(points, 20, 30, index), false);
  assert.equal(hasBlockedBetween(points, 20, 31, index), true);
  assert.equal(hasBlockedBetween(points, 30, 40, index), false);
  assert.equal(hasBlockedBetween(points, 30, 41, index), true);
});

test('la recherche indexée équivaut à la référence linéaire sur des séries générées', () => {
  let seed = 0x5EED1234;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  for (let sample = 0; sample < 100; sample += 1) {
    const points = Array.from({ length: 250 }, (_, index) => ({
      t: Math.floor(index / 3) * 1000,
      blocked: random() < 0.08
    }));
    const index = createBlockedTimeIndex(points);
    for (let query = 0; query < 40; query += 1) {
      const start = Math.floor(random() * 90_000);
      const end = start + Math.floor(random() * 20_000);
      const expected = points.some(point =>
        point.blocked && point.t > start && point.t < end
      );
      assert.equal(hasBlockedBetween(points, start, end, index), expected);
    }
  }
});

test('un index vide et un intervalle vide ne signalent aucun blocage', () => {
  const points = [{ t: 10, blocked: false }, { t: 20, blocked: false }];
  const index = createBlockedTimeIndex(points);
  assert.deepEqual(index, []);
  assert.equal(hasBlockedBetween(points, 0, 30, index), false);
  assert.equal(hasBlockedBetween([{ t: 10, blocked: true }], 10, 10), false);
  assert.equal(hasBlockedBetween([{ t: 10, blocked: true }], NaN, 30), false);
  assert.equal(hasBlockedBetween([{ t: 10, blocked: true }], 0, NaN), false);
});

test('le tableau graphique échantillonne toute la période et conserve ses extrémités', () => {
  const points = Array.from({ length: 101 }, (_, index) => ({ t: index * 1000, v: index }));
  const sampled = sampleChartPoints(points, 5);
  assert.equal(sampled.length, 5);
  assert.equal(sampled[0].t, 0);
  assert.equal(sampled.at(-1).t, 100_000);
  assert.deepEqual(sampled.map(point => point.v), [0, 25, 50, 75, 100]);
});

test('la sélection horodatée compare toutes les séries au même instant sans interpolation', () => {
  const series = [
    { name: 'Intérieur', points: [{ t: 1000, v: 50 }, { t: 2000, v: 51 }] },
    { name: 'Air entrant', points: [{ t: 1000, v: null }, { t: 2000, v: 60 }] },
    { name: 'Température', points: [{ t: 2000, v: 19 }] }
  ];
  assert.deepEqual(buildChartSelection(1000, series), {
    timestamp: 1000,
    values: [
      { name: 'Intérieur', value: 50 },
      { name: 'Air entrant', value: null },
      { name: 'Température', value: null }
    ]
  });
});

test('un échantillon de petite série conserve tous ses points et les entrées absentes', () => {
  const points = [{ t: 1, v: 10 }, { t: 2, v: null }, { t: 3, v: 12 }];
  assert.deepEqual(sampleChartPoints(points, 24), [{ t: 1, v: 10 }, { t: 3, v: 12 }]);
});
