import test from 'node:test';
import assert from 'node:assert/strict';
import { getColumnMapping, recFrom } from '../js/modules/dataio.js';

test('recFrom conserve les champs énergétiques VMI+ sous forme brute', () => {
  const headers = [
    'Date','Cons Res','Cons HydroR','Cons TMax','Kmoteur','Jmoteur',
    'Kreseau','Jreseau','Pression Moteur','Debit','Cons Dp',
    'Tachy (rpm)','PWM (1/1000)','Offset Press','% fonct','% fonct.1','Dcint','Tempext'
  ];
  const values = [
    '10/11/2026 16:45:35','4','0','25','4225','47',
    '1268','99','11,2','121','112','1376','348','0','2','0','0','26,4'
  ];
  const record = recFrom(values, null, getColumnMapping(headers));
  assert.ok(record);
  assert.equal(record.consResRaw, 4);
  assert.equal(record.consHydroRRaw, 0);
  assert.equal(record.consTmaxRaw, 25);
  assert.equal(record.tExt, 26.4);
  assert.equal(record.kmoteurRaw, 4225);
  assert.equal(record.jmoteurRaw, 47);
  assert.equal(record.kreseauRaw, 1268);
  assert.equal(record.jreseauRaw, 99);
  assert.equal(record.motorPressureRaw, 11.2);
  assert.equal(record.debit, 121);
  assert.equal(record.consDpRaw, 112);
  assert.equal(record.rpm, 1376);
  assert.equal(record.vmiPwmRaw, 348);
  assert.equal(record.offsetPressureRaw, 0);
  assert.equal(record.operatingPctRaw, 2);
  assert.equal(record.operatingPct2Raw, 0);
  assert.equal(record.dcintRaw, 0);
});

test('distingue les deux colonnes VMI+ portant le même en-tête % fonct', () => {
  const headers = ['Date', '% fonct', 'Colonne intermédiaire', '% fonct'];
  const values = ['10/11/2026 16:45:35', '7', 'sans objet', '3'];
  const mapping = getColumnMapping(headers);
  const record = recFrom(values, null, mapping);
  assert.ok(record);
  assert.equal(record.operatingPctRaw, 7);
  assert.equal(record.operatingPct2Raw, 3);
});

test('conserve Mode séparément de Vitesse dans un export VMI+', () => {
  const headers = ['Date', 'Mode', 'Vitesse', 'Debit'];
  const values = ['10/11/2026 16:45:35', '2', '5', '151'];
  const record = recFrom(values, null, getColumnMapping(headers));
  assert.ok(record);
  assert.equal(record.vmiModeRaw, 2);
  assert.equal(record.vmiSpeedRaw, 5);
  assert.equal(record.vit, null);
});


test('utilise les libellés de groupes VMI+ pour mapper P0, P1 et la sonde Asst confirmée', () => {
  const headers = Array(124).fill('');
  headers[0] = 'Date';
  headers[39] = 'Tempext';
  headers[40] = 'Temp'; headers[41] = 'Hum rel (%)'; headers[42] = 'Hum abs (%)';
  headers[43] = 'Temp'; headers[44] = 'Hum rel (%)'; headers[45] = 'Hum abs (%)';
  headers[117] = 'Data1'; headers[118] = 'Data2';
  const groups = Array(124).fill('');
  groups[40] = 'P0_SortieResitance';
  groups[43] = 'P1_EntreeAir';
  groups[115] = 'Asst';
  const values = Array(124).fill('');
  values[0] = '10/11/2026 16:45:35';
  values[39] = '12'; values[40] = '18'; values[41] = '55';
  values[43] = '12'; values[44] = '60';
  values[117] = '20,4'; values[118] = '58,5';
  const record = recFrom(values, null, getColumnMapping(headers, groups));
  assert.equal(record.tExt, 12);
  assert.equal(record.t1, 18);
  assert.equal(record.h1, 55);
  assert.equal(record.te, 12);
  assert.equal(record.he, 60);
  assert.equal(record.st, 20.4);
  assert.equal(record.sh, 58.5);
});
