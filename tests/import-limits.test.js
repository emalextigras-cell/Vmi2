import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  IMPORT_LIMITS,
  assertImportFileSize,
  assertSourceArchiveRestoreLimits,
  assertXlsxArchiveBudget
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
  const xlsxBudget = app.indexOf('assertXlsxArchiveBudget(xlsxBuffer)');
  const loadXlsx = app.indexOf('await loadXLSX()', xlsxBudget);
  const xlsxParse = app.indexOf('XLSX.read(xlsxBuffer', xlsxBudget);
  const restoreStart = app.indexOf("$('restoreFile').onchange");
  const backupCheck = app.indexOf("assertImportFileSize(file,'backup')", restoreStart);
  const jsonParse = app.indexOf('JSON.parse(await file.text())', restoreStart);
  const restoreCore = app.slice(app.indexOf('async function restoreBackup'), app.indexOf("$('expHist').onclick"));
  const lossGuard = restoreCore.indexOf('prunedHistory.records.length!==result.hist.length');
  const databaseWrite = restoreCore.indexOf('await dbSetMany(');

  assert.ok(importStart >= 0 && sourceCheck > importStart && sourceCheck < archiveCall);
  assert.ok(restoreStart >= 0 && backupCheck > restoreStart && backupCheck < jsonParse);
  assert.ok(xlsxBudget >= 0 && loadXlsx > xlsxBudget && xlsxParse > loadXlsx);
  assert.ok(lossGuard >= 0 && databaseWrite > lossGuard);
});

test('le nouveau module de limites reste disponible dans le précache hors ligne', async () => {
  const serviceWorker = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(serviceWorker, /'\.\/js\/modules\/import-limits\.js'/);
});


function makeZipDirectory(entries) {
  const nameLength = 1;
  const entryLength = 46 + nameLength;
  const directorySize = entries.length * entryLength;
  const bytes = new Uint8Array(directorySize + 22);
  const view = new DataView(bytes.buffer);
  entries.forEach((entry, index) => {
    const offset = index * entryLength;
    view.setUint32(offset, 0x02014b50, true);
    view.setUint16(offset + 8, entry.flags ?? 0, true);
    view.setUint16(offset + 10, entry.method ?? 8, true);
    view.setUint32(offset + 20, entry.compressedSize ?? 10, true);
    view.setUint32(offset + 24, entry.uncompressedSize ?? 20, true);
    view.setUint16(offset + 28, nameLength, true);
    bytes[offset + 46] = 0x61;
  });
  const eocd = directorySize;
  view.setUint32(eocd, 0x06054b50, true);
  view.setUint16(eocd + 8, entries.length, true);
  view.setUint16(eocd + 10, entries.length, true);
  view.setUint32(eocd + 12, directorySize, true);
  view.setUint32(eocd + 16, 0, true);
  return bytes.buffer;
}

test('le contrôle ZIP accepte un répertoire XLSX simple et calcule la taille décompressée', () => {
  assert.deepEqual(assertXlsxArchiveBudget(makeZipDirectory([{ compressedSize: 10, uncompressedSize: 2048 }])), {
    entryCount: 1,
    totalUncompressedBytes: 2048
  });
});

test('le contrôle ZIP refuse les XLSX malformés, ZIP64 et chiffrés', () => {
  assert.throws(() => assertXlsxArchiveBudget(new ArrayBuffer(22)), /répertoire central absent/);
  assert.throws(
    () => assertXlsxArchiveBudget(makeZipDirectory([{ compressedSize: 0xffffffff, uncompressedSize: 20 }])),
    /ZIP64/
  );
  assert.throws(
    () => assertXlsxArchiveBudget(makeZipDirectory([{ flags: 1 }])),
    /chiffrée/
  );
});

test('le contrôle ZIP borne la taille décompressée et le nombre d’entrées', () => {
  assert.throws(
    () => assertXlsxArchiveBudget(makeZipDirectory([{ compressedSize: 1, uncompressedSize: IMPORT_LIMITS.xlsxExpanded + 1 }])),
    /après décompression/
  );
  assert.throws(
    () => assertXlsxArchiveBudget(makeZipDirectory(Array.from({ length: IMPORT_LIMITS.xlsxEntries + 1 }, () => ({})))),
    /trop d’entrées/
  );
});
