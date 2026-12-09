/**
 * Affiche les durées hygrométriques sans masquer les résultats ni inventer
 * un nombre de mesures lorsque le contrat de données n'est pas respecté.
 * @param {Object} result Résultat issu de l'analyse hygrométrique.
 * @param {{container:HTMLElement,formatDuration:(milliseconds:number)=>string,formatNumber:(value:number)=>string}} options
 */
export function renderHygrometricPeriods(result = {}, {
  container,
  formatDuration,
  formatNumber
} = {}) {
  if (!container) return;
  const sampleCount = Number.isInteger(result.sampleCount) ? result.sampleCount : null;
  if (sampleCount === null) {
    container.className = 'advice warn';
    container.textContent = 'Nombre de mesures appariées indisponible : durée non calculable.';
    return;
  }
  if (sampleCount < 2 || !Number.isFinite(result.observedDurationMs) || result.observedDurationMs <= 0) {
    container.className = 'advice';
    container.textContent = sampleCount < 2
      ? 'Pas assez de mesures simultanées valides pour analyser une durée.'
      : 'Aucune durée exploitable : les mesures sont trop espacées (plus de 2 h entre deux relevés).';
    return;
  }
  const total = result.observedDurationMs;
  const pct = value => Math.round(value / total * 100);
  let message = 'Durées estimées sur ' + formatDuration(total) +
    ' d’intervalles exploitables à partir de ' + sampleCount + ' mesures appariées. ';
  message += 'Potentiel favorable (air entrant plus sec) : ' +
    formatDuration(result.dryDurationMs) + ' (' + pct(result.dryDurationMs) + ' %). ';
  message += 'Potentiel défavorable (air entrant plus humide) : ' +
    formatDuration(result.humidDurationMs) + ' (' + pct(result.humidDurationMs) + ' %). ';
  message += 'Écart faible : ' + formatDuration(result.neutralDurationMs) +
    ' (' + pct(result.neutralDurationMs) + ' %). ';
  message += 'Écart médian salon − air entrant : ' + formatNumber(result.medianDelta) + ' g/m³. ';
  message += 'Plus longue séquence estimée avec un écart favorable : ' +
    formatDuration(result.longestDryMs) + '. ';
  message += 'Plus longue séquence avec un air entrant plus humide : ' +
    formatDuration(result.longestHumidMs) + '.';
  if (result.gapCount) {
    message += ' Couverture : ' + result.gapCount + ' interruption(s) de plus de ' +
      result.maxGapHours + ' h exclue(s) du calcul.';
  }
  message += ' Ce n’est pas une mesure continue.';
  container.className = result.humidDurationMs > result.dryDurationMs ? 'advice warn' : 'advice';
  container.textContent = message;
}
