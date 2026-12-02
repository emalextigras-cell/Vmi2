import test from 'node:test';
import assert from 'node:assert/strict';
import {
  median,
  summarizeOperatingReference,
  summarizeRawVmiMode,
  summarizeRawVmiSpeed,
  summarizeEnergyReadiness
} from '../js/modules/analysis.js';

const at = (day, hour = 8) => new Date(2026, 9, day, hour, 0, 0).getTime();

test('summarizeOperatingReference conserve les groupes bruts et exige plusieurs jours', () => {
  const result = summarizeOperatingReference([
    { t: at(1), vmiModeRaw: 1, debit: 100, rpm: 1000, vmiPwmRaw: 300 },
    { t: at(2), vmiModeRaw: 1, debit: 110, rpm: 1100, vmiPwmRaw: 320 },
    { t: at(2), vmiModeRaw: 2, debit: 130, rpm: 1300 }
  ], { minSamples: 2 });

  assert.equal(result.status, 'reference-available');
  assert.equal(result.groups.length, 2);
  const mode1 = result.groups.find(group => group.mode === 1);
  const mode2 = result.groups.find(group => group.mode === 2);
  assert.equal(mode1.ready, true);
  assert.equal(mode1.sampleCount, 2);
  assert.equal(mode1.dayCount, 2);
  assert.equal(mode1.fields.find(field => field.key === 'debit').median, 105);
  assert.equal(mode1.fields.find(field => field.key === 'vmiPwmRaw').verified, false);
  assert.equal(mode2.ready, false);
  assert.match(result.limits.join(' '), /aucun code brut n’est converti/);
});

test('summarizeRawVmiMode garde la référence mode 3 distincte des mesures observées', () => {
  const result = summarizeRawVmiMode([
    { vmiModeRaw: 1, debit: 100, volumeRaw: 200 },
    { vmiModeRaw: 1, debit: -5, volumeRaw: 200 },
    { vmiModeRaw: 3, debit: 150, volumeRaw: 300 }
  ]);

  assert.deepEqual(result.map(group => group.mode), [1, 3]);
  assert.equal(result[0].sampleCount, 1);
  assert.equal(result[0].medianDebit, 100);
  assert.equal(result[0].referenceDebit, null);
  assert.equal(result[1].sampleCount, 1);
  assert.equal(result[1].medianDebit, 150);
  assert.equal(result[1].referenceDebit, 184);
  assert.equal(result[1].referenceRenewalRate, 184 / 337);
  assert.equal(result[1].medianRenewalRate, 0.5);
});

test('summarizeRawVmiSpeed ne transforme pas un code Mode brut en code Vitesse', () => {
  const result = summarizeRawVmiSpeed([
    { vmiSpeedRaw: 2, debit: 120 },
    { vmiSpeedRaw: 1, debit: 90 },
    { vmiSpeedRaw: 2, debit: 140 },
    { vmiModeRaw: 3, debit: 180 }
  ]);

  assert.deepEqual(result.map(group => group.code), [1, 2]);
  assert.equal(result[0].sampleCount, 1);
  assert.equal(result[0].medianDebit, 90);
  assert.equal(result[1].sampleCount, 2);
  assert.equal(result[1].medianDebit, 130);
  assert.equal(result[1].minDebit, 120);
  assert.equal(result[1].maxDebit, 140);
});

test('summarizeOperatingReference rejette un minimum de mesures invalide', () => {
  for (const minSamples of [0, -1, 1.5, Infinity, NaN]) {
    assert.throws(
      () => summarizeOperatingReference([], { minSamples }),
      RangeError
    );
  }
});

test('summarizeOperatingReference conserve le minimum par défaut et accepte un entier positif', () => {
  assert.equal(summarizeOperatingReference([]).minSamples, 10);
  assert.equal(summarizeOperatingReference([], { minSamples: 1 }).minSamples, 1);
});

test('summarizeOperatingReference ignore les dates hors plage dans ses indicateurs calendaires', () => {
  const result = summarizeOperatingReference([
    { t: 8640000000000001, vmiModeRaw: 1, debit: 100 }
  ]);
  const group = result.groups.find(item => item.mode === 1);

  assert.equal(group.sampleCount, 1);
  assert.equal(group.dayCount, 0);
  assert.equal(group.firstAt, null);
  assert.equal(group.lastAt, null);
  assert.equal(group.ready, false);
});

test('summarizeRawVmiSpeed exclut les débits négatifs comme summarizeRawVmiMode', () => {
  const result = summarizeRawVmiSpeed([
    { vmiSpeedRaw: 2, debit: 120 },
    { vmiSpeedRaw: 2, debit: -50 },
    { vmiSpeedRaw: 2, debit: 140 }
  ]);

  assert.equal(result[0].sampleCount, 2);
  assert.equal(result[0].medianDebit, 130);
  assert.equal(result[0].minDebit, 120);
  assert.equal(result[0].maxDebit, 140);
});

test('summarizeOperatingReference exclut les débits négatifs des statistiques de débit', () => {
  const result = summarizeOperatingReference([
    { t: at(1), vmiModeRaw: 1, debit: 100 },
    { t: at(2), vmiModeRaw: 1, debit: -20 }
  ], { minSamples: 1 });
  const debit = result.groups[0].fields.find(field => field.key === 'debit');

  assert.equal(debit.count, 1);
  assert.equal(debit.median, 100);
  assert.equal(debit.min, 100);
  assert.equal(debit.max, 100);
});

test('summarizeEnergyReadiness traite les historiques volumineux sans erreur de dépassement d arguments', () => {
  const rows = Array.from({ length: 200000 }, () => ({ rpm: 1200 }));
  const result = summarizeEnergyReadiness(rows);
  const rpm = result.fields.find(field => field.key === 'rpm');

  assert.equal(rpm.count, 200000);
  assert.equal(rpm.min, 1200);
  assert.equal(rpm.max, 1200);
});

test('summarizeOperatingReference résume un historique volumineux sans dépassement de pile', () => {
  const timestamp = Date.UTC(2026, 0, 1);
  const rows = Array.from({ length: 200000 }, (_, index) => ({
    t: timestamp + index * 60000,
    vmiModeRaw: 1,
    debit: 100
  }));
  const result = summarizeOperatingReference(rows);
  const mode1 = result.groups.find(group => group.mode === 1);
  const debit = mode1.fields.find(field => field.key === 'debit');

  assert.equal(debit.count, 200000);
  assert.equal(debit.min, 100);
  assert.equal(debit.max, 100);
  assert.equal(mode1.firstAt, timestamp);
  assert.equal(mode1.lastAt, timestamp + 199999 * 60000);
});

test('summarizeRawVmiMode résume un historique volumineux sans dépassement de pile', () => {
  const rows = Array.from({ length: 200000 }, () => ({
    vmiModeRaw: 1,
    debit: 100,
    volumeRaw: 200
  }));
  const result = summarizeRawVmiMode(rows);
  const mode1 = result.find(group => group.mode === 1);

  assert.equal(mode1.sampleCount, 200000);
  assert.equal(mode1.minDebit, 100);
  assert.equal(mode1.maxDebit, 100);
});

test('summarizeRawVmiSpeed résume un historique volumineux sans dépassement de pile', () => {
  const rows = Array.from({ length: 200000 }, () => ({
    vmiSpeedRaw: 1,
    debit: 100
  }));
  const result = summarizeRawVmiSpeed(rows);
  const speed1 = result.find(group => group.code === 1);

  assert.equal(speed1.sampleCount, 200000);
  assert.equal(speed1.minDebit, 100);
  assert.equal(speed1.maxDebit, 100);
});

test('summarizeOperatingReference ne pondère pas deux fois un même mode et horodatage', () => {
  const timestamp = at(17, 8);
  const result = summarizeOperatingReference([
    { t: timestamp, vmiModeRaw: 1, debit: 100 },
    { t: timestamp, vmiModeRaw: 1, debit: 300 },
    { t: at(18, 8), vmiModeRaw: 1, debit: 110 }
  ], { minSamples: 2 });
  const mode1 = result.groups.find(group => group.mode === 1);
  const debit = mode1.fields.find(field => field.key === 'debit');

  assert.equal(mode1.sampleCount, 2);
  assert.equal(mode1.dayCount, 2);
  assert.equal(debit.count, 2);
  assert.equal(debit.median, 205);
  assert.equal(mode1.ready, true);
});

test('summarizeRawVmiMode ne compte pas deux fois un même mode et horodatage', () => {
  const timestamp = at(19, 8);
  const result = summarizeRawVmiMode([
    { t: timestamp, vmiModeRaw: 1, debit: 100, volumeRaw: 200 },
    { t: timestamp, vmiModeRaw: 1, debit: 300, volumeRaw: 300 },
    { t: at(20, 8), vmiModeRaw: 1, debit: 120, volumeRaw: 240 }
  ]);
  const mode1 = result.find(group => group.mode === 1);

  assert.equal(mode1.sampleCount, 2);
  assert.equal(mode1.medianDebit, 210);
  assert.equal(mode1.medianRenewalRate, 0.75);
});

test('summarizeRawVmiSpeed ne compte pas deux fois un même code vitesse et horodatage', () => {
  const timestamp = at(21, 8);
  const result = summarizeRawVmiSpeed([
    { t: timestamp, vmiSpeedRaw: 1, debit: 100 },
    { t: timestamp, vmiSpeedRaw: 1, debit: 300 },
    { t: at(22, 8), vmiSpeedRaw: 1, debit: 120 }
  ]);
  const speed1 = result.find(group => group.code === 1);

  assert.equal(speed1.sampleCount, 2);
  assert.equal(speed1.medianDebit, 210);
});

test('summarizeOperatingReference ne déclare pas une référence disponible sans aucune métrique', () => {
  const result = summarizeOperatingReference([
    { t: at(23, 8), vmiModeRaw: 1 },
    { t: at(24, 8), vmiModeRaw: 1 }
  ], { minSamples: 2 });
  const mode1 = result.groups.find(group => group.mode === 1);

  assert.equal(mode1.sampleCount, 2);
  assert.equal(mode1.dayCount, 2);
  assert.ok(mode1.fields.every(field => field.count === 0 && field.median === null));
  assert.equal(mode1.ready, false);
  assert.equal(result.status, 'provisional');
});

test('summarizeOperatingReference exclut les RPM négatifs des statistiques de régime moteur', () => {
  const result = summarizeOperatingReference([
    { t: at(27, 8), vmiModeRaw: 1, rpm: 1000 },
    { t: at(28, 8), vmiModeRaw: 1, rpm: 1200 },
    { t: at(29, 8), vmiModeRaw: 1, rpm: -500 }
  ], { minSamples: 1 });
  const rpm = result.groups[0].fields.find(field => field.key === 'rpm');

  assert.equal(rpm.count, 2);
  assert.equal(rpm.median, 1100);
  assert.equal(rpm.min, 1000);
  assert.equal(rpm.max, 1200);
});

test('summarizeOperatingReference applique le même domaine RPM que les comparaisons de fonctionnement', () => {
  const result = summarizeOperatingReference([
    { t: at(30, 8), vmiModeRaw: 1, rpm: 1000 },
    { t: at(31, 8), vmiModeRaw: 1, rpm: 1200 },
    { t: at(1, 9), vmiModeRaw: 1, rpm: 0 },
    { t: at(2, 9), vmiModeRaw: 1, rpm: 10000 }
  ], { minSamples: 1 });
  const rpm = result.groups[0].fields.find(field => field.key === 'rpm');

  assert.equal(rpm.count, 2);
  assert.equal(rpm.median, 1100);
  assert.equal(rpm.min, 1000);
  assert.equal(rpm.max, 1200);
});

test('summarizeOperatingReference ne déclare pas prête une référence dont aucune métrique n atteint le minimum de mesures', () => {
  const start = Date.UTC(2026, 10, 1, 8);
  const rows = Array.from({ length: 10 }, (_, index) => ({
    t: start + index * 24 * 60 * 60 * 1000,
    vmiModeRaw: 1,
    ...(index === 0 ? { rpm: 1200 } : {})
  }));
  const result = summarizeOperatingReference(rows, { minSamples: 10 });
  const mode1 = result.groups.find(group => group.mode === 1);
  const rpm = mode1.fields.find(field => field.key === 'rpm');

  assert.equal(mode1.sampleCount, 10);
  assert.equal(mode1.dayCount, 10);
  assert.equal(rpm.count, 1);
  assert.equal(mode1.ready, false);
  assert.equal(result.status, 'provisional');
});
