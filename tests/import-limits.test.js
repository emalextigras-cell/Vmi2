import test from 'node:test';
import assert from 'node:assert/strict';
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
