import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getSourceArchive,
  isValidSourceArchiveRecord,
  listSourceArchives,
  saveSourceArchive,
  sha256Blob,
  verifySourceArchive
} from '../js/modules/source-archive.js';

function createFile(content, name = 'mesures.csv', options = {}) {
  const blob = new Blob([content], { type: options.type ?? 'text/csv' });
  Object.defineProperties(blob, {
    name: { value: name },
    lastModified: { value: options.lastModified ?? 1796198400000 }
  });
  return blob;
}

function createMemoryStore({ failWrite = false } = {}) {
  const values = new Map();
  return {
    values,
    async get(key) {
      return values.get(key);
    },
    async setMany(entries) {
      if (failWrite) throw new Error('quota exceeded');
      const next = new Map(values);
      for (const [key, value] of entries) next.set(key, value);
      values.clear();
      for (const [key, value] of next) values.set(key, value);
    }
  };
}

test('calcule une empreinte SHA-256 connue sur le contenu binaire', async () => {
  const hash = await sha256Blob(new Blob(['abc']));
  assert.equal(hash, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('archive le fichier original et son index dans une seule écriture', async () => {
  const store = createMemoryStore();
  const file = createFile('Date,Mode,Debit\n02/12/2026,1,125');
  const result = await saveSourceArchive(file, store, { importedAt: '2026-12-02T08:00:00.000Z' });
  const record = await getSourceArchive(store, result.id);
  const index = await listSourceArchives(store);

  assert.equal(result.duplicate, false);
  assert.equal(result.metadata.fileName, 'mesures.csv');
  assert.equal(result.metadata.format, 'csv');
  assert.equal(result.metadata.size, file.size);
  assert.equal(record.blob.size, file.size);
  assert.equal(await record.blob.text(), await file.text());
  assert.equal(index.length, 1);
  assert.equal(index[0].id, result.id);
  assert.equal(Object.hasOwn(index[0], 'blob'), false);
  assert.equal(isValidSourceArchiveRecord(record), true);
});

test('dédoublonne deux fichiers identiques et conserve un seul Blob', async () => {
  const store = createMemoryStore();
  const first = createFile('contenu identique', 'premier.csv');
  const second = createFile('contenu identique', 'copie.csv');
  const firstResult = await saveSourceArchive(first, store, { importedAt: '2026-12-01T10:00:00.000Z' });
  const secondResult = await saveSourceArchive(second, store, { importedAt: '2026-12-02T10:00:00.000Z' });
  const index = await listSourceArchives(store);
  const record = await getSourceArchive(store, firstResult.id);

  assert.equal(secondResult.duplicate, true);
  assert.equal(secondResult.id, firstResult.id);
  assert.equal(index.length, 1);
  assert.equal(index[0].importCount, 2);
  assert.equal(index[0].lastImportedAt, '2026-12-02T10:00:00.000Z');
  assert.equal(record.fileName, 'premier.csv');
  assert.equal(await record.blob.text(), 'contenu identique');
});

test('sérialise les imports simultanés du même fichier sans perdre de compteur', async () => {
  const store = createMemoryStore();
  const file = createFile('même contenu', 'simultane.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const results = await Promise.all([
    saveSourceArchive(file, store, { importedAt: '2026-12-02T10:00:00.000Z' }),
    saveSourceArchive(file, store, { importedAt: '2026-12-02T10:01:00.000Z' })
  ]);
  const index = await listSourceArchives(store);

  assert.equal(results.filter(result => result.duplicate).length, 1);
  assert.equal(index.length, 1);
  assert.equal(index[0].importCount, 2);
});

test('vérifie l’intégrité du Blob à partir de son empreinte', async () => {
  const store = createMemoryStore();
  const result = await saveSourceArchive(createFile('original'), store);
  const record = await getSourceArchive(store, result.id);
  const valid = await verifySourceArchive(record);
  const tampered = await verifySourceArchive({
    ...record,
    size: 8,
    blob: new Blob(['modifie!'])
  });

  assert.equal(valid.valid, true);
  assert.equal(valid.reason, null);
  assert.equal(tampered.valid, false);
  assert.equal(tampered.reason, 'hash-mismatch');
});

test('refuse les formats, noms et dates non valides avant toute écriture', async () => {
  const store = createMemoryStore();
  await assert.rejects(saveSourceArchive(createFile('data', 'mesures.txt'), store), /Format source non pris en charge/);
  const unnamed = new Blob(['data']);
  await assert.rejects(saveSourceArchive(unnamed, store), /nom du fichier source/);
  await assert.rejects(saveSourceArchive(createFile('data'), store, { importedAt: 'date invalide' }), /date d’import est invalide/);
  assert.equal(store.values.size, 0);
});

test('propage les erreurs de stockage sans annoncer une archive enregistrée', async () => {
  const store = createMemoryStore({ failWrite: true });
  await assert.rejects(saveSourceArchive(createFile('contenu'), store), /quota exceeded/);
  assert.equal(store.values.size, 0);
});

test('une archive absente renvoie null et un identifiant invalide est refusé', async () => {
  const store = createMemoryStore();
  assert.equal(await getSourceArchive(store, 'a'.repeat(64)), null);
  await assert.rejects(getSourceArchive(store, 'not-a-sha256'), /Identifiant d’archive SHA-256 invalide/);
});

test('ignore un index corrompu sans inventer d’archives', async () => {
  const store = createMemoryStore();
  store.values.set('sourceArchive:index', { schemaVersion: 99, archives: [{ id: 'incorrect' }] });
  assert.deepEqual(await listSourceArchives(store), []);
});
