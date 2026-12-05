import test from 'node:test';
import assert from 'node:assert/strict';
import { historyToCsv } from '../js/modules/history-csv.js';
import { parseCsvRows } from '../js/modules/dataio.js';

const exportRow = rk => historyToCsv([{ rk, t: 1_800_000_000_000, fixed: false }], {
  formatTime: () => '04/12/2026 10:00:00',
  formatNumber: value => value == null ? '' : String(value),
  calculatePsychrometry: () => ({ haIn: null, dewIn: null, haOut: null })
});

const exportedDateCell = csv => parseCsvRows(csv, ';')[1][23];

test('l’export historique neutralise les préfixes de formule dans la date brute', () => {
  for (const value of ['=1+1', '+1+1', '-1+1', '@SUM(A1:A2)']) {
    assert.equal(exportedDateCell(exportRow(value)), "'" + value);
  }
});

test('l’export historique neutralise une formule précédée d’espaces ou caractères de contrôle', () => {
  for (const value of [' =1+1', '\t=1+1', '\r=1+1', '\n=1+1', '\u0000=1+1']) {
    assert.equal(exportedDateCell(exportRow(value)), "'" + value);
  }
});

test('l’export historique conserve les séparateurs, guillemets et retours à la ligne du champ date', () => {
  const value = 'date; "texte"\r\nseconde ligne';
  assert.equal(exportedDateCell(exportRow(value)), value);
});
