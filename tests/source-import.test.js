import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  archiveAndImportSource,
  enqueueSourceImportOperation,
  SourceImportError
} from '../js/modules/source-import.js';
import { getSourceArchive } from '../js/modules/source-archive.js';

function createFile(content, name = 'mesures.csv') {
  const blob = new Blob([content], { type: 'text/csv' });
  Object.defineProperties(blob, {
    name: { value: name },
    lastModified: { value: 1796198400000 }
  });
  return blob;
}

function createStore({ failWrite = false, initial = [] } = {}) {
  const values = new Map(initial);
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

test('archive le fichier exact avant de lancer le traitement et retourne son résultat', async () => {
  const file = createFile('Date,Mode,Debit\n02/12/2026 10:00:00,1,125');
  const store = createStore();
  let callbackFile = null;
  const { archive, result } = await archiveAndImportSource(file, store, async source => {
    callbackFile = source;
    const record = await getSourceArchive(store, archiveIdFromStore(store));
    assert.equal(await record.blob.text(), await file.text());
    return { importedRows: 1 };
  }, { importedAt: '2026-12-02T10:00:00.000Z' });

  assert.strictEqual(callbackFile, file);
  assert.equal(result.importedRows, 1);
  assert.equal(archive.duplicate, false);
  assert.equal(archive.metadata.fileName, 'mesures.csv');
  assert.equal(archive.metadata.size, file.size);
});

function archiveIdFromStore(store) {
  return [...store.values.keys()].find(key => key.startsWith('sourceArchive:') && key !== 'sourceArchive:index')
    ?.slice('sourceArchive:'.length);
}

test('un échec d’archivage bloque le parseur et préserve intégralement l’historique', async () => {
  const history = [{ t: 1796198400000, rk: '02/12/2026 10:00:00', sh: 48 }];
  const store = createStore({ failWrite: true, initial: [['hist', history]] });
  let callbackCalled = false;

  await assert.rejects(
    archiveAndImportSource(createFile('CSV'), store, async () => {
      callbackCalled = true;
      return 'ne doit jamais être appelé';
    }),
    /quota exceeded/
  );

  assert.equal(callbackCalled, false);
  assert.strictEqual(store.values.get('hist'), history);
  assert.deepEqual([...store.values.keys()], ['hist']);
});

test('si le traitement échoue après archivage, l’original reste conservé et identifié', async () => {
  const file = createFile('fichier mal formé');
  const store = createStore();

  let caughtError = null;
  try {
    await archiveAndImportSource(file, store, async () => {
      throw new Error('En-tête VMI+ introuvable');
    });
  } catch (error) {
    caughtError = error;
  }

  assert.ok(caughtError instanceof SourceImportError);
  assert.equal(caughtError.message, 'En-tête VMI+ introuvable');
  assert.equal(caughtError.archive.fileName, 'mesures.csv');
  const record = await getSourceArchive(store, caughtError.archive.id);
  assert.equal(await record.blob.text(), 'fichier mal formé');
});

test('le gestionnaire d’import réel archive avant le parseur et l’ingestion', async () => {
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.match(app, /import \{ archiveAndImportSource, enqueueSourceImportOperation, SourceImportError \} from '\.\/modules\/source-import\.js';/);
  assert.match(app, /archiveAndImportSource\(file,\s*dbStore,\s*async \(sourceFile,sourceArchive\)\s*=>\s*\{/);
  const handlerStart = app.indexOf('archiveAndImportSource(file');
  const handlerEnd = app.indexOf('const details=', handlerStart);
  const handler = app.slice(handlerStart, handlerEnd);
  assert.ok(handler.includes('await sourceFile.text()') || handler.includes('await sourceFile.arrayBuffer()'));
  assert.ok(handler.includes('partitionConflictingImportRecords(records,parsed.conflictingTimestamps)'));
  assert.ok(handler.includes("const dateOrder=isCsvFile(sourceFile.name)?'day-first':'month-first'"));
  assert.ok(handler.includes('const parsedInstallDate=parseVmiInstallDate(rows,spreadsheet,{dateOrder})'));
  assert.ok(handler.includes("await ingest(records,'Import',Date.now(),{installDate,excludedRecords:conflictPartition.conflictingRecords})"));
  assert.ok(handler.includes('getColumnMapping(rows[headerIndex],rows[headerIndex-1])'));
  assert.ok(handler.includes('sourceArchiveId:sourceArchive.id'));
  assert.ok(handler.includes('sourceFileName:sourceArchive.fileName'));
  assert.ok(handler.includes('conflictingRecordCount:conflictPartition.conflictingRecords.length'));
  assert.ok(handler.indexOf('await ingest(') > handler.indexOf('parseVmiImportRows('));
});

test('le nouveau module est ajouté au précache hors ligne', async () => {
  const serviceWorker = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(serviceWorker, /'\.\/js\/modules\/source-import\.js'/);
});


test('transmet les métadonnées de l’archive au traitement pour tracer chaque import', async () => {
  const file = createFile('Date,Mode,Debit\\n02/12/2026 10:00:00,1,125');
  const store = createStore();
  let callbackArchive = null;
  const result = await archiveAndImportSource(file, store, async (_source, archive) => {
    callbackArchive = archive;
    return { archiveId: archive.id, fileName: archive.fileName };
  }, { importedAt: '2026-12-02T10:00:00.000Z' });
  assert.equal(result.result.archiveId, result.archive.id);
  assert.equal(callbackArchive.fileName, 'mesures.csv');
});


test('l’ingestion retire les conflits admissibles avant commitHistorySync', async () => {
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.match(app, /partitionEligibleImportRecords/);
  const start = app.indexOf('async function ingest(');
  const end = app.indexOf('/* Téléchargement de l’historique', start);
  const ingest = app.slice(start, end);
  assert.match(ingest, /let selectedKept=taggedKept/);
  assert.match(ingest, /partitionEligibleImportRecords\(operationalKept,excludedRecords\)/);
  assert.match(ingest, /const bluetoothHistoryDownload=options\.allowPre2020RawDates===true/);
  assert.match(ingest, /const incomingRecords=bluetoothHistoryDownload\?recs:markFactoryTestRecords/);
  assert.match(ingest, /const taggedKept=markFactoryTestRecords\(kept,installDate\)/);
  assert.match(ingest, /const factoryTestRecords=\[\.\.\.factoryTestRecordsBeforeClock,\.\.\.selectedKept\.filter/);
  assert.match(ingest, /importedRecords:\[\.\.\.importable,\.\.\.factoryTestRecords\]/);
  assert.match(app, /hist=markFactoryTestRecords\(hist,meta\.vmiInstallDate\)/);
});


test('l’import suspend l’intégration après détection d’un conflit de dates entre archives', async () => {
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  const start = app.indexOf('archiveAndImportSource(file');
  const end = app.indexOf('void updateBackupSourceEstimate();', start);
  const handler = app.slice(start, end);
  const detection = handler.indexOf('detectCrossArchiveDateConflicts(records,hist)');
  const confirmation = handler.indexOf('window.confirm(warning)');
  const ingestion = handler.indexOf("await ingest(records,'Import'");
  assert.ok(detection >= 0);
  assert.ok(confirmation > detection);
  assert.ok(ingestion > confirmation);
  assert.match(handler, /cancelledDueToDateConflict:true/);
  assert.match(handler, /Aucune date ne sera corrigée/);
  assert.match(handler, /le fichier original reste archivé/);
});


test('sérialise un import complet et une restauration concurrente sans perdre historique ni archive', async () => {
  const store = createStore();
  let signalImportStarted;
  let releaseImport;
  const importStarted = new Promise(resolve => { signalImportStarted = resolve; });
  const importGate = new Promise(resolve => { releaseImport = resolve; });

  const importing = archiveAndImportSource(createFile('Date;Mode;Debit\\n04/12/2026;1;125'), store, async () => {
    signalImportStarted();
    await importGate;
    await store.setMany([['hist', [{ t: 1, source: 'import' }]]]);
    return { importedRows: 1 };
  });

  await importStarted;
  let restoreStarted = false;
  const restoring = enqueueSourceImportOperation(store, async () => {
    restoreStarted = true;
    const index = await store.get('sourceArchive:index');
    const history = await store.get('hist') || [];
    await store.setMany([
      ['hist', [...history, { t: 2, source: 'restore' }]],
      ['restoredArchiveIds', index.archives.map(entry => entry.id)]
    ]);
  });

  assert.equal(restoreStarted, false, 'la restauration doit attendre la fin de l’import');
  releaseImport();
  await Promise.all([importing, restoring]);

  assert.deepEqual(store.values.get('hist').map(record => record.source), ['import', 'restore']);
  const archiveId = archiveIdFromStore(store);
  assert.ok(store.values.get('restoredArchiveIds').includes(archiveId));
});


test('la restauration JSON partage le verrou avec les imports de fichiers sources', async () => {
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  const start = app.indexOf('async function restoreBackup(obj)');
  const end = app.indexOf("$('expHist').onclick", start);
  const restore = app.slice(start, end);
  assert.ok(restore.includes('return enqueueSourceImportOperation(dbStore, async () => {'));
});
