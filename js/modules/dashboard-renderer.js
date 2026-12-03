/**
 * Rendu de la synthèse décisionnelle de l'accueil.
 * Le module projette un modèle déjà calculé ; il ne crée aucune règle métier.
 */

/** @param {number|null} timestamp @returns {string} */
const formatDate = timestamp => Number.isFinite(timestamp)
  ? new Date(timestamp).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })
  : 'date inconnue';

/** @param {number|null} milliseconds @returns {string} */
const formatAge = milliseconds => {
  if (!Number.isFinite(milliseconds)) return 'âge inconnu';
  const minutes = Math.floor(milliseconds / 60000);
  if (minutes < 1) return 'moins d’une minute';
  if (minutes < 60) return 'il y a ' + minutes + ' min';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return 'il y a ' + hours + ' h';
  const days = Math.floor(hours / 24);
  return 'il y a ' + days + ' j';
};

/** @param {number|null} value @param {number} [digits] @returns {string} */
const number = (value, digits = 1) => Number.isFinite(value)
  ? Number(value).toLocaleString('fr-FR', { maximumFractionDigits: digits })
  : '–';

/** @param {number|null} value @param {string} unit @returns {string} */
const signed = (value, unit) => Number.isFinite(value)
  ? (value > 0 ? '+' : '') + number(value) + ' ' + unit
  : 'Non disponible';

/** @param {unknown} value @returns {string} */
const stateLabel = value => value === true || value === 1 ? 'Actif'
  : value === false || value === 0 ? 'Arrêté'
    : 'Non disponible';

/**
 * @param {import('../types/vmi-types.js').DashboardDecisionSummary} summary Modèle retourné par buildDashboardDecisionSummary.
 * @param {{documentRef?:Document}} [options]
 */
export function renderDashboardDecisionSummary(summary, { documentRef = globalThis.document } = {}) {
  const get = id => documentRef?.getElementById?.(id);
  const setText = (id, value) => {
    const element = get(id);
    if (element) element.textContent = value;
  };

  const status = get('dashboardAnalysisStatus');
  if (status) {
    status.className = summary.status === 'normal' ? 'advice good'
      : summary.status === 'to-monitor' ? 'advice warn' : 'advice';
    status.textContent = summary.statusLabel;
  }
  setText('dashboardConclusion', summary.statusExplanation);

  const history = summary.history;
  const historyText = history.latestAt == null
    ? 'Aucun relevé historique local disponible.'
    : history.recordCount + ' relevé(s) dans l’historique local · dernier relevé le ' +
      formatDate(history.latestAt) + ' (' + formatAge(history.ageMs) + ').';
  setText('dashboardDataStatus', historyText);
  setText('dashboardHistoryFreshness', history.lastSyncAt == null
    ? 'Dernière synchronisation Bluetooth : non renseignée.'
    : 'Dernière synchronisation Bluetooth : ' + formatDate(history.lastSyncAt) + '.');

  const coverage = summary.coverage;
  const coverageParts = [
    number(coverage.acceptedSampleCount, 0) + ' relevé(s) retenu(s) sur ' +
      number(coverage.inputSampleCount, 0) + ' analysé(s)'
  ];
  if (Number.isFinite(coverage.observedCoveragePercent)) {
    coverageParts.push('couverture temporelle ' + number(coverage.observedCoveragePercent) + ' %');
  }
  if (Number.isFinite(coverage.hygrometricRecordCoveragePercent)) {
    coverageParts.push('relevés hygrométriques complets ' +
      number(coverage.hygrometricRecordCoveragePercent) + ' %');
  }
  setText('dashboardCoverage', coverageParts.join(' · '));
  setText('dashboardConfidence', summary.confidence || 'Robustesse des données indéterminée.');

  const measurement = summary.latestMeasurement || {};
  setText('dashboardHistoricalMeasurementStatus', measurement.timestamp == null
    ? 'Aucune mesure thermique ou hygrométrique disponible dans l’historique local.'
    : 'Dernier relevé historique : ' + formatDate(measurement.timestamp) + ' · ' +
      (measurement.sourceLabel || 'provenance non documentée') +
      '. Les valeurs absentes restent indiquées comme indisponibles.');
  const measurementValue = (value, unit, digits = 1) =>
    Number.isFinite(value) ? number(value, digits) + ' ' + unit : '–';
  setText('dashboardHistoricalIndoorTemp', measurementValue(measurement.indoorTemperature, '°C'));
  setText('dashboardHistoricalIndoorRH', measurementValue(measurement.indoorRelativeHumidity, '%'));
  setText('dashboardHistoricalIndoorHA', measurementValue(measurement.indoorAbsoluteHumidity, 'g/m³', 2));
  setText('dashboardHistoricalIncomingTemp', measurementValue(measurement.incomingTemperature, '°C'));
  setText('dashboardHistoricalIncomingRH', measurementValue(measurement.incomingRelativeHumidity, '%'));
  setText('dashboardHistoricalIncomingHA', measurementValue(measurement.incomingAbsoluteHumidity, 'g/m³', 2));
  setText('dashboardHistoricalDeltaHA', signed(measurement.deltaAbsoluteHumidity, 'g/m³'));

  const indicators = summary.indicators;
  const indoor = indicators.indoorHumidity;
  setText('dashboardIndoorRH', Number.isFinite(indoor.relativeHumidity)
    ? number(indoor.relativeHumidity) + ' %' : '–');
  setText('dashboardIndoorHA', Number.isFinite(indoor.absoluteHumidity)
    ? number(indoor.absoluteHumidity) + ' g/m³ · ' + indoor.sampleCount +
      ' relevé(s) · ' + (indoor.period || 'période inconnue')
    : 'Humidité absolue non disponible sur la dernière journée exploitable.');

  const trend = indicators.indoorEvolution;
  setText('dashboardTrend', signed(trend.absoluteHumidityChange, 'g/m³'));
  setText('dashboardTrendContext', trend.from && trend.to
    ? 'Différence entre les médianes journalières du ' + trend.from + ' et du ' + trend.to + '.'
    : 'Deux journées suffisamment documentées ne sont pas disponibles.');

  const incoming = indicators.incomingAirEffect;
  setText('dashboardDeltaHA', signed(incoming.deltaAbsoluteHumidity, 'g/m³'));
  const incomingText = incoming.interpretation === 'incoming-drier'
    ? 'L’air entrant est plus sec en humidité absolue.'
    : incoming.interpretation === 'incoming-more-humid'
      ? 'L’air entrant est plus humide en humidité absolue.'
      : incoming.interpretation === 'similar'
        ? 'Les humidités absolues intérieure et entrante sont proches.'
        : 'Données insuffisantes pour comparer les deux flux.';
  setText('dashboardDeltaContext', incomingText + ' Convention : ΔHA = intérieur − air entrant.');

  const observed = summary.observedVmi;
  setText('dashboardConnectionStatus', observed.connection === 'connected' ? 'Liaison Bluetooth connectée.'
    : observed.connection === 'disconnected' ? 'Liaison Bluetooth déconnectée.'
      : 'État de la liaison Bluetooth inconnu.');
  setText('dashboardOperatingSpeed', Number.isFinite(observed.displayedSpeed)
    ? 'Vitesse affichée : ' + number(observed.displayedSpeed, 0)
    : 'Vitesse affichée : non disponible');
  setText('dashboardOperatingBoost', 'Boost : ' + stateLabel(observed.boostValue));
  setText('dashboardOperatingVacation', 'Vacances : ' + stateLabel(observed.vacationValue));
  const seen = observed.agesMs;
  const freshness = [
    'salon : ' + formatAge(seen.salon),
    'sondes : ' + formatAge(seen.probes),
    'état VMI : ' + formatAge(seen.state)
  ];
  setText('dashboardLiveFreshness', 'Dernières réceptions Bluetooth — ' + freshness.join(' · ') +
    '. Les valeurs observées ne sont pas assimilées à l’historique.');

  const documentRefSafe = documentRef;
  const recommendations = get('dashboardRecommendations');
  if (recommendations) {
    recommendations.replaceChildren();
    (summary.recommendations || []).forEach(item => {
      const article = documentRefSafe.createElement('article');
      const tag = documentRefSafe.createElement('span');
      const heading = documentRefSafe.createElement('h4');
      const detail = documentRefSafe.createElement('p');
      const reason = documentRefSafe.createElement('p');
      article.className = 'diagnosis-item';
      tag.className = 'diagnosis-tag';
      tag.textContent = item.priority || 'information';
      heading.textContent = item.title || 'Conseil';
      detail.textContent = item.text || '';
      reason.className = 'diagnosis-action';
      reason.textContent = item.reason ? 'Pourquoi : ' + item.reason : '';
      article.append(tag, heading, detail, reason);
      recommendations.append(article);
    });
    if (!(summary.recommendations || []).length) {
      const empty = documentRefSafe.createElement('p');
      empty.textContent = 'Aucun conseil disponible pour cette période.';
      recommendations.append(empty);
    }
  }

  const findings = get('dashboardFindings');
  if (findings) {
    findings.replaceChildren();
    (summary.findings || []).forEach(item => {
      const article = documentRefSafe.createElement('article');
      const tag = documentRefSafe.createElement('span');
      const heading = documentRefSafe.createElement('h4');
      const detail = documentRefSafe.createElement('p');
      article.className = 'diagnosis-item';
      tag.className = 'diagnosis-tag';
      tag.textContent = item.level || 'information';
      heading.textContent = item.title || item.code || 'Constat';
      detail.textContent = item.detail || '';
      article.append(tag, heading, detail);
      findings.append(article);
    });
    if (!(summary.findings || []).length) {
      const empty = documentRefSafe.createElement('p');
      empty.textContent = 'Aucun constat exploitable sur la période.';
      findings.append(empty);
    }
  }

  const period = summary.analysisPeriod;
  setText('dashboardAnalysisPeriod', period.firstAt == null || period.latestAt == null
    ? 'Période analysée : dates indisponibles.'
    : 'Période analysée : ' + formatDate(period.firstAt) + ' → ' +
      formatDate(period.latestAt) + ' · ' + period.recordCount + ' relevé(s).');

  const limits = get('dashboardLimits');
  if (limits) {
    limits.replaceChildren();
    (summary.limits || []).forEach(line => {
      const item = documentRefSafe.createElement('li');
      item.textContent = line;
      limits.append(item);
    });
  }
}
