import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { minMax } from '../js/modules/numeric-utils.js';

test('minMax gère un tableau vide et un tableau sans valeur finie', () => {
  assert.equal(minMax([]), null);
  assert.equal(minMax([NaN, Infinity, -Infinity]), null);
});

test('minMax retourne les bornes exactes d’un singleton et de valeurs négatives', () => {
  assert.deepEqual(minMax([7]), { min: 7, max: 7 });
  assert.deepEqual(minMax([-9, -2, -15, -4]), { min: -15, max: -2 });
});

test('minMax ignore explicitement NaN et les infinis', () => {
  assert.deepEqual(minMax([NaN, 4, Infinity, -3, -Infinity, 8]), { min: -3, max: 8 });
});

test('minMax reste équivalent à Math.min/Math.max sur des valeurs finies', () => {
  let seed = 0xC0FFEE;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const values = Array.from({ length: 1000 }, () => (random() - 0.5) * 2000);
  assert.deepEqual(minMax(values), {
    min: Math.min(...values),
    max: Math.max(...values)
  });
});

test('minMax traite 300 000 valeurs sans spread ni dépassement de pile', () => {
  const values = Array.from({ length: 300_000 }, (_, index) => index - 150_000);
  assert.deepEqual(minMax(values), { min: -150_000, max: 149_999 });
});

test('les modules concernés ne développent plus de grandes séries dans Math.min/Math.max', async () => {
  for (const path of [
    '../js/app.js',
    '../js/modules/chart-renderer.js',
    '../js/modules/bluetooth-telemetry-chart.js'
  ]) {
    const source = await readFile(new URL(path, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /Math\.(?:min|max)\s*\(\s*\.\.\./, path);
  }
});
