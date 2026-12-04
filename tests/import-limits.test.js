import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  IMPORT_LIMITS,
  assertImportFileSize,
  assertSourceArchiveRestoreLimits
} from '../js/modules/import-limits.js';

const file = (name, size) => ({ name, size });
const archive = (id, format, size, contentBase64 = '') => ({ id, format, size, contentBase64 });

test('les imports CSV/XLS/XLSX et les sauvegardes JSON acceptent la limite exacte', () => {
  for (const [format, limit] of Object.entries({
    csv: IMPORT_LIMITS.csv,
    xls: IMPORT_LIMITS.xls,
    xlsx: IMPORT_LIMITS.xlsx
  })) {
    assert.doesNotThrow(() => assertImportFileSize(file('mesures.' + format, limit - 1)));
    assert.doesNotThrow(() => assertImportFileSize(file('mesures.' + format, limit)));
    assert.throws(() => assertImportFileSize(file('mesures.' + format, limit + 1)), /trop volumineux/);
  }
  assert.doesNotThrow(() => assertImportFileSize(file('sauvegarde.json', IMPORT_LIMITS.json), 'backup'));
  assert.throws(() => assertImportFileSize(file('sauvegarde.json', IMPORT_LIMITS.json + 1), 'backup'), /trop volumineux/);
});

test('refuse les extensions non prévues et les tailles invalides', () => {
  assert.throws(() => assertImportFileSize(file('mesures.txt', 10)), /Format source/);
  assert.throws(() => assertImportFileSize(file('sauvegarde.csv', 10), 'backup'), /Format de sauvegarde/);
  assert.throws(() => assertImportFileSize(file('mesures.csv', Number.NaN)), /Taille de fichier/);
  assert.throws(() => assertImportFileSize(file('mesures.csv', -1)), /Taille de fichier/);
});

test('contrôle le budget cumulé des archives avant décodage base64', () => {
  const full = IMPORT_LIMITS.sourceArchivesTotal / 2;
  const entries = [
    archive('a'.repeat(64), 'xlsx', full),
    archive('b'.repeat(64), 'xlsx', full),
    archive('c'.repeat(64), 'csv', 1, 'AAAA')
  ];
  assert.throws(() => assertSourceArchiveRestoreLimits(entries), /limite cumulée/);
});

test('déduplique les archives identiques et contrôle la longueur base64', () => {
  const item = archive('a'.repeat(64), 'csv', 0, '');
  assert.deepEqual(assertSourceArchiveRestoreLimits([item, { ...item }]), {
    archiveCount: 1,
    totalBytes: 0
  });
  assert.throws(
    () => assertSourceArchiveRestoreLimits([archive('b'.repeat(64), 'csv', 1, '')]),
    /Longueur base64/
  );
});

test('refuse une archive individuelle trop volumineuse et les empreintes incohérentes', () => {
  assert.throws(
    () => assertSourceArchiveRestoreLimits([archive('a'.repeat(64), 'csv', IMPORT_LIMITS.csv + 1)]),
    /trop volumineuse/
  );
  assert.throws(
    () => assertSourceArchiveRestoreLimits([archive('pas-une-empreinte', 'csv', 0)]),
    /SHA-256/
  );
});


test('les gestionnaires contrôlent la taille avant archivage, lecture ou parsing JSON', async () => {
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  const importStart = app.indexOf("$('fx').onchange");
  const sourceCheck = app.indexOf("assertImportFileSize(file,'source')");
  const archiveCall = app.indexOf('archiveAndImportSource(file', importStart);
  const restoreStart = app.indexOf("$('restoreFile').onchange");
  const backupCheck = app.indexOf("assertImportFileSize(file,'backup')", restoreStart);
  const jsonParse = app.indexOf('JSON.parse(await file.text())', restoreStart);
  const restoreCore = app.slice(app.indexOf('async function restoreBackup'), app.indexOf("$('expHist').onclick"));
  const lossGuard = restoreCore.indexOf('prunedHistory.records.length!==result.hist.length');
  const databaseWrite = restoreCore.indexOf('await dbSetMany(');

  assert.ok(importStart >= 0 && sourceCheck > importStart && sourceCheck < archiveCall);
  assert.ok(restoreStart >= 0 && backupCheck > restoreStart && backupCheck < jsonParse);
  assert.ok(lossGuard >= 0 && databaseWrite > lossGuard);
});

test('le nouveau module de limites reste disponible dans le précache hors ligne', async () => {
  const serviceWorker = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(serviceWorker, /'\.\/js\/modules\/import-limits\.js'/);
});
