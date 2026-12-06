import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

test('APP_SHELL contient les points d’entrée et ressources nécessaires sans embarquer les outils de test', async () => {
  const serviceWorker = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  const core = await readFile(new URL('../js/modules/core.js', import.meta.url), 'utf8');
  const start = serviceWorker.indexOf('const APP_SHELL = [');
  const end = serviceWorker.indexOf('\n];', start);
  assert.notEqual(start, -1, 'Déclaration APP_SHELL introuvable dans sw.js');
  assert.notEqual(end, -1, 'Fin de la déclaration APP_SHELL introuvable dans sw.js');
  const declaration = serviceWorker.slice(start, end);
  const cachedFiles = [...declaration.matchAll(/['"]([^'"]+)['"]/g)].map(item => item[1]);

  assert.ok(cachedFiles.includes('./js/app.js'), 'Le point d’entrée doit être précaché');
  assert.ok(cachedFiles.includes('./js/modules/dashboard-summary.js'), 'Le modèle de l’accueil doit être précaché');
  assert.ok(cachedFiles.includes('./js/modules/dashboard-renderer.js'), 'Le rendu de l’accueil doit être précaché');
  assert.ok(cachedFiles.includes('./js/modules/numeric-utils.js'), 'Les utilitaires numériques doivent être précachés');
  assert.ok(cachedFiles.includes('./js/modules/analysis-selection.js'), 'Le sélecteur de période des analyses doit être précaché');
  assert.ok(cachedFiles.includes('./js/modules/temporal-analysis-renderer.js'), 'Le rendu temporel doit être précaché');
  assert.ok(cachedFiles.includes('./js/modules/history-chronology.js'), 'La chronologie doit être précachée');
  assert.ok(cachedFiles.includes('./js/modules/history-chronology-renderer.js'), 'Le rendu de la chronologie doit être précaché');
  assert.ok(cachedFiles.includes('./js/modules/connection-status.js'), 'Le statut de connexion doit être précaché');
  assert.ok(cachedFiles.includes('./vendor/xlsx.full.min.js'), 'La bibliothèque Excel locale doit être disponible hors ligne');
  assert.ok(!declaration.includes('./tests/'), 'Les pages de test ne doivent pas être dans le cache de production');

  const versionLine = core.split('\n').find(line => line.startsWith('export const APP_VERSION = '));
  const appVersion = versionLine?.split("'")[1];
  assert.ok(appVersion, 'APP_VERSION introuvable dans core.js');
  assert.ok(serviceWorker.includes(`const CACHE_NAME = 'vmi-test-v${appVersion}-cache-`), 'Le cache du service worker doit utiliser la même version applicative');
});

test('SheetJS est chargé depuis le bundle local avec une empreinte SRI', async () => {
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  const bundle = await readFile(new URL('../vendor/xlsx.full.min.js', import.meta.url), 'utf8');
  const core = await readFile(new URL('../js/modules/core.js', import.meta.url), 'utf8');
  const integrity = createHash('sha384').update(bundle).digest('base64');
  assert.ok(app.includes(`url:'./vendor/xlsx.full.min.js',integrity:'sha384-${integrity}'`));
  assert.match(bundle, /^\/\*! xlsx\.js \(C\) 2013-present SheetJS/);
  assert.match(core, /APP_VERSION = '24'/);
});


test('les commandes avancées non validées restent masquées et bloquées à l’exécution', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.match(html, /id="unverifiedAdvancedCommands"/);
  assert.match(html, /<div hidden aria-hidden="true">[\s\S]*data-advanced="preheatPower"[^>]*disabled/);
  assert.match(html, /Commandes masquées par précaution[\s\S]*capturer chaque action dans l’application officielle VMI\+ avant toute réactivation/);
  assert.match(app, /const ADVANCED_COMMANDS_ENABLED = false;/);
  assert.match(app, /if\(!ADVANCED_COMMANDS_ENABLED\)[\s\S]*Commande avancée bloquée/);
});


test('la navigation principale expose les six rubriques UX et un espace Graphiques distinct', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const nav = html.slice(html.indexOf('<nav class="main-nav"'), html.indexOf('</nav>'));
  const links = [...nav.matchAll(/<a href="#([^"]+)">([^<]+)<\/a>/g)].map(([, id, label]) => [id, label]);
  assert.deepEqual(links, [
    ['reglages', 'Connexion'],
    ['donnees', 'Données'],
    ['graphiques', 'Graphiques'],
    ['accueil', 'Accueil'],
    ['diagnostic', 'Diagnostic'],
    ['historique', 'Historique']
  ]);
  assert.equal(links.length, 6, 'La navigation contient exactement six rubriques');

  const graphStart = html.indexOf('id="graphiques"');
  const analysesStart = html.indexOf('id="analyses"');
  const historyStart = html.indexOf('id="historique"');
  const dataStart = html.indexOf('id="donnees"');
  const graphMarkup = html.slice(graphStart, historyStart);
  const historyMarkup = html.slice(historyStart, dataStart);
  assert.ok(graphStart > -1 && analysesStart > graphStart, 'Les analyses spécialisées restent dans Graphiques');
  assert.match(graphMarkup, /id="historyCharts"/, 'Les graphiques historiques sont dans Graphiques');
  assert.doesNotMatch(historyMarkup, /id="historyCharts"/, 'Historique conserve la chronologie sans dupliquer les graphiques');
  assert.match(graphMarkup, /pas de capteur autonome ni de flux live continu/i, 'Aucun flux live permanent n’est annoncé');

  const liveMeasurements = html.indexOf('<details class="card compact"><summary>Mesures en direct</summary>');
  assert.ok(liveMeasurements > -1 && dataStart > liveMeasurements, 'Le bloc de mesures de session reste dans Connexion');
  for (const id of ['analysis-hygrometry','analysis-temporal','analysis-speeds','analysis-energy','analysis-quality']) {
    assert.match(graphMarkup, new RegExp('id="' + id + '"'), 'Section d’analyse conservée : ' + id);
  }
  assert.match(graphMarkup, /data-analysis-period="7d" aria-pressed="true"/);
  for (const id of ['fanEnergyEstimate','fanEnergyByMode','dailyEnergyClimateContext','weeklyDiagnostic','targetRH','minSamples','seasonalAdvice','speedAnalysis','energyReadiness']) {
    assert.match(graphMarkup, new RegExp('id="' + id + '"'), 'Identifiant fonctionnel conservé : ' + id);
  }
});


test('les estimations énergétiques sont regroupées dans Analyses et Données mène aux opérations de sauvegarde', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const analysesStart = html.indexOf('id="analyses"');
  const dataStart = html.indexOf('id="donnees"');
  const historyStart = html.indexOf('id="historique"');
  const advancedStart = html.indexOf('id="advancedTools"', dataStart);
  assert.ok(analysesStart > -1 && historyStart > analysesStart && dataStart > historyStart && advancedStart > dataStart);
  const analysesMarkup = html.slice(analysesStart, historyStart);
  const dataMarkup = html.slice(dataStart, advancedStart);
  assert.match(analysesMarkup, /id="energyEstimateCard"/);
  assert.match(analysesMarkup, /id="energyReadiness"/);
  assert.doesNotMatch(dataMarkup, /id="energyEstimateCard"/);
  assert.match(dataMarkup, /id="dataBackup"/);
});
