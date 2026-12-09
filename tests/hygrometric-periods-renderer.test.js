import test from 'node:test';
import assert from 'node:assert/strict';
import { renderHygrometricPeriods } from '../js/modules/hygrometric-periods-renderer.js';

const formatDuration = value => value + ' ms';
const formatNumber = value => String(value);

test('le rendu des durées affiche le nombre exact de mesures appariées', () => {
  const container = { className: '', textContent: '' };
  renderHygrometricPeriods({
    sampleCount: 4, observedDurationMs: 1000, dryDurationMs: 500,
    humidDurationMs: 250, neutralDurationMs: 250, medianDelta: 1.2,
    longestDryMs: 500, longestHumidMs: 250, gapCount: 1, maxGapHours: 2
  }, { container, formatDuration, formatNumber });
  assert.match(container.textContent, /à partir de 4 mesures appariées/);
  assert.match(container.textContent, /1 interruption\(s\) de plus de 2 h exclue\(s\)/);
  assert.match(container.textContent, /Ce n’est pas une mesure continue/);
  assert.doesNotMatch(container.textContent, /undefined/);
  assert.doesNotMatch(container.textContent, /seuil de 1 g\/m³|ne prouvent pas une baisse/);
});

test('un sampleCount absent ne produit jamais le texte undefined ni un faux zéro', () => {
  const container = { className: '', textContent: '' };
  renderHygrometricPeriods({ observedDurationMs: 1000 }, { container, formatDuration, formatNumber });
  assert.equal(container.className, 'advice warn');
  assert.match(container.textContent, /Nombre de mesures appariées indisponible/);
  assert.doesNotMatch(container.textContent, /undefined|0 mesures/);
});

test('un seul relevé reste un état insuffisant explicite', () => {
  const container = { className: '', textContent: '' };
  renderHygrometricPeriods({ sampleCount: 1 }, { container, formatDuration, formatNumber });
  assert.match(container.textContent, /Pas assez de mesures simultanées valides/);
});
