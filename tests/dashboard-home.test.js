import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('l’accueil expose le centre de pilotage et ses trois indicateurs sans commandes', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  const worker = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  const start = html.indexOf('id="accueil"');
  const end = html.indexOf('</section>', start);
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
  assert.match(home, /<details class="assistant-details dashboard-details dashboard-measurement-details">[\s\S]*?Afficher les 7 dernières valeurs enregistrées/);
  assert.match(home, /<details class="assistant-details dashboard-details dashboard-measurement-details">[\s\S]*?Afficher les 7 dernières valeurs Bluetooth/);
  assert.match(home, /href="#historique">Graphiques et historique/);
  assert.match(home, /href="#analyses">Analyses détaillées/);
  assert.doesNotMatch(home, /data-r=|data-v=|data-advanced=/, 'Aucune commande VMI sur l’accueil');
  assert.match(app, /buildDashboardDecisionSummary/);
  assert.match(app, /renderDashboardDecisionSummary/);
  assert.match(app, /updateDashboardLiveMeasurements\(p\)/);
  assert.match(home, /Dernières mesures historiques/);
  assert.match(home, /Dernières mesures Bluetooth reçues/);
  assert.match(worker, /\.\/js\/modules\/dashboard-summary\.js/);
  assert.match(worker, /\.\/js\/modules\/dashboard-renderer\.js/);
});
