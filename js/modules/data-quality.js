/** @typedef {import('../types/vmi-types.js').VmiRecord} VmiRecord */
/** @typedef {import('../types/vmi-types.js').TransientSpikeSummary} TransientSpikeSummary */
/** @typedef {import('../types/vmi-types.js').DataQualitySummary} DataQualitySummary */
/** @typedef {import('../types/vmi-types.js').UnknownRecord} UnknownRecord */
/** @typedef {import('../types/vmi-types.js').AnalysisOptions} AnalysisOptions */

/** Contrôle de plausibilité des mesures, sans modifier les valeurs reçues de la VMI+. */

/**
 * isPlausibleHumidity — contrat d'entrée/sortie documenté pour l'analyse statique de l'IDE.
 * @param {number} value Paramètre value.
 * @returns {boolean} Résultat de isPlausibleHumidity.
 */
export const isPlausibleHumidity = value =>
  !Number.isFinite(value) || (value >= 0 && value <= 100);

/**
 * isPlausibleTemperature — contrat d'entrée/sortie documenté pour l'analyse statique de l'IDE.
 * @param {number} value Paramètre value.
 * @returns {boolean} Résultat de isPlausibleTemperature.
 */
export const isPlausibleTemperature = value =>
  !Number.isFinite(value) || (value >= -30 && value <= 70);

/**
 * Détecte une trame de remplacement probable : les trois sondes renvoient
 * simultanément exactement 20 °C et 50 %. Les valeurs brutes restent conservées.
 */
/**
 * isPlaceholderSensorRecord — contrat d'entrée/sortie documenté pour l'analyse statique de l'IDE.
 * @param {unknown} record Paramètre record.
 * @returns {boolean} Résultat de isPlaceholderSensorRecord.
 */
export function isPlaceholderSensorRecord(record) {
  if (!record || typeof record !== 'object') return false;
  const row = /** @type {Record<string, unknown>} */ (record);
  return row.st === 20 && row.sh === 50 &&
    row.t1 === 20 && row.h1 === 50 &&
    row.te === 20 && row.he === 50;
}


/** @type {Array<{key:'st'|'te'|'tExt'|'t1'|'sh'|'he'|'h1',label:string,type:'humidity'|'temperature',spike:number,stable:number}>} */
const TRANSIENT_SPIKE_FIELDS = [
  { key: 'st', label: 'Température salon', type: 'temperature', spike: 12, stable: 3 },
  { key: 'te', label: 'Température air entrant', type: 'temperature', spike: 12, stable: 3 },
  { key: 'tExt', label: 'Température extérieure VMI+', type: 'temperature', spike: 12, stable: 3 },
  { key: 't1', label: 'Température sonde résistances', type: 'temperature', spike: 12, stable: 3 },
  { key: 'sh', label: 'Humidité salon', type: 'humidity', spike: 30, stable: 8 },
  { key: 'he', label: 'Humidité air entrant', type: 'humidity', spike: 30, stable: 8 },
  { key: 'h1', label: 'Humidité sonde résistances', type: 'humidity', spike: 30, stable: 8 }
];

/**
 * Repère les pics isolés qui reviennent près du niveau initial.
 * Ce sont des événements à vérifier, jamais une preuve de panne de capteur.
 * Les deux intervalles voisins doivent être datés et <= maxGapMinutes.
 */
/** Repère les pics isolés sur les sondes, sans conclure à une panne.
 * @param {VmiRecord[]} records Historique horodaté.
 * @param {{maxGapMinutes?: number}} [options] Écart maximal entre relevés voisins.
 * @returns {TransientSpikeSummary} Pics détectés et seuils utilisés.
 */
export function detectTransientSensorSpikes(records, options = {}) {
  const maxGapMinutes = options?.maxGapMinutes ?? 30;
  if (!Number.isFinite(maxGapMinutes) || maxGapMinutes < 0) {
    throw new RangeError('maxGapMinutes doit être un nombre fini positif ou nul');
  }
  const maxGapMs = maxGapMinutes * 60 * 1000;
  if (!Number.isFinite(maxGapMs)) {
    throw new RangeError('maxGapMinutes dépasse la plage exploitable');
  }
  const rows = (Array.isArray(records) ? records : [])
    .filter(row => Number.isFinite(row?.t) && Number.isFinite(new Date(row.t).getTime()))
    .slice()
    .sort((a, b) => a.t - b.t);
  const candidates = [];
  for (const field of TRANSIENT_SPIKE_FIELDS) {
    // Regroupe les mesures par horodatage : les doublons identiques ne
    // doivent pas créer un intervalle nul, les valeurs contradictoires
    // rendent ce point temporel ambigu et sont exclues de cette détection.
    const byTimestamp = new Map();
    for (const row of rows) {
      if (!Number.isFinite(row?.[field.key])) continue;
      const values = byTimestamp.get(row.t) || new Set();
      values.add(row[field.key]);
      byTimestamp.set(row.t, values);
    }
    const seenTimestamps = new Set();
    const fieldRows = [];
    for (const row of rows) {
      const values = byTimestamp.get(row.t);
      if (!Number.isFinite(row?.[field.key]) || values?.size !== 1 || seenTimestamps.has(row.t)) continue;
      seenTimestamps.add(row.t);
      fieldRows.push(row);
    }
    for (let index = 1; index < fieldRows.length - 1; index++) {
      const before = fieldRows[index - 1], current = fieldRows[index], after = fieldRows[index + 1];
      const a = before[field.key], b = current[field.key], c = after[field.key];
      if (typeof a !== 'number' || typeof b !== 'number' || typeof c !== 'number' ||
          !Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c)) continue;
      const plausible = field.type === 'humidity'
        ? [a, b, c].every(isPlausibleHumidity)
        : [a, b, c].every(isPlausibleTemperature);
      if (!plausible) continue;
      const gapBefore = current.t - before.t;
      const gapAfter = after.t - current.t;
      if (gapBefore <= 0 || gapAfter <= 0 || gapBefore > maxGapMs || gapAfter > maxGapMs) continue;
      const neighborsDifference = Math.abs(a - c);
      const spikeFromNeighbors = Math.min(Math.abs(b - a), Math.abs(b - c));
      const sameDirection = (b - a) * (b - c) > 0;
      if (!sameDirection || neighborsDifference > field.stable || spikeFromNeighbors < field.spike) continue;
      candidates.push({
        key: field.key, label: field.label, timestamp: current.t, value: b,
        previousValue: a, nextValue: c,
        unit: /** @type {'%'|'°C'} */ (field.type === 'humidity' ? '%' : '°C'),
        deviation: spikeFromNeighbors,
        gapBeforeMinutes: gapBefore / 60000, gapAfterMinutes: gapAfter / 60000
      });
    }
  }
  return {
    count: candidates.length,
    recordCount: new Set(candidates.map(candidate => candidate.timestamp)).size,
    candidates, maxGapMinutes,
    thresholds: { temperatureSpike: 12, temperatureNeighborDifference: 3,
      humiditySpike: 30, humidityNeighborDifference: 8 }
  };
}

/** @type {Array<{key:'sh'|'h1'|'he'|'st'|'tExt'|'t1'|'te',label:string,type:'humidity'|'temperature'}>} */
const FIELDS = [
  { key: 'sh', label: 'Humidité salon', type: 'humidity' },
  { key: 'h1', label: 'Humidité sonde résistances', type: 'humidity' },
  { key: 'he', label: 'Humidité air entrant', type: 'humidity' },
  { key: 'st', label: 'Température salon', type: 'temperature' },
  { key: 'tExt', label: 'Température extérieure VMI+', type: 'temperature' },
  { key: 't1', label: 'Température sonde résistances', type: 'temperature' },
  { key: 'te', label: 'Température air entrant', type: 'temperature' }
];

/** Résume la complétude et la plausibilité des mesures reçues.
 * @param {VmiRecord[]} records Relevés à contrôler.
 * @returns {DataQualitySummary} Couverture, anomalies et pics transitoires.
 */
export function summarizeDataQuality(records) {
  const rows = Array.isArray(records) ? records : [];
  const placeholderRows = new Set(rows.filter(isPlaceholderSensorRecord));
  const fieldCoverage = FIELDS.map(field => {
    let present = 0, invalid = 0, placeholderValid = 0;
    for (const row of rows) {
      const value = row?.[field.key];
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      present++;
      const valid = field.type === 'humidity'
        ? isPlausibleHumidity(value)
        : isPlausibleTemperature(value);
      if (!valid) invalid++;
      else if (placeholderRows.has(row)) placeholderValid++;
    }
    const valid = present - invalid;
    const usableValid = valid - placeholderValid;
    return {
      ...field,
      presentCount: present,
      missingCount: rows.length - present,
      invalidCount: invalid,
      validCount: valid,
      placeholderCount: placeholderValid,
      usableValidCount: usableValid,
      coveragePercent: rows.length ? valid / rows.length * 100 : 0,
      usableCoveragePercent: rows.length ? usableValid / rows.length * 100 : 0
    };
  });
  const fields = fieldCoverage
    .filter(field => field.invalidCount > 0)
    .map(field => ({ ...field, count: field.invalidCount }));
  const affected = new Set();
  const invalidAffected = new Set();
  let placeholderRecords = 0;
  rows.forEach((row, index) => {
    if (isPlaceholderSensorRecord(row)) { affected.add(index); placeholderRecords++; }
    for (const field of FIELDS) {
      const value = row?.[field.key];
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      const valid = field.type === 'humidity'
        ? isPlausibleHumidity(value)
        : isPlausibleTemperature(value);
      if (!valid) { affected.add(index); invalidAffected.add(index); break; }
    }
  });
  // Une trame de remplacement ne doit pas créer de faux pic entre deux relevés réels.
  const transientSpikes = detectTransientSensorSpikes(rows.filter(row => !isPlaceholderSensorRecord(row)));
  const coreKeys = ['sh', 'st', 'he', 'te'];
  const presentHygrometricRecords = rows.filter(row =>
    coreKeys.every(key => Number.isFinite(row?.[key]))
  ).length;
  // Les paires exploitables excluent les trames de remplacement, mais celles-ci
  // ne sont pas des mesures absentes : les deux compteurs restent distincts.
  const hygrometricSpikeTimestamps = new Set(transientSpikes.candidates
    .filter(candidate => coreKeys.includes(candidate.key))
    .map(candidate => candidate.timestamp));
  const completeHygrometricRecords = rows.filter(row =>
    !isPlaceholderSensorRecord(row) &&
    !hygrometricSpikeTimestamps.has(row.t) &&
    Number.isFinite(row?.sh) && isPlausibleHumidity(row.sh) &&
    Number.isFinite(row?.he) && isPlausibleHumidity(row.he) &&
    Number.isFinite(row?.st) && isPlausibleTemperature(row.st) &&
    Number.isFinite(row?.te) && isPlausibleTemperature(row.te)
  ).length;
  const incompleteHygrometricRecords = rows.length - presentHygrometricRecords;
  const fixedRecords = rows.filter(row => row?.fixed === true).length;
  return {
    total: rows.length,
    affectedRecords: affected.size,
    invalidRecords: affected.size,
    invalidValueRecords: invalidAffected.size,
    placeholderRecords,
    fixedRecords,
    fields,
    fieldCoverage,
    coreSensorKeys: coreKeys,
    presentHygrometricRecords,
    completeHygrometricRecords,
    incompleteHygrometricRecords,
    hygrometricCoveragePercent: rows.length ? completeHygrometricRecords / rows.length * 100 : 0,
    hasAnomalies: affected.size > 0,
    transientSpikes
  };
}


/**
 * Construit un résumé lisible sans confondre mesures absentes et trames de remplacement.
 * @param {DataQualitySummary} quality Résultat de summarizeDataQuality.
 * @param {{formatNumber?:(value:number)=>string,formatTimestamp?:(timestamp:number)=>string}} [options] Formateurs d'affichage.
 * @returns {{text:string,details:string[],hasWarnings:boolean}} Texte, détails ligne par ligne et état visuel du contrôle qualité.
 */
export function buildDataQualityMessage(quality, options = {}) {
  const formatNumber = options.formatNumber ?? (value => String(value));
  const formatTimestamp = options.formatTimestamp ?? (timestamp => new Date(timestamp).toLocaleString('fr-FR'));
  if (!quality.total) {
    return { text: 'Aucun relevé historique dans la période sélectionnée.', details: ['Aucun relevé historique dans la période sélectionnée.'], hasWarnings: false };
  }

  const coreMissing = quality.fieldCoverage
    .filter(field => quality.coreSensorKeys.includes(String(field.key)) && Number(field.missingCount) > 0)
    .map(field => field.label + ' : ' + field.missingCount);
  const additionalMissing = quality.fieldCoverage
    .filter(field => !quality.coreSensorKeys.includes(String(field.key)) && Number(field.missingCount) > 0)
    .map(field => field.label + ' : ' + field.missingCount);
  const invalidDetails = quality.fields.map(field => field.label + ' : ' + field.invalidCount);
  const parts = [
    quality.total + ' relevé(s) contrôlé(s).',
    'Mesures hygrométriques cœur présentes : ' + quality.presentHygrometricRecords + '/' + quality.total + '.'
  ];

  if (quality.incompleteHygrometricRecords > 0) {
    parts.push('Mesures cœur absentes : ' + quality.incompleteHygrometricRecords +
      (coreMissing.length ? ' (' + coreMissing.join(' · ') + ')' : '') + '.');
  } else {
    parts.push('Aucune mesure hygrométrique cœur manquante.');
  }
  if (additionalMissing.length) {
    parts.push('Autres sondes absentes : ' + additionalMissing.join(' · ') + '.');
  }
  if (quality.placeholderRecords > 0) {
    parts.push(quality.placeholderRecords + ' trame(s) de remplacement 20 °C / 50 % exclue(s) des analyses hygrométriques.');
  }
  parts.push('Paires hygrométriques exploitables : ' + quality.completeHygrometricRecords + '/' +
    quality.total + ' (' + formatNumber(quality.hygrometricCoveragePercent) + ' %).');

  if (quality.invalidValueRecords > 0) {
    parts.push(quality.invalidValueRecords + ' relevé(s) avec valeur(s) physiquement hors plage (' +
      invalidDetails.join(' · ') + '). Les données brutes sont conservées ; les calculs concernés les écartent.');
  } else {
    parts.push('Aucune valeur physiquement hors plage détectée sur les capteurs contrôlés.');
  }

  if (quality.transientSpikes.count > 0) {
    const examples = quality.transientSpikes.candidates.slice(0, 5).map(item =>
      item.label + ' (' + formatNumber(item.value) + ' ' + item.unit + ', ' +
      formatTimestamp(item.timestamp) + ')'
    );
    parts.push(quality.transientSpikes.count + ' mesure(s) candidate(s) de pic isolé sur ' +
      quality.transientSpikes.recordCount + ' relevé(s) distinct(s) à vérifier : ' +
      examples.join(' · ') + '. Un pic est un indice, pas une preuve de panne.');
  } else {
    parts.push('Aucun pic isolé répondant aux critères temporels n’a été détecté.');
  }
  if (quality.fixedRecords > 0) {
    parts.push(quality.fixedRecords + ' date(s) corrigée(s) dans cette période.');
  }

  return {
    text: parts.join(' '),
    details: parts,
    hasWarnings: quality.incompleteHygrometricRecords > 0 || quality.placeholderRecords > 0 ||
      quality.invalidValueRecords > 0 || quality.transientSpikes.count > 0
  };
}
