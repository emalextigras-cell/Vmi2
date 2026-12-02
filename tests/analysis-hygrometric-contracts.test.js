import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHygrometricDiagnosis
} from '../js/modules/analysis.js';

test('buildHygrometricDiagnosis résume de nombreux intervalles exclus sans dépassement de pile', () => {
  const start = Date.UTC(2026, 0, 1);
  const rows = Array.from({ length: 130000 }, (_, index) => ({
    t: start + index * 60000,
    st: 20,
    sh: 50,
    te: 10,
    he: 60
  }));
  const result = buildHygrometricDiagnosis(rows, { minSamples: 1, maxGapHours: 0.0001 });

  assert.equal(result.excludedGapCount, 129999);
  assert.equal(result.largestExcludedGapHours, 1 / 60);
});
