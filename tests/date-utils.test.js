import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { localDay, localDateKey, localDaySegments, shiftDay, shiftLocalDate, formatDuration, localDayBounds } from '../js/modules/date-utils.js';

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

test('localDay réutilise le format YYYY-MM-DD de la date locale', () => {
  assert.match(localDay(), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(localDay(), localDateKey(Date.now()));
});

test('shiftDay conserve le calendrier local aux changements de mois et années bissextiles', () => {
  assert.equal(shiftDay('2024-02-28', 1), '2024-02-29');
  assert.equal(shiftDay('2024-03-01', -1), '2024-02-29');
  assert.equal(shiftDay('2026-01-01', -1), '2025-12-31');
});

test('shiftLocalDate conserve les dates locales et invalide les débordements JavaScript', () => {
  const leapEve = new Date(2024, 1, 28, 16, 45);
  const next = shiftLocalDate(leapEve, 1);
  assert.equal(localDateKey(next.getTime()), '2024-02-29');
  assert.equal(next.getHours(), 0);
  const previous = shiftLocalDate(new Date(2024, 2, 1, 12), -1);
  assert.equal(localDateKey(previous.getTime()), '2024-02-29');
  assert.ok(Number.isNaN(shiftLocalDate(new Date(2026, 0, 1), -200_000_000).getTime()));
});

test('formatDuration conserve le format partagé en minutes, heures et jours', () => {
  assert.equal(formatDuration(0), '0 min');
  assert.equal(formatDuration(59_000), '1 min');
  assert.equal(formatDuration(3_600_000), '1 h 0 min');
  assert.equal(formatDuration(86_400_000), '1 j 0 h');
  assert.equal(formatDuration(90_000_000), '1 j 1 h');
});


test('localDayBounds retourne deux minuits locaux consécutifs', () => {
  const range = localDayBounds('2026-11-10');
  assert.equal(localDateKey(range.start), '2026-11-10');
  assert.equal(localDateKey(range.end), '2026-11-11');
  assert.equal(new Date(range.start).getHours(), 0);
  assert.equal(new Date(range.end).getHours(), 0);
});

test('localDayBounds respecte les journées de 23 h et 25 h lors des changements DST', () => {
  const script = `import { localDayBounds } from './js/modules/date-utils.js';\nfor (const date of ['2026-03-29','2026-10-25']) { const range=localDayBounds(date); console.log(range.end-range.start); }`;
  const durations = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: process.cwd(),
    env: { ...process.env, TZ: 'Europe/Paris' },
    encoding: 'utf8'
  }).trim().split(/\\s+/).map(Number);
  assert.deepEqual(durations, [23 * 3600000, 25 * 3600000]);
});
