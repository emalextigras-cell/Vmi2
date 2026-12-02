import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('la bibliothèque des sources archivées expose vérification et téléchargement sûrs', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  const css = await readFile(new URL('../css/style.css', import.meta.url), 'utf8');

  for (const id of ['sourceArchiveTitle', 'refreshSourceArchives', 'sourceArchiveSummary', 'sourceArchiveList']) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
  assert.match(html, /Fichiers sources archivés/);
  assert.match(html, /id="includeSourceArchives"[^>]*checked/);
  assert.match(html, /Sauvegarde avec fichiers sources originaux activée par défaut/);
  assert.match(app, /Télécharger l’original/);
  assert.match(app, /import \{[^}]*verifySourceArchive[^}]*\} from '\.\/modules\/source-archive\.js';/);
  assert.match(app, /async function refreshSourceArchiveLibrary\(\)/);
  assert.match(app, /async function inspectSourceArchive\(id,statusNode\)/);
  assert.match(app, /const result=await verifySourceArchive\(record\)/);
  assert.match(app, /const url=URL\.createObjectURL\(record\.blob\)/);
  assert.match(app, /await refreshSourceArchiveLibrary\(\);[\s\S]*input\.value='';/);
  assert.match(app, /await refreshSourceArchiveLibrary\(\);[\s\S]*render\(\);/);
  assert.doesNotMatch(app.slice(app.indexOf('async function refreshSourceArchiveLibrary'), app.indexOf('async function exportBackup')), /innerHTML/);
  assert.match(css, /\.source-archive-list\{display:grid/);
  assert.match(css, /\.source-archive-hash[\s\S]*overflow-wrap:anywhere/);
});

test('la nouvelle interface des archives est couverte par le cache hors ligne', async () => {
  const sw = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  const shell = sw.slice(sw.indexOf('const APP_SHELL = ['), sw.indexOf('\n];'));
  assert.ok(shell.includes("'./index.html'"));
  assert.ok(shell.includes("'./css/style.css'"));
  assert.ok(shell.includes("'./js/app.js'"));
  assert.match(sw, /const CACHE_NAME = 'vmi-test-v\\d+-cache-\\d+';/);
});
