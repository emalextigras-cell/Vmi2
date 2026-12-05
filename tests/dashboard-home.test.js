import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('l’accueil expose le centre de pilotage et ses trois indicateurs sans commandes', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  const worker = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  const start = html.indexOf('id="accueil"');
  const end = html.indexOf('<section class="card diagnostic-page"', start);
  const home = html.slice(start, end);

  for (const id of [
    'dashboardConclusion','dashboardAnalysisStatus','dashboardDataStatus',
    'dashboardHistoryFreshness','dashboardCoverage','dashboardConfidence',
    'dashboardIndoorRH','dashboardIndoorHA','dashboardTrend','dashboardTrendContext',
    'dashboardDeltaHA','dashboardDeltaContext','dashboardConnectionStatus',
    'dashboardOperatingSpeed','dashboardOperatingBoost','dashboardOperatingVacation',
    'dashboardLiveFreshness','dashboardRecommendations','dashboardFindings','dashboardLimits',
    'dashboardHistoricalMeasurementStatus',
    'dashboardHistoricalIndoorTemp',
    'dashboardHistoricalIndoorRH',
    'dashboardHistoricalIndoorHA',
    'dashboardHistoricalIncomingTemp',
    'dashboardHistoricalIncomingRH',
    'dashboardHistoricalIncomingHA',
    'dashboardHistoricalDeltaHA',
    'dashboardLiveMeasurementStatus',
    'dashboardLiveIndoorTemp',
    'dashboardLiveIndoorRH',
    'dashboardLiveIndoorHA',
    'dashboardLiveIncomingTemp',
    'dashboardLiveIncomingRH',
    'dashboardLiveIncomingHA',
    'dashboardLiveDeltaHA'
  ]) {
    assert.ok(home.includes('id="' + id + '"'), 'Identifiant d’accueil présent : ' + id);
  }
  assert.equal((home.match(/class="metric"/g) || []).length, 17, 'Les 3 indicateurs et les 14 mesures détaillées sont conservés');
  assert.match(home, /<section class="dashboard-measurement-panel dashboard-live-panel"/);
  assert.match(home, /<section class="dashboard-measurement-panel dashboard-history-panel"/);
  assert.doesNotMatch(home, /dashboard-measurement-details|Afficher les 7 dernières valeurs/);
  assert.match(home, /href="#historyCharts">Voir les graphiques/);
  assert.match(home, /href="#reglages">Connexion Bluetooth/);
  assert.match(home, /href="#analyses">Analyses détaillées/);
  assert.match(home, /<details class="assistant-details dashboard-details dashboard-secondary-details">/);
  assert.match(html, /<details id="historyCharts" class="history-charts" open>/);
  assert.doesNotMatch(home, /data-r=|data-v=|data-advanced=/, 'Aucune commande VMI sur l’accueil');
  assert.match(app, /buildDashboardDecisionSummary/);
  assert.match(app, /renderDashboardDecisionSummary/);
  assert.equal((app.match(/buildVmiAssistantSummary\\(/g) || []).length, 1, 'Une seule synthèse assistant est calculée par rafraîchissement.');
  assert.match(app, /const assistantSummary=buildVmiAssistantSummary\\(analysisData,analysisOptions,analysisContext\\)/);
  assert.match(app, /analysisContext,\\s*assistantSummary,\\s*metadata:meta/);
  assert.match(app, /analysisContext,assistantSummary,onError:log/);
  assert.match(app, /updateDashboardLiveMeasurements\(p\)/);
  assert.match(home, /Dernier relevé enregistré/);
  assert.match(home, /Mesures Bluetooth en direct/);
  assert.match(worker, /\.\/js\/modules\/dashboard-summary\.js/);
  assert.match(worker, /\.\/js\/modules\/dashboard-renderer\.js/);
});

test('le renouvellement transmis par Bluetooth est accessible dans un volet repliable', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /<details class="telemetry-renewal">\s*<summary>Renouvellement transmis par Bluetooth \(vol\/h\)<\/summary>/);
  assert.match(html, /<details class="telemetry-renewal">[\s\S]*id="telemetrySummary"[\s\S]*id="telemetryRenewalChart"[\s\S]*<\/details>/);
});
