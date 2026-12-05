import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDashboardDecisionSummary } from '../js/modules/dashboard-summary.js';

const HOUR = 60 * 60 * 1000;

function makeHistory(days = 7, rising = false) {
  const start = Date.UTC(2026, 0, 1);
  const rows = [];
  for (let day = 0; day < days; day++) {
    for (let hour = 0; hour < 24; hour++) {
      rows.push({
        t: start + day * 24 * HOUR + hour * HOUR,
        st: 20,
        sh: rising ? 45 + day * 2 : 60,
        te: 10,
        he: 50,
        tExt: 12,
        vmiModeRaw: 1
      });
    }
  }
  return rows;
}

test('retourne un état insuffisant sans historique et conserve les valeurs absentes', () => {
  const result = buildDashboardDecisionSummary({}, Date.UTC(2026, 0, 10));
  assert.equal(result.status, 'insufficient-data');
  assert.equal(result.history.recordCount, 0);
  assert.equal(result.history.latestAt, null);
  assert.equal(result.indicators.indoorHumidity.relativeHumidity, null);
  assert.equal(result.observedVmi.connection, 'unknown');
  assert.equal(result.automaticCommandsEnabled, false);
});

test('sépare la date du dernier historique de la période analysée', () => {
  const history = makeHistory(8);
  const analysisData = history.slice(-7 * 24);
  const lastSync = Date.UTC(2026, 0, 9);
  const now = Date.UTC(2026, 0, 10);
  const result = buildDashboardDecisionSummary({
    history,
    analysisData,
    metadata: { lastSync }
  }, now);

  assert.equal(result.history.recordCount, 8 * 24);
  assert.equal(result.history.latestAt, history.at(-1).t);
  assert.equal(result.history.lastSyncAt, lastSync);
  assert.equal(result.analysisPeriod.recordCount, 7 * 24);
  assert.equal(result.analysisPeriod.firstAt, analysisData[0].t);
  assert.equal(result.history.ageMs, now - history.at(-1).t);
  assert.equal(result.latestMeasurement.timestamp, history.at(-1).t);
  assert.equal(result.latestMeasurement.indoorTemperature, 20);
  assert.equal(result.latestMeasurement.indoorRelativeHumidity, 60);
  assert.equal(result.latestMeasurement.incomingTemperature, 10);
  assert.equal(result.latestMeasurement.incomingRelativeHumidity, 50);
  assert.ok(Number.isFinite(result.latestMeasurement.indoorAbsoluteHumidity));
  assert.ok(Number.isFinite(result.latestMeasurement.incomingAbsoluteHumidity));
  assert.ok(Number.isFinite(result.latestMeasurement.deltaAbsoluteHumidity));
  assert.equal(result.latestMeasurement.sourceLabel, 'Origine non documentée');
});

test('expose les trois indicateurs avec leur méthode et la convention de signe de ΔHA', () => {
  const history = makeHistory();
  const result = buildDashboardDecisionSummary({ history });

  assert.ok(Number.isFinite(result.indicators.indoorHumidity.relativeHumidity));
  assert.ok(Number.isFinite(result.indicators.indoorHumidity.absoluteHumidity));
  assert.equal(result.indicators.indoorHumidity.method, 'médiane journalière des relevés valides');
  assert.ok(Number.isFinite(result.indicators.incomingAirEffect.deltaAbsoluteHumidity));
  assert.equal(result.indicators.incomingAirEffect.convention, 'intérieur - air entrant');
  assert.equal(result.indicators.incomingAirEffect.interpretation, 'incoming-drier');
  assert.equal(result.indicators.indoorEvolution.method, 'différence entre les deux dernières médianes journalières admissibles');
});

test('le dernier relevé partiel reste daté sans compléter les champs manquants avec une ancienne mesure', () => {
  const history = makeHistory(2);
  history.push({ t: history.at(-1).t + HOUR, st: 19, sourceFileName: 'vmi-plus.csv' });
  const result = buildDashboardDecisionSummary({ history });

  assert.equal(result.latestMeasurement.timestamp, history.at(-1).t);
  assert.equal(result.latestMeasurement.indoorTemperature, 19);
  assert.equal(result.latestMeasurement.indoorRelativeHumidity, null);
  assert.equal(result.latestMeasurement.incomingTemperature, null);
  assert.equal(result.latestMeasurement.incomingRelativeHumidity, null);
  assert.equal(result.latestMeasurement.indoorAbsoluteHumidity, null);
  assert.equal(result.latestMeasurement.sourceLabel, 'Import VMI+ · vmi-plus.csv');
});

test('classe à surveiller lorsqu’un constat existant porte le niveau caution', () => {
  const history = makeHistory(14, true);
  const result = buildDashboardDecisionSummary({ history });

  assert.equal(result.status, 'to-monitor');
  assert.equal(result.statusLabel, 'À surveiller');
  assert.ok(result.recommendations.length > 0);
});

test('ne produit jamais une anomalie probable ni une commande automatique', () => {
  const result = buildDashboardDecisionSummary({ history: makeHistory() });
  assert.equal(result.probableAnomalySupported, false);
  assert.equal(result.automaticCommandsEnabled, false);
  assert.notEqual(result.status, 'probable-anomaly');
});

test('conserve séparément la connexion, la vitesse affichée et les états Bluetooth observés', () => {
  const history = makeHistory();
  const result = buildDashboardDecisionSummary({
    history,
    live: {
      connected: true,
      current: { vit: 2, boost: 1, hol: 0 },
      lastSeen: { state: Date.UTC(2026, 0, 8) }
    }
  });

  assert.equal(result.observedVmi.connection, 'connected');
  assert.equal(result.observedVmi.displayedSpeed, 2);
  assert.equal(result.observedVmi.boostValue, 1);
  assert.equal(result.observedVmi.vacationValue, 0);
  assert.equal(result.observedVmi.lastStateAt, Date.UTC(2026, 0, 8));
  assert.equal(result.observedVmi.source, 'bluetooth-live');
});


test('expose les horodatages et âges des flux live sans les confondre avec l’historique', () => {
  const history = makeHistory();
  const now = history.at(-1).t + 10 * 60 * 1000;
  const result = buildDashboardDecisionSummary({
    history,
    live: {
      connected: false,
      current: { vit: 2 },
      lastSeen: {
        salon: now - 1000,
        probes: now - 2000,
        state: now - 3000
      }
    }
  }, now);

  assert.equal(result.observedVmi.connection, 'disconnected');
  assert.equal(result.observedVmi.agesMs.salon, 1000);
  assert.equal(result.observedVmi.agesMs.probes, 2000);
  assert.equal(result.observedVmi.agesMs.state, 3000);
  assert.ok(result.findings.every(item => typeof item.code === 'string'));
  assert.ok(result.history.latestAt < result.observedVmi.lastStateAt);
});


test('utilise la synthèse assistant fournie au lieu de la recalculer', () => {
  const assistantSummary = {
    confidence: 'Confiance partagée',
    recommendations: [{ priority: 'information', title: 'Conseil partagé', text: 'Texte', reason: 'Même calcul' }],
    limits: ['Limite issue de la synthèse partagée']
  };
  const result = buildDashboardDecisionSummary({
    history: makeHistory(),
    assistantSummary
  });

  assert.equal(result.confidence, 'Confiance partagée');
  assert.deepEqual(result.recommendations, assistantSummary.recommendations);
  assert.ok(result.limits.includes('Limite issue de la synthèse partagée'));
});
