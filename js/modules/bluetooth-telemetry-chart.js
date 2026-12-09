import { formatDuration, localDayBounds } from './date-utils.js';
import { minMax } from './numeric-utils.js';

/**
 * Rendu de l'historique des états reçus par Bluetooth.
 * Les points représentent les premières trames des états nouveaux ; les répétitions
 * d'un état identique sont dédupliquées. Un intervalle long entre deux points indique
 * un délai entre transitions enregistrées, pas nécessairement une perte Bluetooth.
 * Les segments sont interrompus au-delà de 2 h car l'état intermédiaire est inconnu.
 */
const MAX_GAP_MS = 2 * 60 * 60 * 1000;
const SVG_NS = 'http://www.w3.org/2000/svg';

function validRecords(records) {
  return (Array.isArray(records) ? records : [])
    .filter(record => record && Number.isFinite(record.t) &&
      Number.isFinite(record.airChangesPerHour) && record.airChangesPerHour >= 0 &&
      Number.isFinite(record.airflowM3h) && record.airflowM3h >= 0)
    .slice()
    .sort((a, b) => a.t - b.t);
}

/** Résume les transitions sans prétendre connaître l'état pendant les longs intervalles. */
export function summarizeStateTelemetry(records, rangeDays = 30, now = Date.now(), selectedDate = null) {
  const all = validRecords(records);
  const cutoff = rangeDays > 0 ? now - rangeDays * 86400000 : -Infinity;
  const dayRange = selectedDate ? localDayBounds(selectedDate) : null;
  const dayStart = dayRange?.start ?? null;
  const dayEnd = dayRange?.end ?? null;
  const selected = all.filter(record => dayStart !== null
    ? record.t >= dayStart && record.t < dayEnd
    : record.t >= cutoff && record.t <= now);
  const gaps = [];
  for (let index = 1; index < selected.length; index += 1) {
    const duration = selected[index].t - selected[index - 1].t;
    if (duration > MAX_GAP_MS) gaps.push(duration);
  }
  const stats = key => {
    const values = selected.map(record => record[key]);
    const bounds=minMax(values);
    if (!bounds) return null;
    return {
      min: bounds.min,
      mean: values.reduce((sum, value) => sum + value, 0) / values.length,
      max: bounds.max
    };
  };
  const gapBounds=minMax(gaps);
  return {
    records: selected,
    count: selected.length,
    firstTimestamp: selected[0]?.t ?? null,
    lastTimestamp: selected.at(-1)?.t ?? null,
    gapCount: gaps.length,
    longestGapMs: gapBounds?.max ?? 0,
    renewal: stats('airChangesPerHour'),
    airflow: stats('airflowM3h')
  };
}

function svgElement(name, attributes = {}, textContent = null) {
  const node = document.createElementNS(SVG_NS, name);
  Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, String(value)));
  if (textContent !== null) node.textContent = textContent;
  return node;
}

function formatDate(timestamp, includeDate = true) {
  return new Date(timestamp).toLocaleString('fr-FR', includeDate
    ? { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }
    : { hour: '2-digit', minute: '2-digit' });
}

function renderMetricChart(container, records, key, label, unit, digits) {
  container.replaceChildren();
  if (!records.length) {
    const empty = document.createElement('p');
    empty.className = 'status';
    empty.textContent = 'Aucune trame Bluetooth reçue dans cette période. Le graphique se remplira lors des prochaines connexions à la VMI.';
    container.append(empty);
    return;
  }

  const width = 720, height = 260;
  const margin = { top: 18, right: 18, bottom: 42, left: 58 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const values = records.map(record => record[key]);
  const valueBounds=minMax(values);
  if(!valueBounds){
    const empty=document.createElement('p');
    empty.className='status';
    empty.textContent='Aucune mesure numérique finie disponible pour ce graphique.';
    container.append(empty);
    return;
  }
  const rawMin=valueBounds.min, rawMax=valueBounds.max;
  const padding = rawMin === rawMax ? Math.max(rawMax * 0.08, 0.02) : (rawMax - rawMin) * 0.12;
  const min = Math.max(0, rawMin - padding), max = rawMax + padding || 1;
  const first = records[0].t, last = records.at(-1).t;
  const x = timestamp => first === last ? margin.left + plotWidth / 2
    : margin.left + ((timestamp - first) / (last - first)) * plotWidth;
  const y = value => margin.top + ((max - value) / (max - min)) * plotHeight;
  const svg = svgElement('svg', {
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': `${label} selon les transitions Bluetooth réellement reçues`
  });

  for (let index = 0; index <= 4; index += 1) {
    const value = min + ((max - min) * index) / 4;
    const position = y(value);
    svg.append(svgElement('line', {
      x1: margin.left, x2: width - margin.right, y1: position, y2: position, class: 'gridline'
    }));
    svg.append(svgElement('text', {
      x: margin.left - 8, y: position + 3, 'text-anchor': 'end'
    }, value.toFixed(digits)));
  }

  let segment = '';
  records.forEach((record, index) => {
    const px = x(record.t), py = y(record[key]);
    if (index === 0) segment = `M ${px} ${py}`;
    else {
      const previous = records[index - 1];
      if (record.t - previous.t <= MAX_GAP_MS) {
        segment += ` H ${px} V ${py}`;
      } else {
        if (segment) svg.append(svgElement('path', { d: segment, class: 'telemetry-step' }));
        segment = `M ${px} ${py}`;
      }
    }
  });
  if (segment) svg.append(svgElement('path', { d: segment, class: 'telemetry-step' }));

  records.forEach(record => {
    const point = svgElement('circle', {
      cx: x(record.t), cy: y(record[key]), r: 4, class: 'telemetry-point'
    });
    point.append(svgElement('title', {}, `${formatDate(record.t)} · ${record[key].toFixed(digits)} ${unit} · vitesse brute ${record.rawSpeed}`));
    svg.append(point);
  });

  svg.append(svgElement('text', { x: margin.left, y: height - 12 }, formatDate(first)));
  svg.append(svgElement('text', {
    x: width - margin.right, y: height - 12, 'text-anchor': 'end'
  }, formatDate(last)));
  const axis = svgElement('text', {
    x: 13, y: margin.top + plotHeight / 2,
    transform: `rotate(-90 13 ${margin.top + plotHeight / 2})`,
    'text-anchor': 'middle'
  }, `${label} (${unit})`);
  svg.append(axis);
  container.append(svg);

  const stats = values.length ? {
    min: rawMin,
    mean: values.reduce((sum, value) => sum + value, 0) / values.length,
    max: rawMax
  } : null;
  if (stats) {
    const caption = document.createElement('p');
    caption.className = 'note telemetry-range';
    caption.textContent = `Min. ${stats.min.toFixed(digits)} · moyenne ${stats.mean.toFixed(digits)} · max. ${stats.max.toFixed(digits)} ${unit} (sur les ${values.length} transitions enregistrées)`;
    container.append(caption);
  }
}

/** Met à jour les deux courbes et les indicateurs de couverture des transitions. */
export function renderStateTelemetryChart({
  renewalContainer, airflowContainer, summaryContainer, transitionTableContainer,
  records, rangeDays = 30, now = Date.now(), selectedDate = null
}) {
  const summary = summarizeStateTelemetry(records, rangeDays, now, selectedDate);
  renderMetricChart(renewalContainer, summary.records, 'airChangesPerHour', 'Renouvellement', 'vol/h', 3);
  renderMetricChart(airflowContainer, summary.records, 'airflowM3h', 'Débit théorique calculé', 'm³/h', 0);

  summaryContainer.replaceChildren();
  const items = [
    ['Transitions enregistrées', String(summary.count)],
    ['Écarts entre transitions > 2 h', String(summary.gapCount)],
    ['Plus long écart', summary.longestGapMs ? formatDuration(summary.longestGapMs) : 'Aucun détecté'],
    ['Dernière transition', summary.lastTimestamp ? formatDate(summary.lastTimestamp) : 'Aucune']
  ];
  items.forEach(([label, value]) => {
    const item = document.createElement('div');
    item.className = 'metric';
    const strong = document.createElement('b');
    strong.textContent = value;
    const caption = document.createElement('span');
    caption.textContent = label;
    item.append(strong, caption);
    summaryContainer.append(item);
  });

  if (transitionTableContainer) {
    transitionTableContainer.replaceChildren();
    if (summary.records.length) {
      const table = document.createElement('table');
      const head = document.createElement('thead');
      const headerRow = document.createElement('tr');
      ['Date de réception', 'Temps depuis la transition précédente', 'Renouvellement', 'Débit théorique', 'Vitesse brute']
        .forEach(label => {
          const cell = document.createElement('th');
          cell.textContent = label;
          headerRow.append(cell);
        });
      head.append(headerRow);
      const body = document.createElement('tbody');
      summary.records.slice(-30).forEach((record, index, visibleRecords) => {
        const globalIndex = summary.records.length - visibleRecords.length + index;
        const previous = summary.records[globalIndex - 1];
        const elapsed = previous ? formatDuration(record.t - previous.t) : 'Première transition de la période';
        const values = [
          formatDate(record.t),
          elapsed,
          record.airChangesPerHour.toFixed(3) + ' vol/h',
          record.airflowM3h.toFixed(0) + ' m³/h',
          String(record.rawSpeed)
        ];
        const row = document.createElement('tr');
        values.forEach(value => {
          const cell = document.createElement('td');
          cell.textContent = value;
          row.append(cell);
        });
        body.append(row);
      });
      table.append(head, body);
      transitionTableContainer.append(table);
    } else {
      const empty = document.createElement('p');
      empty.className = 'status';
      empty.textContent = 'Aucune transition à détailler pour cette période.';
      transitionTableContainer.append(empty);
    }
  }
  return summary;
}



/**
 * Résume séparément le mode manuel sélectionné et le code de vitesse rapporté
 * par l'historique VMI+. Ces champs proviennent de colonnes distinctes.
 * Les lignes Bluetooth 0x01 ne fournissent pas le mode manuel.
 */
export function summarizeOperatingProfile(records, rangeDays = 30, now = Date.now(), selectedDate = null) {
  const cutoff = rangeDays > 0 ? now - rangeDays * 86400000 : -Infinity;
  const dayRange = selectedDate ? localDayBounds(selectedDate) : null;
  const dayStart = dayRange?.start ?? null;
  const dayEnd = dayRange?.end ?? null;
  const selected = (Array.isArray(records) ? records : []).filter(record =>
    record && Number.isFinite(record.t) &&
    (dayStart !== null ? record.t >= dayStart && record.t < dayEnd : record.t >= cutoff && record.t <= now)
  );
  const matrix = Array.from({ length: 3 }, (_, index) => ({
    mode: index + 1,
    total: 0,
    speeds: Object.fromEntries([0, 1, 2, 3, 4, 5].map(speed => [speed, 0])),
    debitCounts: Object.fromEntries([0, 1, 2, 3, 4, 5].map(speed => [speed, {}])),
    missingDebitCounts: Object.fromEntries([0, 1, 2, 3, 4, 5].map(speed => [speed, 0]))
  }));
  const speedCounts = Object.fromEntries([0, 1, 2, 3, 4, 5].map(speed => [speed, 0]));
  const modeCounts = { 1: 0, 2: 0, 3: 0 };
  let pairedCount = 0;
  let unclassifiedCount = 0;

  selected.forEach(record => {
    const mode = record.vmiModeRaw;
    const speed = record.vmiSpeedRaw;
    const validMode = Number.isInteger(mode) && mode >= 1 && mode <= 3;
    const validSpeed = Number.isInteger(speed) && speed >= 0 && speed <= 5;
    if (validMode) modeCounts[mode] += 1;
    if (validSpeed) speedCounts[speed] += 1;
    if (validMode && validSpeed) {
      pairedCount += 1;
      const group = matrix[mode - 1];
      group.total += 1;
      group.speeds[speed] += 1;
      if (Number.isFinite(record.debit) && record.debit >= 0) {
        const debitKey = String(record.debit);
        group.debitCounts[speed][debitKey] = (group.debitCounts[speed][debitKey] || 0) + 1;
      } else {
        group.missingDebitCounts[speed] += 1;
      }
    } else {
      unclassifiedCount += 1;
    }
  });

  return {
    sampleCount: selected.length,
    pairedCount,
    unclassifiedCount,
    modeCounts,
    speedCounts,
    matrix
  };
}

/** Affiche la matrice Mode manuel × Vitesse issue de l'historique VMI+. */
export function renderOperatingProfile(container, records, rangeDays = 30, now = Date.now(), selectedDate = null) {
  if (!container) return null;
  const summary = summarizeOperatingProfile(records, rangeDays, now, selectedDate);
  container.replaceChildren();

  const table = document.createElement('table');
  const head = document.createElement('thead');
  const header = document.createElement('tr');
  ['Mode manuel', 'Code 0 · débit', 'Vitesse 1 · débit', 'Vitesse 2 · débit', 'Vitesse 3 · débit', 'Vitesse 4 · débit', 'Vitesse 5 · débit', 'Total'].forEach(label => {
    const cell = document.createElement('th');
    cell.textContent = label;
    header.append(cell);
  });
  head.append(header);
  const body = document.createElement('tbody');
  summary.matrix.forEach(group => {
    const row = document.createElement('tr');
    const formatCell = speed => {
      const count = group.speeds[speed];
      if (!count) return '—';
      const distributions = Object.entries(group.debitCounts[speed])
        .sort((a, b) => Number(b[1]) - Number(a[1]) || Number(a[0]) - Number(b[0]))
        .map(([debit, occurrences]) => `${debit} m³/h × ${occurrences}`);
      const missing = group.missingDebitCounts[speed];
      if (missing) distributions.push(`débit absent × ${missing}`);
      return `n=${count} · ${distributions.join(' ; ')}`;
    };
    [`Mode ${group.mode}`, ...[0, 1, 2, 3, 4, 5].map(formatCell), String(group.total)]
      .forEach(value => {
        const cell = document.createElement('td');
        cell.textContent = value;
        row.append(cell);
      });
    body.append(row);
  });
  table.append(head, body);
  container.append(table);

  const counts = document.createElement('p');
  counts.className = 'note';
  counts.textContent = `Relevés avec mode et vitesse identifiables : ${summary.pairedCount} / ${summary.sampleCount}. Modes manuels observés : ${summary.modeCounts[1]} / ${summary.modeCounts[2]} / ${summary.modeCounts[3]} (modes 1 / 2 / 3). Codes vitesse observés : ${[1, 2, 3, 4, 5].map(speed => `${speed}: ${summary.speedCounts[speed]}`).join(' · ')}. Code 0 : ${summary.speedCounts[0]} relevé(s), conservé séparément. Lignes sans les deux champs valides : ${summary.unclassifiedCount}. Dans chaque cellule : n = nombre de relevés du couple mode/vitesse ; les débits sont les valeurs VMI+ réellement exportées, suivies de leur effectif. Les débits absents restent explicitement signalés.`;
  container.append(counts);

  const note = document.createElement('p');
  note.className = 'note';
  note.dataset.infoTooltip = 'true';
  note.textContent = 'Source : historique VMI+ (colonnes Mode, Vitesse et Debit distinctes). Le débit affiché est la valeur Debit du CSV, pas un débit recalculé depuis le Bluetooth. Une même vitesse peut présenter plusieurs débits dans les relevés ; la table conserve leur distribution et leurs effectifs. Le mode manuel est le réglage sélectionné par l’utilisateur ; le code vitesse décrit le niveau rapporté par la VMI. La trame Bluetooth 0x01 ne transmet pas le mode manuel.';
  container.append(note);
  return summary;
}
