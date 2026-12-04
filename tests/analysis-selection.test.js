import test from 'node:test';
import assert from 'node:assert/strict';
import { selectAnalysisRange } from '../js/modules/analysis-selection.js';

const HOUR = 60 * 60 * 1000;

function makeHistory(days = 20) {
  const start = new Date(2026, 0, 1, 12).getTime();
  return Array.from({ length: days }, (_, day) => ({
    t: start + day * 24 * HOUR,
    st: 20,
    sh: 55,
    te: 10,
    he: 45
  }));
}

test('la période des analyses est indépendante et vaut 7 jours par défaut', () => {
  const history = makeHistory(20);
  const latest = history.at(-1).t;
  const analysis = selectAnalysisRange(history, { maxTimestamp: latest });

  assert.ok(analysis.length < history.length);
  assert.equal(analysis.at(-1).t, latest);
  assert.ok(analysis[0].t >= latest - 7 * 24 * HOUR);
  assert.ok(analysis[0].t < latest - 6 * 24 * HOUR);
});

test('les fenêtres 24 h, 7 jours et 30 jours sont ancrées sur le dernier relevé', () => {
  const history = makeHistory(40);
  const latest = history.at(-1).t;

  for (const [period, days] of [['24h', 1], ['7d', 7], ['30d', 30]]) {
    const rows = selectAnalysisRange(history, { period, maxTimestamp: latest });
    assert.ok(rows.length > 0);
    assert.equal(rows.at(-1).t, latest);
    assert.ok(rows[0].t >= latest - days * 24 * HOUR);
    assert.ok(rows[0].t < latest - (days - 1) * 24 * HOUR);
  }
});

test('la vue saisonnière conserve tout l’historique admissible', () => {
  const history = makeHistory();
  const rows = selectAnalysisRange(history, { period: 'season', maxTimestamp: history.at(-1).t });
  assert.equal(rows.length, history.length);
});

test('la sélection d’analyse exclut les essais d’usine sans modifier l’historique', () => {
  const history = makeHistory(3);
  history[1].factoryTest = true;
  const sourceBefore = history.map(row => ({ ...row }));

  const rows = selectAnalysisRange(history, {
    period: 'season',
    maxTimestamp: history.at(-1).t
  });

  assert.deepEqual(rows.map(row => row.t), [history[0].t, history[2].t]);
  assert.equal(rows.some(row => row.factoryTest === true), false);
  assert.deepEqual(history, sourceBefore, 'la sélection ne doit ni supprimer ni modifier les données sources');
  assert.equal(history.length, 3, 'la ligne d’essai reste présente dans l’historique');
});

test('la période personnalisée inclut les journées de début et de fin', () => {
  const history = makeHistory(10);
  const rows = selectAnalysisRange(history, {
    period: 'custom',
    customStart: '2026-01-03',
    customEnd: '2026-01-05',
    maxTimestamp: history.at(-1).t
  });
  assert.deepEqual(rows.map(row => new Date(row.t).getDate()), [3, 4, 5]);
});

test('une plage personnalisée invalide ou inversée ne sélectionne aucun relevé', () => {
  const history = makeHistory();
  assert.deepEqual(selectAnalysisRange(history, {
    period: 'custom', customStart: '2026-02-30', customEnd: '2026-03-01',
    maxTimestamp: history.at(-1).t
  }), []);
  assert.deepEqual(selectAnalysisRange(history, {
    period: 'custom', customStart: '2026-01-06', customEnd: '2026-01-05',
    maxTimestamp: history.at(-1).t
  }), []);
});
