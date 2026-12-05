import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Connexion regroupe liaison, synchronisation, live, état observé, commandes et diagnostic', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const start = html.indexOf('<section class="card connection-center" id="reglages"');
  const end = html.indexOf('<section class="card" id="analyses"', start);
  const connection = html.slice(start, end);
  assert.ok(start > -1 && end > start);
  for (const id of [
    'conn','disc','bleState','st','connectionLastChange','err',
    'clk','dlh','dlp','startLiveCapture','stopLiveCapture','liveCaptureStatus',
    'observedVmiPanel','manualCommandsPanel','cmdResult','technicalDiagnostic',
    'technicalDiagnosticFreshness','logDetails'
  ]) {
    assert.ok(connection.includes('id="' + id + '"'), 'Élément Connexion présent : ' + id);
  }
  assert.match(connection, /class="connection-panel" id="connectionBluetooth"/);
  assert.match(connection, /class="connection-panel" id="connectionHistory"/);
  assert.match(connection, /id="st" class="status" role="status" aria-live="polite"/);
  assert.match(connection, /id="err" class="error" role="alert" aria-live="assertive"/);
  assert.match(connection, /Ferme l’application VMI\\+/);
  assert.match(connection, /synchronisation historique démarre automatiquement/);
});

test('les commandes manuelles sont séparées des valeurs observées et de la synchronisation', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const observedStart = html.indexOf('id="observedVmiPanel"');
  const manualStart = html.indexOf('id="manualCommandsPanel"');
  const technicalStart = html.indexOf('id="technicalDiagnostic"');
  const observed = html.slice(observedStart, manualStart);
  const manual = html.slice(manualStart, technicalStart);
  assert.ok(observedStart > -1 && manualStart > observedStart && technicalStart > manualStart);
  assert.match(observed, /id="sp"/);
  assert.match(observed, /id="bo"/);
  assert.doesNotMatch(observed, /data-r=/);
  assert.match(manual, /data-r="24"/);
  assert.match(manual, /data-r="25"/);
  assert.match(manual, /data-r="26"/);
  assert.doesNotMatch(manual, /id="dlh"|id="clk"/);
});

test('le statut Bluetooth expose les six états sans modifier les commandes du service', async () => {
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  const service = await readFile(new URL('../js/modules/bluetooth-service.js', import.meta.url), 'utf8');
  assert.match(app, /createConnectionStatusTracker/);
  assert.match(app, /connectionLastChange/);
  assert.match(app, /setStatus\('Synchronisation de l’historique VMI en cours/);
  assert.match(service, /startHistoryTransfer/);
  assert.match(service, /setStatus/);
});
