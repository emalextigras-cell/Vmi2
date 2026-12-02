import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Données regroupe import, export, sauvegarde et restauration après Historique', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const historyStart = html.indexOf('<section class="card" id="historique">');
  const dataStart = html.indexOf('<section class="card data-section" id="donnees"');
  const advancedStart = html.indexOf('id="advancedTools"', dataStart);
  assert.ok(historyStart > -1 && dataStart > historyStart && advancedStart > dataStart);
  const history = html.slice(historyStart, dataStart);
  const data = html.slice(dataStart, advancedStart);

  for (const id of ['fx','clearImport','importInfo','storageProtection','backupReminder',
    'backupReminderExport','expHist','expBackup','includeSourceArchives','includeLiveSamples',
    'restoreFile','backupInfo','sourceArchiveList']) {
    assert.ok(data.includes('id="' + id + '"'), 'Contrôle Données présent : ' + id);
  }
  for (const id of ['fx','clearImport','importInfo','backupReminderExport','expHist','restoreFile']) {
    assert.ok(!history.includes('id="' + id + '"'), 'Contrôle retiré d’Historique : ' + id);
  }
  assert.match(data, /id="includeSourceArchives" checked/);
  assert.match(data, /aperçu détaillé des colonnes et des ambiguïtés avant import reste à développer/);
});

test('les outils techniques conservent le journal et le diagnostic sans dupliquer les sauvegardes', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const advancedStart = html.indexOf('id="advancedTools"');
  const advanced = html.slice(advancedStart);
  assert.doesNotMatch(advanced, /id="logDetails"/);
  assert.match(advanced, /Diagnostic technique/);
  assert.doesNotMatch(advanced, /id="expBackup"|id="restoreFile"|id="sourceArchiveList"/);
});
