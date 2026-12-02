import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeTemperatureLimit } from '../js/modules/analysis.js';

test('interprète Cons TMax comme seuil extérieur et compare seulement à Mode identique', () => {
  const rows = [];
  for (let i = 0; i < 6; i++) {
    const day = Date.UTC(2026, 6, 1 + i);
    rows.push({ t: day + 14 * 3600000, consTmaxRaw: 25, tExt: 26 + i / 10, vmiModeRaw: 1, debit: 50, rpm: 660 });
    rows.push({ t: day + 15 * 3600000, consTmaxRaw: 25, tExt: 22 + i / 10, vmiModeRaw: 1, debit: 120, rpm: 1360 });
    rows.push({ t: day + 16 * 3600000, consTmaxRaw: 25, tExt: 22 + i / 10, vmiModeRaw: 2, debit: 150, rpm: 1650 });
  }
  const result = summarizeTemperatureLimit(rows);
  assert.equal(result.status, 'available');
  assert.equal(result.thresholds[0].threshold, 25);
  assert.equal(result.thresholds[0].aboveThresholdCount, 6);
  const mode1 = result.thresholds[0].modes.find(group => group.mode === 1);
  assert.equal(mode1.comparable, true);
  assert.equal(mode1.sharedDayCount, 6);
  assert.equal(mode1.pairedAbove.medianDebit, 50);
  assert.equal(mode1.pairedAtOrBelow.medianDebit, 120);
  const mode2 = result.thresholds[0].modes.find(group => group.mode === 2);
  assert.equal(mode2.comparable, false);
});

test('ne conclut rien si la température extérieure manque', () => {
  const result = summarizeTemperatureLimit([
    { consTmaxRaw: 25, tExt: null, vmiModeRaw: 1, debit: 100 }
  ]);
  assert.equal(result.status, 'no-comparable-data');
  assert.equal(result.missingOutdoorTemperatureCount, 1);
});

test('sépare les périodes où le réglage Cons TMax change', () => {
  const result = summarizeTemperatureLimit([
    { consTmaxRaw: 24, tExt: 25, vmiModeRaw: 1, debit: 50 },
    { consTmaxRaw: 26, tExt: 25, vmiModeRaw: 1, debit: 100 }
  ]);
  assert.deepEqual(result.thresholds.map(item => item.threshold), [24, 26]);
  assert.deepEqual(result.thresholds.map(item => item.aboveThresholdCount), [1, 0]);
});
