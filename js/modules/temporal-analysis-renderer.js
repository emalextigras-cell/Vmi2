/**
 * Rendu des profils temporels calculés par les moteurs hygrométriques.
 * Ce module ne calcule aucune statistique : il affiche uniquement le contexte partagé.
 */

/** @param {Document} documentRef @param {string} tag @param {string} text */
function element(documentRef, tag, text) {
  const node = documentRef.createElement(tag);
  node.textContent = text;
  return node;
}

/** @param {HTMLElement|null} container */
function clear(container) {
  if (container) container.replaceChildren();
}

/** @param {number|null} value @param {(value:number)=>string} format @param {string} unit */
function valueWithUnit(value, format, unit) {
  return Number.isFinite(value) ? format(value) + ' ' + unit : '–';
}

/**
 * @param {Document} documentRef
 * @param {import('../types/vmi-types.js').HygrometricTemporalCoverage|null|undefined} coverage
 * @param {(value:number)=>string} format
 */
function renderCoverageSummary(documentRef, coverage, format) {
  if (!coverage || coverage.sampleCount === 0 || coverage.firstAt == null || coverage.lastAt == null) {
    return element(documentRef, 'p', 'Aucune période hygrométrique appariée exploitable.');
  }
  const first = new Date(coverage.firstAt).toLocaleString('fr-FR');
  const last = new Date(coverage.lastAt).toLocaleString('fr-FR');
  const percent = Number.isFinite(coverage.coveragePercent)
    ? format(coverage.coveragePercent) + ' %'
    : 'indisponible';
  return element(documentRef, 'p',
    'Période commune : ' + first + ' → ' + last +
    ' · ' + coverage.sampleCount + ' relevé(s) apparié(s) sur ' + coverage.dayCount + ' jour(s)' +
    ' · ' + format(coverage.observedHours) + ' h couvertes sur ' + format(coverage.spanHours) + ' h (' + percent + ')' +
    ' · ' + coverage.excludedGapCount + ' interruption(s) de plus de ' + coverage.maxGapHours + ' h exclue(s).');
}

/**
 * @param {Document} documentRef
 * @param {HTMLElement} container
 * @param {import('../types/vmi-types.js').HourlyProfile24hResult} profile
 * @param {(value:number)=>string} format
 */
function renderHourlyProfile(documentRef, container, profile, format) {
  clear(container);
  container.append(renderCoverageSummary(documentRef, profile.coverage, format));
  const finite = profile.buckets.filter(bucket => Number.isFinite(bucket.medianDeltaHA));
  if (!finite.length) {
    container.append(element(documentRef, 'p',
      'Aucun créneau ne dispose actuellement de trois relevés appariés. Les effectifs horaires restent consultables ci-dessous.'));
  } else {
    const svg = documentRef.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 760 260');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Profil médian sur 24 heures de la différence d’humidité absolue intérieure moins air entrant, en grammes par mètre cube.');
    svg.setAttribute('class', 'hourly-profile-svg');
    const left = 54, right = 18, top = 18, bottom = 38;
    const plotWidth = 760 - left - right, plotHeight = 260 - top - bottom;
    let min = Math.min(0, ...finite.map(bucket => bucket.medianDeltaHA));
    let max = Math.max(0, ...finite.map(bucket => bucket.medianDeltaHA));
    if (max - min < 0.1) { min -= 0.5; max += 0.5; }
    const x = hour => left + hour * plotWidth / 23;
    const y = value => top + (max - value) * plotHeight / (max - min);
    const zero = documentRef.createElementNS(svg.namespaceURI, 'line');
    zero.setAttribute('x1', String(left)); zero.setAttribute('x2', String(760 - right));
    zero.setAttribute('y1', String(y(0))); zero.setAttribute('y2', String(y(0)));
    zero.setAttribute('stroke', 'currentColor'); zero.setAttribute('stroke-opacity', '0.45');
    zero.setAttribute('stroke-dasharray', '5 4'); svg.append(zero);

    let path = '', drawing = false;
    for (const bucket of profile.buckets) {
      if (!Number.isFinite(bucket.medianDeltaHA)) { drawing = false; continue; }
      path += (drawing ? ' L ' : ' M ') + x(bucket.hour) + ' ' + y(bucket.medianDeltaHA);
      drawing = true;
    }
    const line = documentRef.createElementNS(svg.namespaceURI, 'path');
    line.setAttribute('d', path); line.setAttribute('fill', 'none');
    line.setAttribute('stroke', 'currentColor'); line.setAttribute('stroke-width', '2.5');
    line.setAttribute('stroke-linejoin', 'round'); line.setAttribute('stroke-linecap', 'round');
    svg.append(line);

    for (const bucket of finite) {
      const circle = documentRef.createElementNS(svg.namespaceURI, 'circle');
      circle.setAttribute('cx', String(x(bucket.hour)));
      circle.setAttribute('cy', String(y(bucket.medianDeltaHA)));
      circle.setAttribute('r', '4'); circle.setAttribute('fill', 'currentColor');
      const title = documentRef.createElementNS(svg.namespaceURI, 'title');
      title.textContent = bucket.label + ' · ' + format(bucket.medianDeltaHA) +
        ' g/m³ · ' + bucket.sampleCount + ' relevé(s)';
      circle.append(title); svg.append(circle);
    }
    for (let hour = 0; hour < 24; hour += 3) {
      const tick = documentRef.createElementNS(svg.namespaceURI, 'text');
      tick.setAttribute('x', String(x(hour))); tick.setAttribute('y', '246');
      tick.setAttribute('text-anchor', 'middle'); tick.setAttribute('fill', 'currentColor');
      tick.setAttribute('font-size', '11'); tick.textContent = String(hour).padStart(2, '0') + 'h';
      svg.append(tick);
    }
    const axis = documentRef.createElementNS(svg.namespaceURI, 'text');
    axis.setAttribute('x', '54'); axis.setAttribute('y', '12');
    axis.setAttribute('fill', 'currentColor'); axis.setAttribute('font-size', '11');
    axis.textContent = 'ΔHA (g/m³) · médiane par heure locale';
    svg.append(axis);
    container.append(svg);
  }

  const details = documentRef.createElement('details');
  details.className = 'temporal-values';
  details.append(element(documentRef, 'summary', 'Voir les 24 heures, les effectifs et le contexte température / humidité'));
  const table = createTable(documentRef,
    ['Heure', 'Relevés', 'T° salon', 'T° air entrant', 'HR salon', 'HR air entrant', 'HA salon', 'HA air entrant', 'ΔHA'],
    profile.buckets.map(bucket => [
      bucket.label, String(bucket.sampleCount),
      valueWithUnit(bucket.medianIndoorTemperature, format, '°C'),
      valueWithUnit(bucket.medianIncomingTemperature, format, '°C'),
      valueWithUnit(bucket.medianIndoorRH, format, '%'),
      valueWithUnit(bucket.medianIncomingRH, format, '%'),
      valueWithUnit(bucket.medianIndoorHA, format, 'g/m³'),
      valueWithUnit(bucket.medianIncomingHA, format, 'g/m³'),
      valueWithUnit(bucket.medianDeltaHA, format, 'g/m³')
    ]));
  details.append(table);
  container.append(details);
}

/**
 * @param {Document} documentRef
 * @param {string[]} headings
 * @param {string[][]} rows
 * @returns {HTMLElement}
 */
function createTable(documentRef, headings, rows) {
  const wrapper = documentRef.createElement('div');
  wrapper.className = 'chart-table-scroll';
  const table = documentRef.createElement('table');
  const thead = documentRef.createElement('thead');
  const headerRow = documentRef.createElement('tr');
  headings.forEach(label => headerRow.append(element(documentRef, 'th', label)));
  thead.append(headerRow);
  const tbody = documentRef.createElement('tbody');
  rows.forEach(values => {
    const row = documentRef.createElement('tr');
    values.forEach((value, index) => row.append(element(documentRef, index === 0 ? 'th' : 'td', value)));
    tbody.append(row);
  });
  table.append(thead, tbody); wrapper.append(table);
  return wrapper;
}

/**
 * @param {Document} documentRef
 * @param {HTMLElement} container
 * @param {import('../types/vmi-types.js').DailyPairedHygrometryResult} daily
 * @param {import('../types/vmi-types.js').HygrometricTemporalCoverage|null} coverage
 * @param {(value:number)=>string} format
 */
function renderDailyPaired(documentRef, container, daily, coverage, format) {
  clear(container);
  container.append(renderCoverageSummary(documentRef, coverage, format));
  if (!daily.days.length) {
    container.append(element(documentRef, 'p', 'Aucun jour ne contient de mesure appariée exploitable.'));
    return;
  }
  const rows = daily.days.map(day => [
    day.date, String(day.sampleCount),
    valueWithUnit(day.medianIndoorHA, format, 'g/m³'),
    valueWithUnit(day.medianIncomingHA, format, 'g/m³'),
    valueWithUnit(day.medianDeltaHA, format, 'g/m³'),
    valueWithUnit(day.medianIndoorTemperature, format, '°C'),
    valueWithUnit(day.medianIncomingTemperature, format, '°C'),
    valueWithUnit(day.medianIndoorRH, format, '%'),
    valueWithUnit(day.medianIncomingRH, format, '%')
  ]);
  container.append(createTable(documentRef,
    ['Jour', 'Relevés appariés', 'HA intérieure', 'HA air entrant', 'ΔHA', 'T° intérieure', 'T° air entrant', 'HR intérieure', 'HR air entrant'],
    rows));
  container.append(element(documentRef, 'p',
    'Chaque ligne résume les relevés appariés de la journée. Les médianes restent absentes sous trois relevés ; aucun trou n’est interpolé.'));
}

/**
 * @param {Document} documentRef
 * @param {HTMLElement} container
 * @param {import('../types/vmi-types.js').SeasonalPairedHygrometryResult} seasonal
 * @param {import('../types/vmi-types.js').HygrometricTemporalCoverage|null} coverage
 * @param {(value:number)=>string} format
 */
function renderSeasonalPaired(documentRef, container, seasonal, coverage, format) {
  clear(container);
  container.append(renderCoverageSummary(documentRef, coverage, format));
  const rows = seasonal.seasons.map(season => [
    season.season,
    String(season.sampleCount),
    String(season.dayCount),
    String(season.representativeDayCount),
    season.sufficient ? valueWithUnit(season.medianIndoorHA, format, 'g/m³') : 'Données insuffisantes',
    season.sufficient ? valueWithUnit(season.medianIncomingHA, format, 'g/m³') : 'Données insuffisantes',
    season.sufficient ? valueWithUnit(season.medianDeltaHA, format, 'g/m³') : 'Données insuffisantes',
    season.sufficient ? valueWithUnit(season.medianIndoorTemperature, format, '°C') : 'Données insuffisantes',
    season.sufficient ? valueWithUnit(season.medianIncomingTemperature, format, '°C') : 'Données insuffisantes'
  ]);
  container.append(createTable(documentRef,
    ['Saison', 'Relevés', 'Jours', 'Jours représentatifs', 'HA intérieure', 'HA air entrant', 'ΔHA', 'T° intérieure', 'T° air entrant'],
    rows));
  container.append(element(documentRef, 'p',
    'Les médianes saisonnières donnent le même poids à chaque journée représentative. Une saison n’est comparée qu’avec au moins deux jours comportant chacun trois relevés appariés.'));
}

/**
 * @param {object} context Résultats calculés par buildVmiAnalysisContext.
 * @param {{documentRef?:Document,format?:(value:number)=>string}} [options]
 */
export function renderTemporalAnalysisDetails(context, {
  documentRef = globalThis.document,
  format = value => Number(value).toLocaleString('fr-FR', { maximumFractionDigits: 1 })
} = {}) {
  const hourly = documentRef.getElementById('hourlyProfile24h');
  const daily = documentRef.getElementById('dailyPairedHygrometry');
  const seasonal = documentRef.getElementById('seasonalPairedHygrometry');
  const coverage = context.hourlyProfile24h?.coverage ?? null;
  if (hourly && context.hourlyProfile24h) renderHourlyProfile(documentRef, hourly, context.hourlyProfile24h, format);
  if (daily && context.dailyPairedHygrometry) renderDailyPaired(documentRef, daily, context.dailyPairedHygrometry, coverage, format);
  if (seasonal && context.seasonalPairedHygrometry) renderSeasonalPaired(documentRef, seasonal, context.seasonalPairedHygrometry, coverage, format);
}
