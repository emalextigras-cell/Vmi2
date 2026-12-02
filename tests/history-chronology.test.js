import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHistoryChronology } from '../js/modules/history-chronology.js';

const at = (day, hour = 12, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();

const imported = {
  t: at(1, 10), st: 20, sh: 55, te: 10, he: 45,
  sourceArchiveId: 'archive-1', sourceFileName: 'vmi-export.csv'
};
const unattributed = { t: at(1, 11), st: 21, sh: 56, te: 11, he: 46 };

const fixture = {
  history: [imported, unattributed],
  sourceArchives: [{
    fileName: 'vmi-export.csv', format: 'csv', importCount: 2,
    importedAt: new Date(at(1, 9)).toISOString(),
    lastImportedAt: new Date(at(1, 10)).toISOString(), size: 1024
  }],
  liveSamples: [
    { t: at(1, 12), sessionId: 'session-123' },
    { t: at(1, 12, 30), sessionId: 'session-123' }
  ],
  stateTelemetry: [{
    t: at(1, 13), rawSpeed: 2, airChangesPerHour: 0.6,
    airflowM3h: 72, fixedAirflow: false
  }],
  metadata: { lastSync: at(1, 14) },
  periodStart: at(1, 0),
  periodEnd: at(1, 23)
};

test('construit une chronologie séparant historique, import, capture live, télémétrie et synchronisation', () => {
  const result = buildHistoryChronology(fixture);
  assert.equal(result.totalCount, 5);
  assert.deepEqual(result.items.map(item => item.type), [
    'history-sync', 'state-telemetry', 'live-session', 'history-day', 'source-import'
  ]);
  const day = result.items.find(item => item.type === 'history-day');
  assert.equal(day.sampleCount, 2);
  assert.equal(day.importedCount, 1);
  assert.equal(day.unknownCount, 1);
  assert.equal(day.records.length, 2);
});

test('les relevés sans archive restent d’origine non documentée et ne sont pas assimilés à Bluetooth', () => {
  const result = buildHistoryChronology({ ...fixture, sourceFilter: 'history' });
  assert.equal(result.items.length, 2);
  const day = result.items.find(item => item.type === 'history-day');
  assert.equal(day.sampleCount, 1);
  assert.equal(day.importedCount, 0);
  assert.equal(day.unknownCount, 1);
  assert.equal(result.items.some(item => item.type === 'history-sync'), true);
});

test('le filtre imports conserve uniquement les lignes et événements d’import', () => {
  const result = buildHistoryChronology({ ...fixture, sourceFilter: 'imports' });
  assert.equal(result.items.length, 2);
  assert.deepEqual(result.items.map(item => item.type), ['history-day', 'source-import']);
  const day = result.items[0];
  assert.equal(day.sampleCount, 1);
  assert.equal(day.importedCount, 1);
});

test('les captures live et la télémétrie restent filtrables séparément', () => {
  const live = buildHistoryChronology({ ...fixture, sourceFilter: 'live' });
  const telemetry = buildHistoryChronology({ ...fixture, sourceFilter: 'telemetry' });
  assert.deepEqual(live.items.map(item => item.type), ['live-session']);
  assert.equal(live.items[0].sampleCount, 2);
  assert.deepEqual(telemetry.items.map(item => item.type), ['state-telemetry']);
  assert.equal(telemetry.items[0].rawSpeed, 2);
});

test('la chronologie respecte les bornes temporelles', () => {
  const result = buildHistoryChronology({
    ...fixture,
    periodStart: at(1, 12),
    periodEnd: at(1, 13)
  });
  assert.ok(result.items.every(item => item.timestamp >= at(1, 12) && item.timestamp <= at(1, 13)));
});
