import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readLegacyLocalStorageHistory } from '../js/modules/legacy-migration.js';

test('une erreur de lecture du stockage local laisse la migration en attente', async () => {
  const source = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  const fallback = source.slice(source.indexOf('const fallback=readLegacyLocalStorageHistory()'), source.indexOf('// Fusion par horodatage'));
  assert.match(fallback, /fallback\.status==='read'[\s\S]*?else\{[\s\S]*?migrationCompleted=false/);
});

test('la lecture de secours distingue une erreur d’accès d’un historique vide', () => {
  const result = readLegacyLocalStorageHistory({
    getItem() { throw new Error('localStorage indisponible'); }
  });
  assert.equal(result.status, 'unavailable');
  if (result.status === 'unavailable') assert.match(String(result.error), /indisponible/);
});

test('une clé absente ou un tableau vide confirme une lecture réussie', () => {
  assert.deepEqual(readLegacyLocalStorageHistory({ getItem: () => null }), { status: 'read', rows: [] });
  assert.deepEqual(readLegacyLocalStorageHistory({ getItem: () => '[]' }), { status: 'read', rows: [] });
});

test('une ancienne base non vérifiable ne valide pas la migration', async () => {
  const source = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.match(source, /if\(typeof indexedDB==='undefined'\|\|typeof indexedDB\.databases!=='function'\)return \{status:'unavailable'\}/);
  assert.match(source, /if\(old\.status==='unavailable'\)\{[\s\S]*?\}else\{/);
  assert.match(source, /if\(migrationPending&&migrationCompleted\)[\s\S]*?\['migrated',true\]/);
});

test('une migration interrompue est retentée même si un historique existe déjà', async () => {
  const source = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.match(source, /const migrationPending=migrated!==true/);
  assert.doesNotMatch(source, /const migrationPending=!migrated&&!hist\.length&&!live\.length/);
});

test('la reprise fusionne les relevés et ne remplace pas l’historique local', async () => {
  const source = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.match(source, /hist=mergeImportedHistory\(hist,oldHist\)/);
  assert.doesNotMatch(source, /live=mergeImportedHistory/);
  assert.match(source, /oldHist=old\.hist\.map\(fromOldRow\)\.filter\(Boolean\)/);
});
