import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsvRows, getColumnMapping, recFrom, parseVmiImportRows, parseVmiInstallDate, isCsvFile, partitionConflictingImportRecords, partitionEligibleImportRecords } from '../js/modules/dataio.js';
import { historyToCsv } from '../js/modules/history-csv.js';

test('parse les champs CSV entre guillemets contenant une virgule décimale',()=>{
 const rows=parseCsvRows('Date,Temp,Hum\r\n10/11/2026 16:45:35,"09,3",73\r\n');
 assert.equal(rows[1][1],'09,3');
 assert.equal(rows[1][2],'73');
});

test('importe un CSV VMI+ natif avec ses 124 colonnes et sans SheetJS',()=>{
 const headers=Array(124).fill('');
 headers[0]='Date';headers[2]='Vol(m3)';headers[22]='Vitesse';headers[23]='Debit';headers[24]='Cons Dp';
 headers[25]='Tachy (rpm)';headers[26]='PWM (1/1000)';headers[117]='Temp';headers[118]='Hum rel';
 const values=Array(124).fill('');
 values[0]='10/11/2026 16:45:35';values[2]='337';values[22]='3';values[23]='121';values[24]='112';
 values[25]='1376';values[26]='348';values[117]='"19,7"';values[118]='"62,0"';
 const source=['ligne info 1','ligne info 2','ligne info 3',headers.join(','),values.join(',')].join('\n');
 const rows=parseCsvRows(source);
 const mapping=getColumnMapping(rows[3]);
 const record=recFrom(rows[4],null,mapping);
 assert.ok(record);
 assert.equal(record.volumeRaw,337);
 assert.equal(record.vmiSpeedRaw,3);
 assert.equal(record.debit,121);
 assert.equal(record.rpm,1376);
 assert.equal(record.vmiPwmRaw,348);
 assert.equal(record.st,19.7);
 assert.equal(record.sh,62);
 assert.equal(record.vit,null);
});




test('rejette les cellules numériques mal formées sans en accepter le préfixe', () => {
 const headers=Array(124).fill('');
 headers[0]='Date';headers[22]='Vitesse';headers[23]='Debit';headers[25]='Tachy (rpm)';
 const values=Array(124).fill('');
 values[0]='10/11/2026 16:45:35';values[22]='2';values[23]='121m3/h';values[25]='1376 rpm';
 const mapping=getColumnMapping(headers);
 const record=recFrom(values,null,mapping);
 assert.ok(record);
 assert.equal(record.vmiSpeedRaw,2);
 assert.equal(record.debit,null);
 assert.equal(record.rpm,null);
});

test('parse les cellules numériques VMI+ avec virgule décimale et notation scientifique', () => {
 const headers=Array(124).fill('');
 headers[0]='Date';headers[19]='Pression Moteur';headers[23]='Debit';
 const values=Array(124).fill('');
 values[0]='10/11/2026 16:45:35';values[19]='09,3';values[23]='1.21e2';
 const record=recFrom(values,null,getColumnMapping(headers));
 assert.equal(record.motorPressureRaw,9.3);
 assert.equal(record.debit,121);
});

test('compte les lignes vides, dates invalides et lignes sans mesure sans perdre les relevés valides',()=>{
 const mapping=getColumnMapping(['Date','Mode','Debit']);
 const rows=[
  ['10/11/2026 16:45:35','1','121'],
  ['', '', ''],
  ['date illisible','1','121'],
  ['11/11/2026 16:45:35','','']
 ];
 const before=structuredClone(rows);
 const result=parseVmiImportRows(rows,null,mapping);
 assert.deepEqual(result,{
  records:[recFrom(rows[0],null,mapping)],rowCount:4,blankRows:1,invalidDateRows:1,
  nonexistentLocalTimeRows:0,nonexistentLocalTimeSourceRows:[],ambiguousLocalTimeRows:0,unresolvedAmbiguousDateRows:0,unresolvedAmbiguousSourceRows:[],dstAdjustedRows:0,
  noMeasurementRows:1,duplicateTimestampCount:0,conflictingTimestampCount:0,conflictingTimestamps:[]
 });
 assert.deepEqual(rows,before);
});

test('reconnaît les fichiers CSV, quelle que soit la casse',()=>{
 assert.equal(isCsvFile('export.csv'),true);
 assert.equal(isCsvFile('EXPORT.CSV'),true);
 assert.equal(isCsvFile('export.xlsx'),false);
 assert.equal(isCsvFile('export.csv.tmp'),false);
});

test('exporte la date brute et le marqueur de reconstruction après les colonnes historiques',()=>{
 const records=[
  {t:Date.UTC(2026,10,15),rk:'09/04/2018 12:00:00',fixed:true,st:20,sh:50},
  {t:Date.UTC(2026,10,16),rk:'16/11/2026 12:00:00',st:21}
 ];
 const before=structuredClone(records);
 const csv=historyToCsv(records,{
  formatTime:timestamp=>String(timestamp),
  formatNumber:value=>value==null?'':String(value),
  calculatePsychrometry:()=>({haIn:1,dewIn:2,haOut:3})
 });
 const [header,...rows]=csv.split('\r\n');
 const columns=header.split(';');
 assert.deepEqual(columns.slice(-2),['date_brute_vmi_plus','date_reconstruite']);
 assert.equal(columns.length,25);
 assert.ok(rows.every(row=>row.split(';').length===columns.length));
 assert.deepEqual(rows.map(row=>row.split(';').slice(-2)),[
  ['09/04/2018 12:00:00','oui'],
  ['16/11/2026 12:00:00','non']
 ]);
 assert.equal(columns[0],'date_heure');
 assert.equal(rows[0].split(';')[0],String(Date.UTC(2026,10,15)));
 assert.deepEqual(records,before);
});


test('détecte le séparateur sur l’en-tête VMI+ plutôt que sur la première ligne descriptive',()=>{
 const source=[
  'export;vmi;metadata;version',
  'information secondaire',
  'créé par VMI+',
  'Date,Température,Humidité,Débit,Mode',
  '10/11/2026 16:45:35,19.7,62,121,1'
 ].join('\n');
 const rows=parseCsvRows(source);
 assert.equal(rows[3].length,5);
 assert.equal(rows[4][0],'10/11/2026 16:45:35');
 assert.equal(rows[4][3],'121');
});

test('détecte également un CSV séparé par points-virgules malgré des virgules dans les métadonnées',()=>{
 const source=[
  'export, VMI+, version 13',
  'information secondaire',
  'Date;Température;Humidité;Débit',
  '10/11/2026 16:45:35;19,7;62;121'
 ].join('\n');
 const rows=parseCsvRows(source);
 assert.equal(rows[2].length,4);
 assert.equal(rows[3][1],'19,7');
 assert.equal(rows[3][3],'121');
});


test('parseCsvRows rejette un champ entre guillemets qui n’est jamais refermé', () => {
  const source = [
    'Date,Mode,Debit',
    '10/11/2026 16:45:35,1,121',
    '11/11/2026 16:45:35,2,"122',
    '12/11/2026 16:45:35,3,123'
  ].join('\n');

  assert.throws(() => parseCsvRows(source), /guillemet|quote|CSV/i);
});


test('parseCsvRows rejette les caractères après la fermeture d’un champ cité', () => {
  assert.throws(
    () => parseCsvRows('Date,Mode,Debit\n10/11/2026 16:45:35,1,"122"x'),
    /guillemet|quote|CSV/i
  );
});


test('parseCsvRows conserve les lignes LF après un champ entre guillemets fermé', () => {
  const rows = parseCsvRows('"a",b\n"c",d');
  assert.deepEqual(rows, [['a', 'b'], ['c', 'd']]);
});


test('détecte le séparateur de l’en-tête VMI+ avec des fins de ligne CR seules', () => {
  const source = [
    'export;vmi;metadata;version;extra;field',
    'information secondaire',
    'créé par VMI+',
    'Date,Temp,Hum',
    '10/11/2026 16:45:35,19.7,62'
  ].join('\r');

  const rows = parseCsvRows(source);
  assert.equal(rows[3].length, 3);
  assert.equal(rows[4][1], '19.7');
});


test('parseCsvRows rejette un guillemet inséré au milieu d’un champ non cité', () => {
  assert.throws(
    () => parseCsvRows('Date,Mode\\n10/11/2026 16:45:35,1"2'),
    /guillemet|quote|CSV/i
  );
});


test('trace les lignes sources et signale les horodatages répétés contradictoires', () => {
  const mapping = getColumnMapping(['Date', 'Mode', 'Debit']);
  const rows = [
    ['10/11/2026 16:45:35', '1', '121'],
    ['10/11/2026 16:45:35', '1', '121'],
    ['10/11/2026 16:45:35', '2', '125']
  ];
  const result = parseVmiImportRows(rows, null, mapping, { sourceRowOffset: 5 });
  assert.deepEqual(result.records.map(record => record.sourceRow), [5, 6, 7]);
  assert.equal(result.duplicateTimestampCount, 1);
  assert.equal(result.conflictingTimestampCount, 1);
 assert.deepEqual(result.conflictingTimestamps, [result.records[0].t]);
});

test('isole toutes les lignes d’un horodatage contradictoire sans supprimer les doublons identiques', () => {
 const records = [
  { t: 1, debit: 120 },
  { t: 1, debit: 120 },
  { t: 2, debit: 121 },
  { t: 2, debit: 130 }
 ];
 const result = partitionConflictingImportRecords(records, [2]);
 assert.deepEqual(result.acceptedRecords, records.slice(0, 2));
 assert.deepEqual(result.conflictingRecords, records.slice(2));
 assert.strictEqual(result.conflictingRecords[0], records[2]);
});


test('bloque les conflits même lorsque leurs dates sont déjà admissibles', () => {
  const safe = { t: Date.UTC(2026, 10, 10), sourceRow: 5 };
  const conflictA = { t: Date.UTC(2026, 10, 11), sourceRow: 6 };
  const conflictB = { t: Date.UTC(2026, 10, 11), sourceRow: 7 };

  const result = partitionEligibleImportRecords(
    [safe, conflictA, conflictB],
    new Set([conflictA, conflictB])
  );

  assert.deepEqual(result.importableRecords, [safe]);
  assert.deepEqual(result.conflictingEligibleRecords, [conflictA, conflictB]);
});


test('signale une heure locale inexistante au passage à l’heure d’été sans la normaliser', t => {
  if (Intl.DateTimeFormat().resolvedOptions().timeZone !== 'Europe/Paris') {
    t.skip('Ce cas DST est exécuté dans le job Europe/Paris de la matrice CI.');
    return;
  }
  const mapping = getColumnMapping(['Date', 'Mode', 'Debit']);
  const result = parseVmiImportRows([
    ['29/03/2026 01:55:00', '1', '121'],
    ['29/03/2026 02:30:00', '1', '121'],
    ['29/03/2026 03:00:00', '1', '121']
  ], null, mapping);
  assert.equal(result.records.length, 2);
  assert.equal(result.invalidDateRows, 1);
  assert.equal(result.nonexistentLocalTimeRows, 1);
  assert.deepEqual(result.nonexistentLocalTimeSourceRows, [2]);
  assert.equal(result.records[0].rk, '29/03/2026 01:55:00');
  assert.equal(result.records[1].rk, '29/03/2026 03:00:00');
});

test('distingue les deux occurrences de l’heure répétée à l’automne grâce à l’ordre source', t => {
  if (Intl.DateTimeFormat().resolvedOptions().timeZone !== 'Europe/Paris') {
    t.skip('Ce cas DST est exécuté dans le job Europe/Paris de la matrice CI.');
    return;
  }
  const mapping = getColumnMapping(['Date', 'Mode', 'Debit']);
  const result = parseVmiImportRows([
    ['25/10/2026 01:55:00', '1', '121'],
    ['25/10/2026 02:00:00', '1', '121'],
    ['25/10/2026 02:30:00', '1', '121'],
    ['25/10/2026 02:55:00', '1', '121'],
    ['25/10/2026 02:00:00', '1', '122'],
    ['25/10/2026 02:30:00', '1', '122'],
    ['25/10/2026 02:55:00', '1', '122'],
    ['25/10/2026 03:00:00', '1', '121']
  ], null, mapping);
  assert.equal(result.records.length, 8);
  assert.equal(result.ambiguousLocalTimeRows, 6);
  assert.equal(result.unresolvedAmbiguousDateRows, 0);
  assert.equal(result.dstAdjustedRows, 3);
  assert.equal(result.records[5].t - result.records[2].t, 3600000);
  assert.ok(result.records.every((record, index, records) => index === 0 || record.t >= records[index - 1].t));
});

test('écarte une heure répétée isolée lorsque son occurrence ne peut pas être prouvée', t => {
  if (Intl.DateTimeFormat().resolvedOptions().timeZone !== 'Europe/Paris') {
    t.skip('Ce cas DST est exécuté dans le job Europe/Paris de la matrice CI.');
    return;
  }
  const mapping = getColumnMapping(['Date', 'Mode', 'Debit']);
  const result = parseVmiImportRows([['25/10/2026 02:30:00', '1', '121']], null, mapping);
  assert.equal(result.records.length, 0);
  assert.equal(result.ambiguousLocalTimeRows, 1);
  assert.equal(result.unresolvedAmbiguousDateRows, 1);
  assert.deepEqual(result.unresolvedAmbiguousSourceRows, [1]);
  assert.equal(result.invalidDateRows, 0);
});


test('une date calendaire impossible reste distincte d’une heure inexistante DST', () => {
  const mapping = getColumnMapping(['Date', 'Mode', 'Debit']);
  const result = parseVmiImportRows([['31/02/2026 02:30:00', '1', '121']], null, mapping);
  assert.equal(result.invalidDateRows, 1);
  assert.equal(result.nonexistentLocalTimeRows, 0);
  assert.equal(result.records.length, 0);
});


test('résout aussi l’heure répétée lorsque le CSV VMI+ est trié du plus récent au plus ancien', t => {
  if (Intl.DateTimeFormat().resolvedOptions().timeZone !== 'Europe/Paris') {
    t.skip('Ce cas DST est exécuté dans le job Europe/Paris de la matrice CI.');
    return;
  }
  const mapping = getColumnMapping(['Date', 'Mode', 'Debit']);
  const result = parseVmiImportRows([
    ['25/10/2026 03:00:00', '1', '121'],
    ['25/10/2026 02:55:00', '1', '122'],
    ['25/10/2026 02:30:00', '1', '122'],
    ['25/10/2026 02:00:00', '1', '122'],
    ['25/10/2026 02:55:00', '1', '121'],
    ['25/10/2026 02:30:00', '1', '121'],
    ['25/10/2026 02:00:00', '1', '121'],
    ['25/10/2026 01:55:00', '1', '121']
  ], null, mapping);
  assert.equal(result.records.length, 8);
  assert.equal(result.unresolvedAmbiguousDateRows, 0);
  assert.equal(result.dstAdjustedRows, 3);
  assert.equal(result.records[2].t - result.records[5].t, 3600000);
  assert.ok(result.records.every((record, index, records) => index === 0 || record.t <= records[index - 1].t));
});

test('interprète les dates textuelles selon le format source sans toucher aux dates Excel numériques', () => {
  const mapping = getColumnMapping(['Date', 'Mode', 'Debit']);
  const dateText = '11/06/2026 07:55:16';
  const xlsx = parseVmiImportRows([[dateText, '1', '121']], null, mapping, {
    sourceRowOffset: 5,
    dateOrder: 'month-first'
  });
  const csv = parseVmiImportRows([[dateText, '1', '121']], null, mapping, {
    sourceRowOffset: 2,
    dateOrder: 'day-first'
  });

  const xlsxDate = new Date(xlsx.records[0].t);
  const csvDate = new Date(csv.records[0].t);
  assert.deepEqual(
    [xlsxDate.getFullYear(), xlsxDate.getMonth() + 1, xlsxDate.getDate()],
    [2026, 11, 6]
  );
  assert.equal(xlsx.records[0].rk, '06/11/2026 07:55:16');
  assert.deepEqual(
    [csvDate.getFullYear(), csvDate.getMonth() + 1, csvDate.getDate()],
    [2026, 6, 11]
  );
  assert.equal(csv.records[0].rk, '11/06/2026 07:55:16');

  const spreadsheet = {
    SSF: {
      parse_date_code: () => ({ y: 2026, m: 11, d: 6, H: 7, M: 55, S: 16 })
    }
  };
  const excelSerial = parseVmiImportRows([[46000, '1', '121']], spreadsheet, mapping, {
    dateOrder: 'month-first'
  });
  const serialDate = new Date(excelSerial.records[0].t);
  assert.deepEqual(
    [serialDate.getFullYear(), serialDate.getMonth() + 1, serialDate.getDate()],
    [2026, 11, 6]
  );
});

test('interprète aussi la date d’installation selon le format du fichier source', () => {
  const rows = [['Install', '11/06/2026']];
  assert.equal(parseVmiInstallDate(rows, null, { dateOrder: 'month-first' }), '2026-11-06');
  assert.equal(parseVmiInstallDate(rows, null, { dateOrder: 'day-first' }), '2026-06-11');
});
