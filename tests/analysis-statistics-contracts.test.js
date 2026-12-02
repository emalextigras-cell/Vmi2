import test from 'node:test';
import assert from 'node:assert/strict';
import {
  median
} from '../js/modules/analysis.js';

test('median ignore les valeurs non finies sans modifier le tableau source', () => {
  const values = [8, Number.NaN, 2, Number.POSITIVE_INFINITY, 4];
  const before = [...values];

  assert.equal(median(values), 4);
  assert.equal(median([7, 3]), 5);
  assert.equal(median([]), null);
  assert.deepEqual(values, before);
});

test('median conserve une médiane finie pour des valeurs finies proches de Number.MAX_VALUE', () => {
  assert.equal(median([Number.MAX_VALUE, Number.MAX_VALUE]), Number.MAX_VALUE);
});
