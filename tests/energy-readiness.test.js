import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeEnergyReadiness } from '../js/modules/analysis.js';

test('inventorie les champs énergétiques sans attribuer de watts ou kWh', () => {
  const result = summarizeEnergyReadiness([{
    rpm: 1376, debit: 121, consResRaw: 4, consHydroRRaw: 0,
    consTmaxRaw: 25, kmoteurRaw: 4225, jmoteurRaw: 47,
    kreseauRaw: 1268, jreseauRaw: 99, motorPressureRaw: 11.2,
    consDpRaw: 112, vmiPwmRaw: 348
  }]);
  assert.equal(result.total, 1);
  assert.equal(result.hasVerifiedElectricalEnergy, false);
  assert.match(result.message, /watts ou kWh/);
  for (const key of ['consResRaw','consHydroRRaw','consTmaxRaw','kmoteurRaw','jmoteurRaw','kreseauRaw','jreseauRaw','motorPressureRaw','consDpRaw','vmiPwmRaw']) {
    const field = result.fields.find(item => item.key === key);
    assert.ok(field, 'champ manquant: ' + key);
    assert.equal(field.count, 1);
    assert.equal(field.verified, key === 'consTmaxRaw');
  }
  assert.equal(result.fields.find(item => item.key === 'debit').verified, true);
  assert.equal(result.fields.find(item => item.key === 'debit').unit, 'm³/h');
  assert.equal(result.fields.find(item => item.key === 'rpm').verified, true);
  assert.equal(result.fields.find(item => item.key === 'consTmaxRaw').unit, 'consigne en °C (sens confirmé)');
});

test('distingue les valeurs nulles des valeurs absentes dans l’inventaire', () => {
  const result = summarizeEnergyReadiness([
    { rpm: 0, debit: 121, consResRaw: 0 },
    { rpm: 1300, debit: null, consResRaw: null }
  ]);
  const rpm = result.fields.find(field => field.key === 'rpm');
  const debit = result.fields.find(field => field.key === 'debit');
  const resistance = result.fields.find(field => field.key === 'consResRaw');
  assert.equal(rpm.zeroCount, 1);
  assert.equal(rpm.missingCount, 0);
  assert.equal(debit.zeroCount, 0);
  assert.equal(debit.missingCount, 1);
  assert.equal(resistance.zeroCount, 1);
  assert.equal(resistance.missingCount, 1);
});
