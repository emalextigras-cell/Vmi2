import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createHistoryBackfillSession,
  selectHistoryBackfillWindow
} from '../js/modules/history-backfill.js';

const start = Date.UTC(2026, 11, 3, 10);
const from = Date.UTC(2018, 4, 9);
const to = Date.UTC(2026, 11, 3, 12);

function createSession(overrides = {}) {
  return createHistoryBackfillSession({
    records: [],
    fromTimestamp: from,
    toTimestamp: to,
    maxRows: 3,
    maxDurationMs: 60_000,
    startedAt: start,
    ...overrides
  });
}

test('exige une fenêtre et des limites explicites et valides', () => {
  assert.throws(() => createHistoryBackfillSession({}), /fenêtre historique/);
  assert.throws(() => createSession({ maxRows: 0 }), /plafond de relevés/);
  assert.throws(() => createSession({ maxRows: 1.5 }), /plafond de relevés/);
  assert.throws(() => createSession({ maxDurationMs: 0 }), /durée maximale/);
  assert.throws(() => createSession({ fromTimestamp: to, toTimestamp: from }), /fenêtre historique/);
});

test('collecte au-delà des signatures connues sans appliquer la coupure incrémentale', () => {
  const session = createSession({
    records: [
      { rk: '12/11/2026 14:31:00', d: 188, syncPartial: false },
      { rk: '09/05/2018 07:00:50', d: 186, syncPartial: true }
    ]
  });

  assert.equal(session.classify({ rk: '12/11/2026 14:31:00', d: 188 }, start), 'skip');
  assert.equal(session.classify({ rk: '09/05/2018 07:00:50', d: 186 }, start), 'collect');
  assert.equal(session.classify({ rk: '09/05/2018 07:00:50', d: 186 }, start), 'skip');
  assert.equal(session.classify({ rk: '08/05/2018 07:00:50', d: 185 }, start), 'collect');
  assert.equal(session.snapshot().reservedRows, 2);
});

test('arrête la collecte dès que le plafond de lignes est atteint', () => {
  const session = createSession({ maxRows: 2 });

  assert.equal(session.classify({ rk: 'a', d: 1 }, start), 'collect');
  assert.equal(session.classify({ rk: 'b', d: 2 }, start), 'collect');
  assert.equal(session.snapshot().stopReason, 'row-limit');
  assert.equal(session.classify({ rk: 'c', d: 3 }, start), 'stop');
  assert.equal(session.snapshot().stopReason, 'row-limit');
  assert.equal(session.snapshot().complete, false);
  assert.equal(session.classify({ rk: 'd', d: 4 }, start), 'stop');
});

test('arrête la collecte à la deadline exacte', () => {
  const session = createSession({ maxDurationMs: 10_000 });

  assert.equal(session.classify({ rk: 'a', d: 1 }, start + 9_999), 'collect');
  assert.equal(session.classify({ rk: 'b', d: 2 }, start + 10_000), 'stop');
  assert.equal(session.snapshot().stopReason, 'time-limit');
  assert.equal(session.snapshot().complete, false);
});

test('une interruption ne peut pas être déclarée comme un rattrapage complet', () => {
  const session = createSession();

  assert.equal(session.finish('disconnected'), 'disconnected');
  assert.equal(session.snapshot().complete, false);
  assert.equal(session.snapshot().stopReason, 'disconnected');
  assert.throws(() => session.finish('unknown'), /Motif de fin/);
});

test('seule une fin explicitement confirmée est marquée complète', () => {
  const session = createSession();

  assert.throws(() => session.finish('completed'), /fenêtre demandée/);
  assert.equal(session.finish('completed', { windowCovered: true }), 'completed');
  assert.equal(session.snapshot().complete, true);
});

test('sélectionne la fenêtre sur les dates corrigées et conserve les dates absentes à part', () => {
  const rows = [
    { id: 'start', t: from },
    { id: 'inside', t: from + 1 },
    { id: 'end', t: to },
    { id: 'before', t: from - 1 },
    { id: 'after', t: to + 1 },
    { id: 'undated', t: null },
    { id: 'missing' }
  ];

  const result = selectHistoryBackfillWindow(rows, {
    fromTimestamp: from,
    toTimestamp: to
  });

  assert.deepEqual(result.inRange.map(row => row.id), ['start', 'inside', 'end']);
  assert.deepEqual(result.outsideRange.map(row => row.id), ['before', 'after']);
  assert.deepEqual(result.undated.map(row => row.id), ['undated', 'missing']);
});

test('refuse une horloge de contrôle invalide', () => {
  const session = createSession();
  assert.throws(() => session.classify({ rk: 'a', d: 1 }, NaN), /Horloge de contrôle/);
});


test('un plafond atteint ne peut jamais être requalifié en fenêtre complète', () => {
  const session = createSession({ maxRows: 1 });
  assert.equal(session.classify({ rk: 'only-row', d: 1 }, start), 'collect');
  assert.equal(session.snapshot().stopReason, 'row-limit');
  assert.equal(session.finish('completed', { windowCovered: true }), 'row-limit');
  assert.equal(session.snapshot().complete, false);
});
