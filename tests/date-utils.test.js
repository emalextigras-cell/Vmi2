import test from 'node:test';
import assert from 'node:assert/strict';
import { localDaySegments } from '../js/modules/date-utils.js';

test('localDaySegments garde un intervalle contenu dans un jour local', () => {
  const start = new Date(2026, 0, 5, 8).getTime();
  const end = new Date(2026, 0, 5, 10).getTime();
  assert.deepEqual([...localDaySegments(start, end)], [{
    start,
    end,
    durationMs: 2 * 3600000,
    dateKey: '2026-01-05'
  }]);
});

test('localDaySegments coupe un intervalle au minuit local sans perte de durée', () => {
  const start = new Date(2026, 0, 5, 23).getTime();
  const end = new Date(2026, 0, 6, 2).getTime();
  const segments = [...localDaySegments(start, end)];
  assert.equal(segments.length, 2);
  assert.deepEqual(segments.map(segment => segment.dateKey), ['2026-01-05', '2026-01-06']);
  assert.equal(segments.reduce((sum, segment) => sum + segment.durationMs, 0), end - start);
  assert.equal(segments[0].end, segments[1].start);
});

test('localDaySegments ne produit rien pour un intervalle vide, inversé ou invalide', () => {
  const start = new Date(2026, 0, 5, 8).getTime();
  assert.deepEqual([...localDaySegments(start, start)], []);
  assert.deepEqual([...localDaySegments(start + 1, start)], []);
  assert.deepEqual([...localDaySegments(NaN, start)], []);
});
