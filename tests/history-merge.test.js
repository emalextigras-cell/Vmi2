import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeImportedHistory } from '../js/modules/history.js';

test('mergeImportedHistory trie les relevés par date', () => {
  const result = mergeImportedHistory([{ t: 30 }, { t: 10 }], [{ t: 20 }]);
  assert.deepEqual(result.map(row => row.t), [10, 20, 30]);
});

test('mergeImportedHistory conserve les relevés futurs archivés et rejette les entrants futurs', () => {
  const now = 1000;
  const result = mergeImportedHistory([{ t: 900 }, { t: 1100 }], [{ t: 950 }, { t: 1200 }], now);
  assert.deepEqual(result.map(row => row.t), [900, 950, 1100]);
});

test('mergeImportedHistory complète un relevé existant sans perdre ses champs', () => {
  const existing = { t: 100, sh: 48, st: 19.2, te: null };
  const imported = { t: 100, sh: 52, st: null, te: 16.4 };
  const result = mergeImportedHistory([existing], [imported]);
  assert.deepEqual(result[0], { t: 100, sh: 52, st: 19.2, te: 16.4 });
});

test('mergeImportedHistory conserve les valeurs existantes si l’import ne les fournit pas', () => {
  const result = mergeImportedHistory([{ t: 100, sh: 48, st: 19.2 }], [{ t: 100, sh: null, st: undefined }]);
  assert.deepEqual(result[0], { t: 100, sh: 48, st: 19.2 });
});

test('mergeImportedHistory ne modifie pas les tableaux sources', () => {
  const current = [{ t: 20 }], imported = [{ t: 10 }];
  mergeImportedHistory(current, imported);
  assert.deepEqual(current.map(row => row.t), [20]);
  assert.deepEqual(imported.map(row => row.t), [10]);
});

test('mergeImportedHistory accepte des entrées absentes ou invalides', () => {
  assert.deepEqual(mergeImportedHistory(null, [{ t: 1 }]), [{ t: 1 }]);
  assert.deepEqual(mergeImportedHistory([{ t: 2 }], null), [{ t: 2 }]);
});


test('un relevé partiel ne dégrade jamais un relevé déjà complet', () => {
  const complete = { t: 100, sh: 48, syncPartial: false };
  const partial = { t: 100, sh: 50, syncPartial: true };
  assert.equal(mergeImportedHistory([complete], [partial])[0].syncPartial, false);
  assert.equal(mergeImportedHistory([{ t: 100, sh: 48 }], [partial])[0].syncPartial, false);
});

test('un relevé partiel reste partiel tant qu’aucune source complète ne le confirme', () => {
  const partial = { t: 100, sh: 48, syncPartial: true };
  assert.equal(mergeImportedHistory([], [partial])[0].syncPartial, true);
  assert.equal(mergeImportedHistory([partial], [{ t: 100, sh: 50, syncPartial: true }])[0].syncPartial, true);
  assert.equal(mergeImportedHistory([partial], [{ t: 100, sh: 50 }])[0].syncPartial, false);
});


test('isRawDateEligible rejette une date brute impossible même si son année est récente', async () => {
  const { isRawDateEligible } = await import('../js/modules/history.js');
  assert.equal(isRawDateEligible({
    t: Date.UTC(2026, 1, 28, 12),
    rk: '31/02/2026 12:00:00'
  }), false);
});


test('mergeImportedHistory fusionne les champs de tous les doublons locaux avant l’import', () => {
  const current = [
    { t: 100, sh: 48 },
    { t: 100, st: 19.2 }
  ];

  const result = mergeImportedHistory(current, []);

  assert.deepEqual(result, [{ t: 100, sh: 48, st: 19.2 }]);
  assert.deepEqual(current, [
    { t: 100, sh: 48 },
    { t: 100, st: 19.2 }
  ]);
});

test('mergeImportedHistory conserve les lignes locales brutes exclues des analyses', () => {
  const raw = { t: Date.UTC(2026, 10, 15), rk: '09/04/2018 12:00:00', rpm: 900 };
  const corrected = { t: Date.UTC(2026, 10, 15, 1), rk: raw.rk, fixed: true, rpm: 700 };
  assert.deepEqual(mergeImportedHistory([raw], [corrected]), [raw, corrected]);
});
