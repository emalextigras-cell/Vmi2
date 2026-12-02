import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeOperatingReference, analyzeSpeedLevels, analyzeSpeedTimeContext, compareOperatingPeriods } from '../js/modules/analysis.js';

test('construit une référence descriptive séparée par mode VMI+ sans convertir les champs bruts', () => {
  const day = 24 * 60 * 60 * 1000;
  const rows = [
    { t: 1, vmiModeRaw: 1, vmiSpeedRaw: 4, debit: 120, rpm: 1300, vmiPwmRaw: 300, motorPressureRaw: 10, consDpRaw: 100 },
    { t: 1 + day, vmiModeRaw: 1, vmiSpeedRaw: 5, debit: 124, rpm: 1320, vmiPwmRaw: 310, motorPressureRaw: 11, consDpRaw: 110 },
    { t: 2, vmiModeRaw: 2, vmiSpeedRaw: 4, debit: 150, rpm: 1600, vmiPwmRaw: 400, motorPressureRaw: 18, consDpRaw: 180 },
    { t: 2 + day, vmiModeRaw: 2, vmiSpeedRaw: 5, debit: 152, rpm: 1620, vmiPwmRaw: 410, motorPressureRaw: 19, consDpRaw: 190 }
  ];
  const result = summarizeOperatingReference(rows, { minSamples: 2 });
  assert.equal(result.status, 'reference-available');
  assert.deepEqual(result.groups.map(group => group.mode), [1, 2]);
  assert.equal(result.groups[0].fields.find(field => field.key === 'debit').median, 122);
  assert.equal(result.groups[1].fields.find(field => field.key === 'debit').median, 151);
  assert.equal(result.groups[0].fields.find(field => field.key === 'vmiPwmRaw').verified, false);
  assert.equal(result.groups[0].fields.find(field => field.key === 'motorPressureRaw').unit, 'unité à confirmer');
  assert.equal(result.groups[0].sampleCount, 2);
});

test('ne confond pas le code Vitesse brut avec le champ Mode', () => {
  const result = summarizeOperatingReference([
    { vmiSpeedRaw: 3, debit: 120, rpm: 1300 },
    { vmiSpeedRaw: 5, debit: 150, rpm: 1600 }
  ]);
  assert.equal(result.status, 'no-mode-data');
  assert.deepEqual(result.groups, []);
});

test('ignore les codes Vitesse bruts : seuls les niveaux manuels explicitement annotés sont comparés', () => {
  const rawOnly = [
    { t: Date.UTC(2026, 10, 10, 10), vit: 1, vmiSpeedRaw: 1, st: 19, sh: 60 },
    { t: Date.UTC(2026, 10, 10, 10, 5), vit: 2, vmiSpeedRaw: 2, st: 19, sh: 58 },
    { t: Date.UTC(2026, 10, 10, 10, 10), vit: 3, vmiSpeedRaw: 3, st: 19, sh: 56 }
  ];
  assert.equal(analyzeSpeedLevels(rawOnly).status, 'no-speed-data');
  const speedContext = analyzeSpeedTimeContext(rawOnly);
  assert.deepEqual(speedContext.comparableBuckets, []);
  assert.ok(speedContext.groups.every(group => group.sampleCount === 0 && !group.ready));
});

test('compare les niveaux manuels uniquement dans la même tranche et sur les mêmes jours', () => {
  const rows = [];
  for (const day of [10, 11]) {
    for (const vmiModeRaw of [1, 2]) {
      for (let sample = 0; sample < (day === 10 ? 3 : 2); sample++) {
        rows.push({
          t: Date.UTC(2026, 10, day, 10, sample * 5),
          vmiModeRaw,
          vit: vmiModeRaw + 1,
          vmiSpeedRaw: 5,
          st: 19,
          sh: 60 - vmiModeRaw,
          te: 12,
          he: 80,
          rpm: 1300 + vmiModeRaw * 100
        });
      }
    }
  }
  const result = analyzeSpeedTimeContext(rows, { minSamples: 5, minDays: 2 });
  assert.deepEqual(result.comparableBuckets, [1]);
  const comparable = result.groups.filter(group => group.bucket === 1 && group.ready);
  assert.deepEqual(comparable.map(group => group.speed), [1, 2]);
  assert.ok(comparable.every(group => group.sampleCount === 5 && group.dayCount === 2 && group.sharedDays === 2));
});

test('refuse la comparaison horaire lorsque les niveaux ne sont pas présents les mêmes jours', () => {
  const rows = [];
  for (const [day, vmiModeRaw] of [[10, 1], [11, 1], [12, 2], [13, 2]]) {
    for (let sample = 0; sample < 3; sample++) {
      rows.push({
        t: Date.UTC(2026, 10, day, 10, sample * 5),
        vmiModeRaw, st: 19, sh: 60, te: 12, he: 80
      });
    }
  }
  const result = analyzeSpeedTimeContext(rows, { minSamples: 5, minDays: 2 });
  assert.deepEqual(result.comparableBuckets, []);
  assert.ok(result.groups.filter(group => group.bucket === 1).every(group => !group.ready));
});

test('compare deux périodes successives à Mode et tranche horaire identiques', () => {
  const rows = [];
  for (let day = 1; day <= 14; day++) {
    const currentPeriod = day >= 8;
    for (const mode of [1, 2]) {
      for (let sample = 0; sample < 3; sample++) {
        rows.push({
          t: new Date(2026, 10, day, 8, sample * 5).getTime(),
          vmiModeRaw: mode,
          vit: 99,
          vmiSpeedRaw: 5,
          debit: (mode === 1 ? 120 : 150) + (currentPeriod ? 12 : 0),
          rpm: (mode === 1 ? 1200 : 1500) + (currentPeriod ? 100 : 0),
          vmiPwmRaw: 300 + (currentPeriod ? 30 : 0),
          motorPressureRaw: 20 + (currentPeriod ? 2 : 0)
        });
      }
    }
  }
  const result = compareOperatingPeriods(rows, { periodDays: 7, minSamples: 12, minDays: 3 });
  assert.equal(result.status, 'comparison-available');
  assert.equal(result.periods[0].start, '2026-11-01');
  assert.equal(result.periods[0].end, '2026-11-07');
  assert.equal(result.periods[1].start, '2026-11-08');
  assert.equal(result.periods[1].end, '2026-11-14');
  const matched = result.comparisons.filter(item => item.bucket === 1 && item.comparable);
  assert.deepEqual(matched.map(item => item.mode), [1, 2]);
  assert.equal(matched[0].deltas.debit.absolute, 12);
  assert.equal(matched[0].deltas.debit.relativePercent, 10);
  assert.equal(matched[0].deltas.rpm.absolute, 100);
  assert.equal(matched[0].deltas.vmiPwmRaw.unit, 'valeur brute');
  assert.equal(matched[0].deltas.motorPressureRaw.unit, 'valeur brute, unité inconnue');
});

test('refuse une comparaison temporelle si une période manque de jours ou de relevés', () => {
  const rows = [];
  for (let day = 1; day <= 14; day++) {
    if (day > 7) continue;
    for (let sample = 0; sample < 4; sample++) {
      rows.push({
        t: new Date(2026, 10, day, 8, sample * 5).getTime(),
        vmiModeRaw: 1, debit: 120, rpm: 1200
      });
    }
  }
  const result = compareOperatingPeriods(rows, { periodDays: 7, minSamples: 12, minDays: 3 });
  assert.equal(result.status, 'insufficient-data');
  assert.ok(result.comparisons.every(item => !item.comparable));
});

test('ne déduit aucun Mode depuis Vitesse ou les codes bruts VMI+', () => {
  const rows = Array.from({ length: 30 }, (_, index) => ({
    t: new Date(2026, 10, 1 + Math.floor(index / 2), 8, 0).getTime(),
    vit: index % 3 + 1,
    vmiSpeedRaw: index % 5,
    debit: 120, rpm: 1200
  }));
  const result = compareOperatingPeriods(rows);
  assert.equal(result.status, 'no-mode-data');
  assert.deepEqual(result.comparisons, []);
});
