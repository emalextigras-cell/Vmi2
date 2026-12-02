import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findVmiHeaderRowIndex,
  getColumnMapping,
  parseCsvRows,
  parseVmiImportRows
} from '../js/modules/dataio.js';
import { fixClock } from '../js/modules/clock-correction.js';
import { MIN_VALID } from '../js/modules/date-utils.js';

test('le parcours CSV VMI+ conserve les dates récentes et écarte les dates brutes de 2018 sans les reconstruire', () => {
  const csv = [
    'Export VMI+',
    'Informations appareil',
    'Historique des mesures',
    'Date,Mode,Debit,Duree fonc J',
    '18/05/2018 11:00:00,2,121,195',
    '18/11/2026 11:00:00,2,121,194'
  ].join('\n');

  const rows = parseCsvRows(csv);
  const headerIndex = findVmiHeaderRowIndex(rows);
  assert.equal(headerIndex, 3);

  const mapping = getColumnMapping(rows[headerIndex]);
  const imported = parseVmiImportRows(rows.slice(headerIndex + 1), null, mapping);
  assert.equal(imported.rowCount, 2);
  assert.equal(imported.records.length, 2);
  assert.deepEqual(imported.records.map(record => record.d), [195, 194]);

  // Le parcours d'import appelle ingest sans option Bluetooth :
  // allowPre2020RawDates reste donc à false, sa valeur par défaut.
  const syncFinishedAt = Date.UTC(2026, 11, 2, 23, 59, 59);
  const result = fixClock(imported.records, [], MIN_VALID, syncFinishedAt);

  assert.equal(result.fixed, 0);
  assert.equal(result.kept.length, 1);
  assert.equal(new Date(result.kept[0].t).getFullYear(), 2026);

  const raw2018 = imported.records.find(record => new Date(record.t).getFullYear() === 2018);
  assert.ok(raw2018);
  assert.equal(raw2018.fixed, undefined);
  assert.equal(new Date(raw2018.t).getFullYear(), 2018);
});
