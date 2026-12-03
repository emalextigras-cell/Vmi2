import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('la chronologie est la vue principale et les graphiques deviennent secondaires', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  const chronology = html.indexOf('id="historyChronology"');
  const charts = html.indexOf('id="historyCharts"');
  assert.ok(chronology > -1 && charts > chronology);
  assert.match(html.slice(charts, html.indexOf('</section>', charts)), /id="chartRH"/);
  assert.match(html, /<details id="historyCharts" class="history-charts" open>/);
  assert.match(html.slice(charts, html.indexOf('</section>', charts)), /id="telemetryTransitionTable"/);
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
  assert.match(html, /<details id="historyChronologyPanel" class="history-chronology-panel">\\s*<summary>Chronologie<\\/summary>/);
  assert.match(html, /<details id="historyChronologyPanel"[\\s\\S]*id="historySourceFilter"[\\s\\S]*id="historyChronology"[\\s\\S]*<\\/details>/);
  assert.doesNotMatch(html, /<details id="historyChronologyPanel" class="history-chronology-panel" open>/);
});
