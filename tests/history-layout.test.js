import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('les graphiques historiques sont regroupés dans Graphiques et la chronologie reste dans Historique', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  const graphSection = html.indexOf('id="graphiques"');
  const charts = html.indexOf('id="historyCharts"');
  const historySection = html.indexOf('<section class="card" id="historique">');
  const chronology = html.indexOf('id="historyChronology"');
  const dataSection = html.indexOf('<section class="card data-section" id="donnees"');
  assert.ok(graphSection > -1 && charts > graphSection && historySection > charts && chronology > historySection);
  const graphMarkup = html.slice(graphSection, historySection);
  const historyMarkup = html.slice(historySection, dataSection);
  assert.match(graphMarkup, /id="chartRH"/);
  assert.match(graphMarkup, /id="telemetryTransitionTable"/);
  assert.match(graphMarkup, /class="history-period-controls"/);
  assert.match(graphMarkup, /id="dayPicker"/, 'Le sélecteur commun doit rester dans Graphiques');
  assert.match(historyMarkup, /href="#dayPicker">modifier la période dans Graphiques<\/a>/i, 'Historique doit proposer un accès explicite au filtre partagé');
  assert.match(historyMarkup, /période de la chronologie est partagée avec les graphiques/i);
  assert.doesNotMatch(historyMarkup, /id="historyCharts"/);
  assert.match(html, /<details id="historyCharts" class="history-charts" open>/);
  assert.match(app, /buildHistoryChronology\(/);
  assert.match(app, /renderHistoryChronologyView\(chronology/);
});

test('les filtres de source distinguent import, historique non attribué, live et télémétrie', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  for (const value of ['all','imports','history','live','telemetry']) {
    assert.match(html, new RegExp('<option value="' + value + '">'));
  }
  assert.match(html, /origine non documentée/);
  assert.match(app, /historySourceFilter='all'/);
  assert.match(app, /sourceArchives=archives/);
});

test('les captures live et la télémétrie restent stockées séparément de l’historique', async () => {
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.match(app, /history:data,sourceArchives,liveSamples,stateTelemetry/);
  assert.match(app, /metadata:meta/);
  assert.match(app, /from '\.\/modules\/history-chronology\.js'/);
  assert.match(app, /from '\.\/modules\/history-chronology-renderer\.js'/);
});

test('la chronologie est placée dans un volet repliable fermé par défaut', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /<details id="historyChronologyPanel" class="history-chronology-panel">\s*<summary>Chronologie<\/summary>/);
  assert.match(html, /<details id="historyChronologyPanel"[\s\S]*id="historySourceFilter"[\s\S]*id="historyChronology"[\s\S]*<\/details>/);
  assert.doesNotMatch(html, /<details id="historyChronologyPanel" class="history-chronology-panel" open>/);
});
