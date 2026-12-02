import test from 'node:test';
import assert from 'node:assert/strict';
import { deduplicateByRelevantValues, sortValidTimestampRows } from '../js/modules/history.js';

test('déduplique les horodatages identiques selon les champs pertinents', () => {
  const first = { t: 100, debit: 125, metadata: 'source A' };
  const duplicate = { t: 100, debit: 125, metadata: 'source B' };
  const conflicting = { t: 200, debit: 125 };
  const conflictingAgain = { t: 200, debit: 150 };
  const input = [first, duplicate, conflicting, conflictingAgain];
  const before = input.map(row => ({ ...row }));

  const result = deduplicateByRelevantValues(input, row => [row.t, row.debit]);

  assert.deepEqual(result.rows, [first]);
  assert.equal(result.duplicateTimestampCount, 2);
  assert.equal(result.conflictingTimestampCount, 1);
  assert.deepEqual(input, before);
});

test('conserve les groupes sans doublons et accepte un historique vide', () => {
  const rows = [{ t: 100, value: 1 }, { t: 200, value: 2 }];

  assert.deepEqual(deduplicateByRelevantValues(rows, row => [row.t, row.value]), {
    rows,
    duplicateTimestampCount: 0,
    conflictingTimestampCount: 0
  });
  assert.deepEqual(deduplicateByRelevantValues([], row => [row.t]), {
    rows: [],
    duplicateTimestampCount: 0,
    conflictingTimestampCount: 0
  });
});


test('filtre les dates JavaScript invalides et trie sans modifier les relevés sources', () => {
  const rows = [
    { t: 200, value: 'later' },
    { t: Number.MAX_VALUE, value: 'outside-date-range' },
    { t: 100, value: 'earlier' },
    { t: NaN, value: 'not-finite' },
    { t: 0, value: 'epoch' }
  ];
  const before = rows.map(row => ({ ...row }));
  const result = sortValidTimestampRows(rows);

  assert.deepEqual(result.map(row => row.t), [0, 100, 200]);
  assert.notEqual(result, rows);
  assert.deepEqual(rows, before);
});

test('retourne un tableau vide pour une source qui n’est pas un tableau', () => {
  assert.deepEqual(sortValidTimestampRows(null), []);
});
