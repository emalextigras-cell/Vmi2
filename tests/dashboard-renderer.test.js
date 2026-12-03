import test from 'node:test';
import assert from 'node:assert/strict';
import { renderDashboardDecisionSummary } from '../js/modules/dashboard-renderer.js';

function makeElement() {
  return {
    className: '',
    textContent: '',
    children: [],
    replaceChildren() { this.children = []; },
    append(...items) { this.children.push(...items); }
  };
}

function makeDocument(ids) {
  const elements = new Map(ids.map(id => [id, makeElement()]));
  return {
    elements,
    documentRef: {
      getElementById: id => elements.get(id) || null,
      createElement: () => makeElement()
    }
  };
}

const IDS = [
  'dashboardAnalysisStatus','dashboardConclusion','dashboardDataStatus',
  'dashboardHistoryFreshness','dashboardCoverage','dashboardConfidence',
  'dashboardIndoorRH','dashboardIndoorHA','dashboardTrend','dashboardTrendContext',
  'dashboardDeltaHA','dashboardDeltaContext','dashboardConnectionStatus',
  'dashboardOperatingSpeed','dashboardOperatingBoost','dashboardOperatingVacation',
  'dashboardLiveFreshness','dashboardHistoricalMeasurementStatus','dashboardHistoricalIndoorTemp',
  'dashboardHistoricalIndoorRH','dashboardHistoricalIndoorHA','dashboardHistoricalIncomingTemp',
  'dashboardHistoricalIncomingRH','dashboardHistoricalIncomingHA','dashboardHistoricalDeltaHA',
  'dashboardRecommendations','dashboardFindings',
  'dashboardAnalysisPeriod','dashboardLimits'
];

function makeSummary() {
  return {
    status: 'to-monitor',
    statusLabel: 'À surveiller',
    statusExplanation: 'Un constat de vigilance existe.',
    history: {
      recordCount: 48, latestAt: Date.UTC(2026, 0, 3, 12),
      ageMs: 3600000, lastSyncAt: Date.UTC(2026, 0, 3, 11)
    },
    latestMeasurement: {
      timestamp: Date.UTC(2026, 0, 3, 12), sourceLabel: 'Origine non documentée',
      indoorTemperature: 20, indoorRelativeHumidity: 61,
      incomingTemperature: 10, incomingRelativeHumidity: 50,
      indoorAbsoluteHumidity: 10.4, incomingAbsoluteHumidity: 4.7,
      deltaAbsoluteHumidity: 5.7
    },
    coverage: {
      acceptedSampleCount: 40, inputSampleCount: 48,
      observedCoveragePercent: 80, hygrometricRecordCoveragePercent: 90
    },
    confidence: 'Robustesse moyenne.',
    indicators: {
      indoorHumidity: {
        relativeHumidity: 61.2, absoluteHumidity: 10.4,
        sampleCount: 8, period: '2026-01-03'
      },
      indoorEvolution: {
        absoluteHumidityChange: 0.8, from: '2026-01-02', to: '2026-01-03'
      },
      incomingAirEffect: {
        deltaAbsoluteHumidity: 2.1, interpretation: 'incoming-drier'
      }
    },
    observedVmi: {
      connection: 'disconnected', displayedSpeed: 2,
      boostValue: 1, vacationValue: 0,
      agesMs: { salon: 1000, probes: 2000, state: 3000 }
    },
    recommendations: [{
      priority: 'à vérifier', title: 'Contrôler les mesures',
      text: '<img src=x onerror=alert(1)>', reason: 'Valeurs inhabituelles.'
    }],
    findings: [{
      code: 'trend-rising', level: 'caution',
      title: 'Tendance à la hausse', detail: 'Hausse observée.',
      recommendation: 'Vérifier les apports.'
    }],
    analysisPeriod: {
      firstAt: Date.UTC(2026, 0, 1), latestAt: Date.UTC(2026, 0, 3), recordCount: 48
    },
    limits: ['Aucune commande automatique.']
  };
}

test('affiche l’état, la couverture et les trois indicateurs sans recalcul métier', () => {
  const { elements, documentRef } = makeDocument(IDS);
  renderDashboardDecisionSummary(makeSummary(), { documentRef });

  assert.equal(elements.get('dashboardAnalysisStatus').className, 'advice warn');
  assert.equal(elements.get('dashboardAnalysisStatus').textContent, 'À surveiller');
  assert.match(elements.get('dashboardCoverage').textContent, /40 relevé\(s\) retenu\(s\) sur 48/);
  assert.equal(elements.get('dashboardIndoorRH').textContent, '61,2 %');
  assert.equal(elements.get('dashboardIndoorHA').textContent, '10,4 g/m³ · 8 relevé(s) · 2026-01-03');
  assert.equal(elements.get('dashboardTrend').textContent, '+0,8 g/m³');
  assert.equal(elements.get('dashboardDeltaHA').textContent, '+2,1 g/m³');
  assert.equal(elements.get('dashboardHistoricalIndoorTemp').textContent, '20 °C');
  assert.equal(elements.get('dashboardHistoricalIndoorRH').textContent, '61 %');
  assert.equal(elements.get('dashboardHistoricalIndoorHA').textContent, '10,4 g/m³');
  assert.equal(elements.get('dashboardHistoricalIncomingTemp').textContent, '10 °C');
  assert.equal(elements.get('dashboardHistoricalIncomingRH').textContent, '50 %');
  assert.equal(elements.get('dashboardHistoricalIncomingHA').textContent, '4,7 g/m³');
  assert.equal(elements.get('dashboardHistoricalDeltaHA').textContent, '+5,7 g/m³');
  assert.match(elements.get('dashboardHistoricalMeasurementStatus').textContent, /Origine non documentée/);
  assert.match(elements.get('dashboardDeltaContext').textContent, /air entrant est plus sec/);
});

test('distingue l’état Bluetooth déconnecté et l’âge des dernières réceptions', () => {
  const { elements, documentRef } = makeDocument(IDS);
  renderDashboardDecisionSummary(makeSummary(), { documentRef });

  assert.equal(elements.get('dashboardConnectionStatus').textContent, 'Liaison Bluetooth déconnectée.');
  assert.match(elements.get('dashboardLiveFreshness').textContent, /salon : moins d’une minute/);
  assert.match(elements.get('dashboardLiveFreshness').textContent, /état VMI : moins d’une minute/);
  assert.equal(elements.get('dashboardOperatingBoost').textContent, 'Boost : Actif');
  assert.equal(elements.get('dashboardOperatingVacation').textContent, 'Vacances : Arrêté');
});

test('insère les conseils et constats avec textContent sans interpréter le HTML', () => {
  const { elements, documentRef } = makeDocument(IDS);
  renderDashboardDecisionSummary(makeSummary(), { documentRef });

  const recommendation = elements.get('dashboardRecommendations').children[0];
  assert.equal(recommendation.children[2].textContent, '<img src=x onerror=alert(1)>');
  assert.equal(elements.get('dashboardFindings').children.length, 1);
  assert.equal(elements.get('dashboardLimits').children[0].textContent, 'Aucune commande automatique.');
});

test('affiche explicitement les données manquantes', () => {
  const { elements, documentRef } = makeDocument(IDS);
  const summary = makeSummary();
  summary.status = 'insufficient-data';
  summary.statusLabel = 'Données insuffisantes';
  summary.history.latestAt = null;
  summary.history.ageMs = null;
  summary.indicators.indoorHumidity.relativeHumidity = null;
  summary.indicators.indoorHumidity.absoluteHumidity = null;
  summary.indicators.indoorEvolution.absoluteHumidityChange = null;
  summary.indicators.incomingAirEffect.deltaAbsoluteHumidity = null;
  summary.indicators.incomingAirEffect.interpretation = 'unavailable';
  renderDashboardDecisionSummary(summary, { documentRef });

  assert.match(elements.get('dashboardDataStatus').textContent, /Aucun relevé historique/);
  assert.equal(elements.get('dashboardIndoorRH').textContent, '–');
  assert.equal(elements.get('dashboardTrend').textContent, 'Non disponible');
  assert.equal(elements.get('dashboardDeltaHA').textContent, 'Non disponible');
});
