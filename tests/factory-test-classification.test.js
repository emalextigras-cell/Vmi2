import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVmiInstallDate } from '../js/modules/dataio.js';
import { filterRawDateHistory, isFactoryTestRecord, isRawDateEligible, markFactoryTestRecords, mergeImportedHistory } from '../js/modules/history.js';
import { selectDataRange } from '../js/modules/history-selection.js';
import { fixClock } from '../js/modules/clock-correction.js';

const installDate = '2026-05-19';
const localTime = (year, month, day, hour = 0, minute = 0, second = 0) =>
  new Date(year, month, day, hour, minute, second).getTime();
const MIN_VALID = new Date(2025, 0, 1).getTime();

test('parseVmiInstallDate lit la métadonnée Install au format français ou ISO', () => {
  assert.equal(parseVmiInstallDate([['VMI n', '1.2', 'Install', '19/05/2026']]), installDate);
  assert.equal(parseVmiInstallDate([['Install', '2026-05-19']]), installDate);
  assert.equal(parseVmiInstallDate([['Install', '31/02/2026']]), null);
  assert.equal(parseVmiInstallDate([['VMI n', '1.2']]), null);
});

test('parseVmiInstallDate accepte une date Excel lorsque le parseur est disponible', () => {
  const spreadsheet = { SSF: { parse_date_code: () => ({ y: 2026, m: 5, d: 19, H: 0, M: 0, S: 0 }) } };
  assert.equal(parseVmiInstallDate([['Install', 46161]], spreadsheet), installDate);
});

test('marque les dates brutes strictement antérieures à l’installation sans modifier les sources', () => {
  const source = [
    { t: localTime(2026, 4, 18, 23), rk: '18/05/2026 23:00:00', fixed: true, d: 200 },
    { t: localTime(2026, 4, 19, 0), rk: '19/05/2026 00:00:00', d: 201 },
    { t: localTime(2018, 4, 10), rk: '10/05/2018 12:00:00', d: 10 },
    { t: localTime(2026, 10, 24, 8), rk: '16/05/2018 21:21:56', fixed: true, d: 193 },
    { t: localTime(2026, 4, 18, 8), rk: '16/05/2018 21:21:56', fixed: true, d: 193 }
  ];
  const marked = markFactoryTestRecords(source, installDate);
  assert.equal(marked[0].factoryTest, true);
  assert.equal(marked[1].factoryTest, undefined);
  assert.equal(marked[2].factoryTest, true);
  assert.equal(marked[3].factoryTest, undefined, 'la date reconstruite après installation fait foi');
  assert.equal(marked[4].factoryTest, true, 'un relevé reconstruit avant installation reste un essai d’usine');
  assert.equal(source[0].factoryTest, undefined);
  assert.equal(isFactoryTestRecord({ rk: '18/05/2026 23:00:00' }, installDate), true);
  assert.equal(isFactoryTestRecord({ rk: '19/05/2026 00:00:00' }, installDate), false);
  assert.equal(isFactoryTestRecord({ rk: '16/05/2018 21:21:56', fixed: true, t: localTime(2026, 10, 24) }, installDate), false);
});

test('exclut les essais d’usine des sélections et repères tout en les conservant dans l’historique', () => {
  const factory = { t: localTime(2026, 4, 18, 12), rk: '18/05/2026 12:00:00', factoryTest: true, sh: 70, d: 200 };
  const operational = { t: localTime(2026, 4, 20, 12), rk: '20/05/2026 12:00:00', sh: 55, d: 202 };
  assert.equal(isRawDateEligible(factory, MIN_VALID), false);
  assert.deepEqual(filterRawDateHistory([factory, operational], MIN_VALID), [operational]);
  assert.deepEqual(selectDataRange([factory, operational], { daysSetting: 0 }), [operational]);
  const merged = mergeImportedHistory([], [factory, operational], Date.now());
  assert.ok(merged.some(record => record.factoryTest === true));
  assert.ok(merged.some(record => record.rk === operational.rk));
});

test('fixClock ignore un essai d’usine comme relevé entrant et comme repère', () => {
  const factory = { t: localTime(2026, 4, 18, 12), rk: '18/05/2026 12:00:00', factoryTest: true, d: 200 };
  const result = fixClock([factory], [], MIN_VALID, Date.now());
  assert.deepEqual(result.kept, []);
  assert.equal(result.fixed, 0);
  assert.equal(result.referenceCount, 0);
});

test('un historique Bluetooth à horloge 2018 est corrigé avant le classement usine', () => {
  const referenceDate = new Date(2026, 10, 18, 11, 0, 0).getTime();
  const syncFinishedAt = new Date(2026, 10, 19, 11, 12, 48).getTime();
  const history = [{ t:referenceDate, d:194, rk:'18/11/2026 11:00:00' }];
  const rawRows = [
    { t:new Date(2018, 4, 18, 13, 47, 41).getTime(), rk:'18/05/2018 13:47:41', d:195 },
    { t:new Date(2018, 4, 18, 12, 48, 29).getTime(), rk:'18/05/2018 12:48:29', d:195 },
    { t:new Date(2018, 4, 18, 11, 48, 29).getTime(), rk:'18/05/2018 11:48:29', d:195 },
    { t:new Date(2018, 4, 18, 10, 48, 29).getTime(), rk:'18/05/2018 10:48:29', d:195 },
    { t:new Date(2018, 4, 18, 9, 48, 28).getTime(), rk:'18/05/2018 09:48:28', d:195 }
  ];
  const corrected = fixClock(rawRows, history, MIN_VALID, syncFinishedAt, { allowPre2020RawDates:true });
  assert.equal(corrected.fixed, 2);
  assert.ok(corrected.kept.every(record => record.fixed === true));
  const classified = markFactoryTestRecords(corrected.kept, installDate);
  assert.ok(classified.every(record => record.factoryTest !== true));
  assert.ok(classified.every(record => new Date(record.t).getFullYear() === 2026));
});
test('sans date d’installation, le classement d’usine n’est pas appliqué', () => {
  const record = { t: localTime(2026, 4, 18, 12), rk: '18/05/2026 12:00:00' };
  assert.strictEqual(markFactoryTestRecords([record], null)[0], record);
  assert.equal(isRawDateEligible(record, MIN_VALID), true);
});
