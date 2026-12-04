import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareOperatingPeriods,
  analyzeSpeedTimeContext,
  analyzeSpeedLevels,
  summarizeTemperatureLimit
} from '../js/modules/analysis.js';

const at = (day, hour = 8) => new Date(2026, 9, day, hour, 0, 0).getTime();

test('compareOperatingPeriods compare deux périodes successives à mode et tranche identiques', () => {
  const rows = [
    { t: at(4), vmiModeRaw: 1, debit: 100, rpm: 1000, vmiPwmRaw: 300, motorPressureRaw: 40 },
    { t: at(5), vmiModeRaw: 1, debit: 100, rpm: 1000, vmiPwmRaw: 300, motorPressureRaw: 40 },
    { t: at(11), vmiModeRaw: 1, debit: 120, rpm: 1200, vmiPwmRaw: 320, motorPressureRaw: 44 },
    { t: at(12), vmiModeRaw: 1, debit: 120, rpm: 1200, vmiPwmRaw: 320, motorPressureRaw: 44 }
  ];

  const result = compareOperatingPeriods(rows, { periodDays: 7, minSamples: 2, minDays: 2 });
  const comparison = result.comparisons.find(item => item.mode === 1 && item.bucket === 1);

  assert.equal(result.status, 'comparison-available');
  assert.equal(result.comparableCount, 1);
  assert.ok(comparison);
  assert.equal(comparison.comparable, true);
  assert.equal(comparison.previous.sampleCount, 2);
  assert.equal(comparison.current.sampleCount, 2);
  assert.equal(comparison.previous.values.debit.median, 100);
  assert.equal(comparison.current.values.debit.median, 120);
  assert.equal(comparison.deltas.debit.absolute, 20);
  assert.equal(comparison.deltas.debit.relativePercent, 20);
  assert.equal(comparison.deltas.debit.unit, 'm³/h');
  assert.match(result.limits.join(' '), /ne prouve pas un encrassement/);
});

test('compareOperatingPeriods exige le minimum de mesures pour une métrique avant de déclarer une comparaison exploitable', () => {
  const rows = [
    { t: at(4), vmiModeRaw: 1, debit: 100 },
    { t: at(5), vmiModeRaw: 1 },
    { t: at(11), vmiModeRaw: 1, debit: 120 },
    { t: at(12), vmiModeRaw: 1 }
  ];

  const result = compareOperatingPeriods(rows, { periodDays: 7, minSamples: 2, minDays: 2 });
  const comparison = result.comparisons.find(item => item.mode === 1 && item.bucket === 1);

  assert.equal(comparison.previous.sampleCount, 2);
  assert.equal(comparison.current.sampleCount, 2);
  assert.equal(comparison.previous.dayCount, 2);
  assert.equal(comparison.current.dayCount, 2);
  assert.equal(comparison.previous.values.debit.count, 1);
  assert.equal(comparison.current.values.debit.count, 1);
  assert.equal(comparison.comparable, false);
  assert.equal(result.status, 'insufficient-data');
  assert.equal(result.comparableCount, 0);
});

test('compareOperatingPeriods ne produit pas de delta sans couverture suffisante', () => {
  const rows = [
    { t: at(28), vmiModeRaw: 1, debit: 100 },
    { t: at(4), vmiModeRaw: 1, debit: 120 }
  ];

  const result = compareOperatingPeriods(rows, { periodDays: 7, minSamples: 2, minDays: 2 });
  const comparison = result.comparisons.find(item => item.mode === 1 && item.bucket === 1);

  assert.equal(result.status, 'insufficient-data');
  assert.equal(result.comparableCount, 0);
  assert.equal(comparison.comparable, false);
  assert.deepEqual(comparison.deltas, {});
});

test('summarizeTemperatureLimit compare les mêmes jours au-dessus et sous le seuil', () => {
  const rows = [
    { t: at(1), consTmaxRaw: 20, tExt: 21, vmiModeRaw: 1, debit: 110, rpm: 1100 },
    { t: at(1, 14), consTmaxRaw: 20, tExt: 19, vmiModeRaw: 1, debit: 90, rpm: 900 },
    { t: at(2), consTmaxRaw: 20, tExt: 22, vmiModeRaw: 1, debit: 120, rpm: 1200 },
    { t: at(2, 14), consTmaxRaw: 20, tExt: 18, vmiModeRaw: 1, debit: 80, rpm: 800 },
    { t: at(2, 16), consTmaxRaw: 20, tExt: 1000, vmiModeRaw: 1, debit: 80, rpm: 800 }
  ];

  const result = summarizeTemperatureLimit(rows, { minimumGroupSamples: 2, minimumGroupDays: 2 });
  const threshold = result.thresholds.find(item => item.threshold === 20);
  const mode = threshold.modes.find(item => item.mode === 1);

  assert.equal(result.status, 'available');
  assert.equal(result.inputSampleCount, 5);
  assert.equal(result.eligibleSampleCount, 4);
  assert.equal(result.missingOutdoorTemperatureCount, 1);
  assert.equal(threshold.aboveThresholdCount, 2);
  assert.equal(threshold.atOrBelowThresholdCount, 2);
  assert.equal(mode.sharedDayCount, 2);
  assert.equal(mode.pairedAbove.sampleCount, 2);
  assert.equal(mode.pairedAtOrBelow.sampleCount, 2);
  assert.equal(mode.comparable, true);
  assert.equal(mode.pairedAbove.medianDebit, 115);
  assert.equal(mode.pairedAtOrBelow.medianDebit, 85);
  assert.match(result.limits.join(' '), /ne prouve pas à lui seul/);
});

test('compareOperatingPeriods ignore les horodatages numériques hors plage JavaScript',()=>{
  const validTimestamp=at(12);
  const rows=[
    {t:validTimestamp,vmiModeRaw:1,debit:120},
    {t:8.64e15+1,vmiModeRaw:1,debit:999}
  ];

  const result=compareOperatingPeriods(rows,{periodDays:7,minSamples:1,minDays:1});

  assert.equal(result.periods.length,2);
  assert.ok(result.periods.every(period=>
    Number.isFinite(period.startMs)&&Number.isFinite(period.endMs)&&
    !period.start.includes('NaN')&&!period.end.includes('NaN')
  ));
  assert.equal(result.periods[1].end,'2026-10-12');
  assert.ok(result.comparisons.every(item=>
    item.previous.sampleCount+item.current.sampleCount<=1
  ));
});

test('compareOperatingPeriods retourne no-mode-data si toutes les dates sont invalides',()=>{
  const result=compareOperatingPeriods([
    {t:8.64e15+1,vmiModeRaw:1,debit:120},
    {t:-8.64e15-1,vmiModeRaw:2,debit:140}
  ]);

  assert.equal(result.status,'no-mode-data');
  assert.deepEqual(result.periods,[]);
  assert.deepEqual(result.comparisons,[]);
});

test('compareOperatingPeriods rejette les paramètres de comparaison invalides',()=>{
  for(const options of [
    {periodDays:0},
    {periodDays:-1},
    {periodDays:1.5},
    {minSamples:0},
    {minSamples:2.5},
    {minDays:-1},
    {minDays:Infinity}
  ]){
    assert.throws(
      ()=>compareOperatingPeriods([{t:at(12),vmiModeRaw:1,debit:100}],options),
      RangeError
    );
  }
});

test('compareOperatingPeriods conserve les paramètres par défaut et accepte des entiers positifs',()=>{
  const defaults=compareOperatingPeriods([]);
  assert.equal(defaults.periodDays,7);
  assert.equal(defaults.minSamples,12);
  assert.equal(defaults.minDays,3);

  const custom=compareOperatingPeriods([],{periodDays:2,minSamples:1,minDays:1});
  assert.equal(custom.periodDays,2);
  assert.equal(custom.minSamples,1);
  assert.equal(custom.minDays,1);
});

test('analyzeSpeedTimeContext rejette les paramètres de comparaison invalides', () => {
  for (const options of [
    { minSamples: 0 },
    { minSamples: -1 },
    { minSamples: 1.5 },
    { minDays: 0 },
    { minDays: -1 },
    { minDays: 2.5 },
    { minDays: Infinity },
    { minSamplesPerDay: 0 },
    { minSamplesPerDay: 1.5 }
  ]) {
    assert.throws(
      () => analyzeSpeedTimeContext([], options),
      RangeError
    );
  }
});

test('analyzeSpeedTimeContext ne déclare pas comparables des groupes vides avec les seuils par défaut', () => {
  const result = analyzeSpeedTimeContext([]);

  assert.equal(result.comparisons.some(comparison => comparison.ready), false);
});

test('analyzeSpeedTimeContext conserve ses seuils par défaut et accepte des entiers positifs', () => {
  const defaults = analyzeSpeedTimeContext([]);
  assert.equal(defaults.minSamples, 5);
  assert.equal(defaults.minDays, 2);
  assert.equal(defaults.minSamplesPerDay, 3);

  const custom = analyzeSpeedTimeContext([], { minSamples: 1, minDays: 1 });
  assert.equal(custom.minSamples, 1);
  assert.equal(custom.minDays, 1);
  assert.equal(custom.minSamplesPerDay, 3);
  const customDaily = analyzeSpeedTimeContext([], { minSamplesPerDay: 2 });
  assert.equal(customDaily.minSamplesPerDay, 2);
});

test('analyzeSpeedLevels rejette un minimum de mesures invalide', () => {
  for (const minSamples of [0, -1, 1.5, Infinity, NaN]) {
    assert.throws(
      () => analyzeSpeedLevels([], minSamples),
      RangeError
    );
  }
});

test('analyzeSpeedLevels conserve son seuil par défaut et accepte un entier positif', () => {
  const defaults = analyzeSpeedLevels([]);
  assert.equal(defaults.minSamples, 10);

  const custom = analyzeSpeedLevels([], 1);
  assert.equal(custom.minSamples, 1);
  assert.equal(custom.status, 'no-speed-data');
});

test('summarizeTemperatureLimit rejette des seuils de couverture invalides', () => {
  for (const options of [
    { minimumGroupSamples: 0 },
    { minimumGroupSamples: -1 },
    { minimumGroupSamples: 1.5 },
    { minimumGroupDays: 0 },
    { minimumGroupDays: -1 },
    { minimumGroupDays: 2.5 },
    { minimumGroupDays: Infinity }
  ]) {
    assert.throws(
      () => summarizeTemperatureLimit([], options),
      RangeError
    );
  }
});

test('summarizeTemperatureLimit conserve ses seuils par défaut et accepte des entiers positifs', () => {
  const defaults = summarizeTemperatureLimit([]);
  assert.equal(defaults.minimumGroupSamples, 5);
  assert.equal(defaults.minimumGroupDays, 2);

  const custom = summarizeTemperatureLimit([], {
    minimumGroupSamples: 1,
    minimumGroupDays: 1
  });
  assert.equal(custom.minimumGroupSamples, 1);
  assert.equal(custom.minimumGroupDays, 1);
});

test('summarizeTemperatureLimit ignore les horodatages hors plage JavaScript', () => {
  const rows = [
    { t: 8640000000000001, consTmaxRaw: 20, tExt: 21, vmiModeRaw: 1, debit: 110, rpm: 1100 },
    { t: 8640000000000001, consTmaxRaw: 20, tExt: 19, vmiModeRaw: 1, debit: 90, rpm: 900 }
  ];

  const result = summarizeTemperatureLimit(rows, {
    minimumGroupSamples: 1,
    minimumGroupDays: 1
  });
  assert.equal(result.eligibleSampleCount, 0);
  assert.equal(result.thresholds.length, 0);
});

test('analyzeSpeedLevels exclut les dates hors plage des indicateurs calendaires', () => {
  const result = analyzeSpeedLevels([{
    t: 8640000000000001,
    vmiModeRaw: 1,
    st: 20,
    sh: 50
  }], 1);
  const mode1 = result.groups.find(group => group.v === 1);

  assert.equal(mode1.n, 1);
  assert.equal(mode1.daysCovered, 0);
  assert.equal(mode1.firstAt, null);
  assert.equal(mode1.lastAt, null);
});

test('compareOperatingPeriods ne compte pas deux fois un même horodatage et un même mode', () => {
  const timestamp = at(12, 8);
  const result = compareOperatingPeriods([
    { t: timestamp, vmiModeRaw: 1, debit: 100 },
    { t: timestamp, vmiModeRaw: 1, debit: 140 }
  ], { periodDays: 7, minSamples: 1, minDays: 1 });
  const comparison = result.comparisons.find(item => item.mode === 1 && item.bucket === 1);

  assert.equal(comparison.current.sampleCount, 1);
  assert.equal(comparison.current.values.debit.count, 1);
  assert.equal(comparison.current.values.debit.median, 140);
});

test('analyzeSpeedTimeContext dédoublonne les observations par mode et horodatage', () => {
  const timestamp = at(12, 8);
  const result = analyzeSpeedTimeContext([
    { t: timestamp, vmiModeRaw: 1, st: 20, sh: 50, te: 10, he: 60 },
    { t: timestamp, vmiModeRaw: 1, st: 20, sh: 70, te: 10, he: 60 },
    { t: at(12, 9), vmiModeRaw: 2, st: 20, sh: 60, te: 10, he: 60 }
  ], { minSamples: 1, minDays: 1, minSamplesPerDay: 1 });
  const comparison = result.comparisons.find(item => item.bucket === 1 && item.speeds[0] === 1 && item.speeds[1] === 2);

  assert.equal(comparison.sampleCountFirst, 1);
  assert.equal(comparison.first.medianRH, 70);
  assert.equal(comparison.ready, true);
});

test('summarizeTemperatureLimit ne compte pas deux fois un même mode et horodatage', () => {
  const timestamp = at(12);
  const result = summarizeTemperatureLimit([
    { t: timestamp, vmiModeRaw: 1, consTmaxRaw: 20, tExt: 22, debit: 100 },
    { t: timestamp, vmiModeRaw: 1, consTmaxRaw: 20, tExt: 23, debit: 110 },
    { t: timestamp, vmiModeRaw: 1, consTmaxRaw: 20, tExt: 24, debit: 120 }
  ], { minimumGroupSamples: 1, minimumGroupDays: 1 });
  const threshold = result.thresholds.find(item => item.threshold === 20);

  assert.equal(result.eligibleSampleCount, 1);
  assert.equal(threshold.aboveThresholdCount, 1);
  assert.equal(threshold.above.sampleCount, 1);
  assert.equal(threshold.above.medianOutdoorTemp, 24);
});

test('analyzeSpeedLevels résume un historique volumineux sans dépassement de pile', () => {
  const start = Date.UTC(2020, 0, 1);
  const rows = Array.from({ length: 200000 }, (_, index) => ({
    t: start + index * 60000,
    vmiModeRaw: 1,
    st: 20,
    sh: 50
  }));
  const result = analyzeSpeedLevels(rows, 1);
  const mode1 = result.groups.find(group => group.v === 1);

  assert.equal(mode1.n, 200000);
  assert.equal(mode1.firstAt, start);
  assert.equal(mode1.lastAt, start + 199999 * 60000);
  assert.equal(mode1.spanHours, (199999 * 60000) / 3600000);
});

test('analyzeSpeedLevels ne compte pas deux fois un même mode et horodatage', () => {
  const timestamp = at(15, 8);
  const result = analyzeSpeedLevels([
    { t: timestamp, vmiModeRaw: 1, st: 20, sh: 40, rpm: 1000 },
    { t: timestamp, vmiModeRaw: 1, st: 20, sh: 60, rpm: 1200 },
    { t: at(15, 9), vmiModeRaw: 1, st: 20, sh: 50, rpm: 1100 }
  ], 3);
  const mode1 = result.groups.find(group => group.v === 1);

  assert.equal(mode1.n, 2);
  assert.equal(mode1.rh, 55);
  assert.equal(mode1.rpm, 1150);
  assert.equal(result.status, 'insufficient');
});

test('summarizeTemperatureLimit ne déclare pas comparable un groupe sans métrique de fonctionnement', () => {
  const result = summarizeTemperatureLimit([
    { t: at(25, 8), vmiModeRaw: 1, consTmaxRaw: 10, tExt: 15 },
    { t: at(25, 9), vmiModeRaw: 1, consTmaxRaw: 10, tExt: 5 },
    { t: at(26, 8), vmiModeRaw: 1, consTmaxRaw: 10, tExt: 15 },
    { t: at(26, 9), vmiModeRaw: 1, consTmaxRaw: 10, tExt: 5 }
  ], { minimumGroupSamples: 2, minimumGroupDays: 2 });
  const mode1 = result.thresholds[0].modes.find(group => group.mode === 1);

  assert.equal(mode1.sharedDayCount, 2);
  assert.equal(mode1.pairedAbove.sampleCount, 2);
  assert.equal(mode1.pairedAtOrBelow.sampleCount, 2);
  assert.equal(mode1.pairedAbove.medianDebit, null);
  assert.equal(mode1.pairedAbove.medianRPM, null);
  assert.equal(mode1.comparable, false);
});

test('compareOperatingPeriods ne publie pas de delta PWM non représentable', () => {
  const rows = [
    { t: at(4), vmiModeRaw: 1, vmiPwmRaw: -Number.MAX_VALUE },
    { t: at(5), vmiModeRaw: 1, vmiPwmRaw: -Number.MAX_VALUE },
    { t: at(11), vmiModeRaw: 1, vmiPwmRaw: Number.MAX_VALUE },
    { t: at(12), vmiModeRaw: 1, vmiPwmRaw: Number.MAX_VALUE }
  ];

  const result = compareOperatingPeriods(rows, { periodDays: 7, minSamples: 2, minDays: 2 });
  const comparison = result.comparisons.find(item => item.mode === 1 && item.bucket === 1);

  assert.equal(comparison.comparable, true);
  assert.equal(comparison.previous.values.vmiPwmRaw.median, -Number.MAX_VALUE);
  assert.equal(comparison.current.values.vmiPwmRaw.median, Number.MAX_VALUE);
  assert.equal(comparison.deltas.vmiPwmRaw.absolute, null);
  assert.equal(comparison.deltas.vmiPwmRaw.relativePercent, null);
});


test('compareOperatingPeriods conserve les bornes calendaires locales sur février bissextile', () => {
  const rows = [
    { t: new Date(2024, 1, 28, 8).getTime(), vmiModeRaw: 1, debit: 100 },
    { t: new Date(2024, 2, 1, 8).getTime(), vmiModeRaw: 1, debit: 120 }
  ];
  const result = compareOperatingPeriods(rows, { periodDays: 1, minSamples: 1, minDays: 1 });
  assert.deepEqual(result.periods.map(period => [period.start, period.end]), [
    ['2024-02-29', '2024-02-29'],
    ['2024-03-01', '2024-03-01']
  ]);
});
