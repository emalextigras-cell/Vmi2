import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveMeasurementFilters } from '../js/modules/measurement-filter.js';

test('accepte immédiatement la première mesure valide au démarrage du flux', () => {
  const filters = createLiveMeasurementFilters();
  assert.deepEqual(filters.filter('sal_t', 20), { value: 20, status: 'accepted' });
  assert.deepEqual(filters.filter('sal_t', 20.5), { value: 20.5, status: 'accepted' });
});

test('un saut de température est retenu seulement si la mesure suivante le confirme', () => {
  const filters = createLiveMeasurementFilters();
  filters.filter('sal_t', 20);
  filters.filter('sal_t', 20);
  assert.deepEqual(filters.filter('sal_t', 35), { value: 20, status: 'pending' });
  assert.deepEqual(filters.filter('sal_t', 35.5), { value: 35.5, status: 'accepted' });
});

test('un retour à la valeur stable annule un candidat isolé', () => {
  const filters = createLiveMeasurementFilters();
  filters.filter('sal_t', 20);
  filters.filter('sal_t', 20);
  assert.deepEqual(filters.filter('sal_t', 35), { value: 20, status: 'pending' });
  assert.deepEqual(filters.filter('sal_t', 20.5), { value: 20.5, status: 'accepted' });
});

test('un saut d’humidité supérieur à 30 points attend une confirmation', () => {
  const filters = createLiveMeasurementFilters();
  filters.filter('sal_h', 50);
  filters.filter('sal_h', 51);
  assert.deepEqual(filters.filter('sal_h', 90), { value: 51, status: 'pending' });
  assert.deepEqual(filters.filter('sal_h', 91), { value: 91, status: 'accepted' });
});

test('une valeur hors plage conserve la dernière mesure puis la perd après trois rejets', () => {
  const filters = createLiveMeasurementFilters();
  filters.filter('s2_t', 12);
  filters.filter('s2_t', 12);
  assert.deepEqual(filters.filter('s2_t', 255), { value: 12, status: 'invalid' });
  assert.deepEqual(filters.filter('s2_t', 255), { value: 12, status: 'invalid' });
  assert.deepEqual(filters.filter('s2_t', 255), { value: null, status: 'unavailable' });
});

test('les filtres sont indépendants par capteur', () => {
  const filters = createLiveMeasurementFilters();
  filters.filter('sal_t', 20);
  filters.filter('sal_t', 20);
  filters.filter('s2_t', 12);
  filters.filter('s2_t', 12);
  assert.equal(filters.filter('sal_t', 21).value, 21);
  assert.equal(filters.filter('s2_t', 12.5).value, 12.5);
});

test('un emplacement de sonde vide et une reconnexion peuvent réinitialiser les filtres', () => {
  const filters = createLiveMeasurementFilters();
  filters.filter('s1_t', 12);
  filters.filter('s1_t', 12);
  filters.reset('s1_t');
  assert.deepEqual(filters.filter('s1_t', 30), { value: 30, status: 'accepted' });
  filters.resetAll();
  assert.deepEqual(filters.filter('s1_t', 30), { value: 30, status: 'accepted' });
});

test('refuse une configuration invalide du nombre de rejets', () => {
  for (const maxInvalidReadings of [0, -1, 1.5, NaN, Infinity]) {
    assert.throws(() => createLiveMeasurementFilters({ maxInvalidReadings }), RangeError);
  }
});


test('les six filtres acceptent exactement leurs bornes inclusives', () => {
  const limits = {
    sal_t: [-30, 70],
    s1_t: [-30, 70],
    s2_t: [-30, 70],
    sal_h: [0, 100],
    s1_h: [0, 100],
    s2_h: [0, 100]
  };

  for (const [key, [min, max]] of Object.entries(limits)) {
    const filters = createLiveMeasurementFilters();
    assert.deepEqual(filters.filter(key, min), { value: min, status: 'accepted' });
    assert.deepEqual(filters.filter(key, min), { value: min, status: 'accepted' });

    filters.reset(key);
    assert.deepEqual(filters.filter(key, max), { value: max, status: 'accepted' });
    assert.deepEqual(filters.filter(key, max), { value: max, status: 'accepted' });
  }
});

test('les six filtres rejettent les valeurs juste au-delà de leurs bornes', () => {
  const limits = {
    sal_t: [-30.1, 70.1],
    s1_t: [-30.1, 70.1],
    s2_t: [-30.1, 70.1],
    sal_h: [-0.1, 100.1],
    s1_h: [-0.1, 100.1],
    s2_h: [-0.1, 100.1]
  };

  for (const [key, [belowMin, aboveMax]] of Object.entries(limits)) {
    const filters = createLiveMeasurementFilters();
    assert.deepEqual(filters.filter(key, belowMin), { value: null, status: 'invalid' });
    assert.deepEqual(filters.filter(key, aboveMax), { value: null, status: 'invalid' });
  }
});

test('une lecture invalide interrompt la confirmation successive d’un saut', () => {
  const filters = createLiveMeasurementFilters();
  filters.filter('sal_t', 20);
  filters.filter('sal_t', 20);
  assert.deepEqual(filters.filter('sal_t', 35), { value: 20, status: 'pending' });
  assert.deepEqual(filters.filter('sal_t', 255), { value: 20, status: 'invalid' });
  assert.deepEqual(filters.filter('sal_t', 35.5), { value: 20, status: 'pending' });
  assert.deepEqual(filters.filter('sal_t', 35.2), { value: 35.2, status: 'accepted' });
});
