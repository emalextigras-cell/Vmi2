/**
 * Cœur pur du rattrapage historique manuel.
 *
 * Ce module ne démarre aucun transfert BLE et n'est pas appelé par la
 * synchronisation automatique. L'appelant doit fournir explicitement une
 * fenêtre, un plafond de lignes et une durée maximale.
 */

/**
 * @typedef {'collect'|'skip'|'stop'} BackfillDecision
 * @typedef {'row-limit'|'time-limit'|'completed'|'disconnected'|'integrity-gap'|'invalid-row'|'cancelled'} BackfillStopReason
 */

/** @param {unknown} value @returns {value is number} */
function isFiniteTimestamp(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/** @param {{rk?:unknown,d?:unknown}|null|undefined} record */
function signatureOf(record) {
  if (!record || typeof record.rk !== 'string' || !record.rk.trim() ||
      typeof record.d !== 'number' || !Number.isFinite(record.d)) return null;
  return record.rk + '|' + record.d;
}

/**
 * Crée une session de collecte bornée. Aucun plafond par défaut n'est choisi :
 * l'appelant doit fournir des limites mesurées et validées pour le transfert.
 *
 * @param {{
 *   records?:Array<{rk?:string,d?:number,syncPartial?:boolean}>,
 *   fromTimestamp:number,
 *   toTimestamp:number,
 *   maxRows:number,
 *   maxDurationMs:number,
 *   startedAt:number
 * }} options
 */
export function createHistoryBackfillSession(options) {
  const {
    records = [], fromTimestamp, toTimestamp, maxRows, maxDurationMs, startedAt
  } = options || {};

  if (!isFiniteTimestamp(fromTimestamp) || !isFiniteTimestamp(toTimestamp) ||
      fromTimestamp > toTimestamp) {
    throw new TypeError('La fenêtre historique doit contenir deux horodatages valides et ordonnés.');
  }
  if (!Number.isSafeInteger(maxRows) || maxRows < 1) {
    throw new TypeError('Le plafond de relevés doit être un entier strictement positif.');
  }
  if (!Number.isSafeInteger(maxDurationMs) || maxDurationMs < 1) {
    throw new TypeError('La durée maximale doit être un entier strictement positif en millisecondes.');
  }
  if (!isFiniteTimestamp(startedAt) || !Number.isFinite(startedAt + maxDurationMs)) {
    throw new TypeError('L’instant de démarrage ou la deadline de la session est invalide.');
  }

  const knownComplete = new Set();
  for (const record of Array.isArray(records) ? records : []) {
    const signature = signatureOf(record);
    if (signature && record.syncPartial !== true) knownComplete.add(signature);
  }

  const seen = new Set();
  let reservedRows = 0;
  let stopReason = null;
  const deadline = startedAt + maxDurationMs;

  return {
    /** @param {{rk?:string,d?:number}|null|undefined} record @param {number} now */
    classify(record, now) {
      if (stopReason) return 'stop';
      if (!isFiniteTimestamp(now)) throw new TypeError('Horloge de contrôle invalide.');
      if (now >= deadline) {
        stopReason = 'time-limit';
        return 'stop';
      }
      if (reservedRows >= maxRows) {
        stopReason = 'row-limit';
        return 'stop';
      }
      const signature = signatureOf(record);
      if (!signature || seen.has(signature) || knownComplete.has(signature)) return 'skip';
      seen.add(signature);
      reservedRows++;
      if (reservedRows >= maxRows) stopReason = 'row-limit';
      return 'collect';
    },

    /** Termine explicitement la session sans assimiler une interruption à un succès. */
    finish(reason, evidence = {}) {
      const allowed = ['completed', 'disconnected', 'integrity-gap', 'invalid-row', 'cancelled'];
      if (!allowed.includes(reason)) throw new TypeError('Motif de fin de rattrapage non reconnu.');
      if (reason === 'completed' && evidence.windowCovered !== true) {
        throw new TypeError('La fenêtre demandée doit être explicitement confirmée comme couverte.');
      }
      if (!stopReason) stopReason = reason;
      return stopReason;
    },

    /** État de contrôle, sans données personnelles ni mutation de l'historique. */
    snapshot() {
      return {
        fromTimestamp,
        toTimestamp,
        maxRows,
        maxDurationMs,
        startedAt,
        deadline,
        reservedRows,
        stopReason,
        complete: stopReason === 'completed'
      };
    }
  };
}

/**
 * Filtre les relevés sur leur horodatage corrigé, après passage dans le pipeline
 * de correction d'horloge. Les dates absentes restent explicitement séparées.
 *
 * @template T
 * @param {T[]} records
 * @param {{fromTimestamp:number,toTimestamp:number}} window
 * @returns {{inRange:T[],outsideRange:T[],undated:T[]}}
 */
export function selectHistoryBackfillWindow(records, window) {
  if (!Array.isArray(records)) throw new TypeError('La liste des relevés est invalide.');
  const { fromTimestamp, toTimestamp } = window || {};
  if (!isFiniteTimestamp(fromTimestamp) || !isFiniteTimestamp(toTimestamp) ||
      fromTimestamp > toTimestamp) {
    throw new TypeError('La fenêtre historique est invalide.');
  }

  const inRange = [];
  const outsideRange = [];
  const undated = [];
  for (const record of records) {
    const timestamp = record && typeof record === 'object'
      ? /** @type {{t?:unknown}} */ (record).t
      : undefined;
    if (!isFiniteTimestamp(timestamp)) {
      undated.push(record);
    } else if (timestamp >= fromTimestamp && timestamp <= toTimestamp) {
      inRange.push(record);
    } else {
      outsideRange.push(record);
    }
  }
  return { inRange, outsideRange, undated };
}


/**
 * Produit un diagnostic minimal par candidat après correction d'horloge.
 * Les références d'objet servent uniquement à relier le résultat du pipeline ;
 * elles ne sont jamais renvoyées ni persistées.
 *
 * @param {Array<{record:{rk?:string,d?:number,t?:number,fixed?:boolean,factoryTest?:boolean},rawDate:string,counter:number}>} candidates
 * @param {{
 *   discardedRecords?:Array<{rk?:string,d?:number,t?:number,fixed?:boolean,factoryTest?:boolean}>,
 *   windowExcludedRecords?:Array<{rk?:string,d?:number,t?:number,fixed?:boolean,factoryTest?:boolean}>,
 *   selectedRecords?:Array<{rk?:string,d?:number,t?:number,fixed?:boolean,factoryTest?:boolean}>,
 *   importableRecords?:Array<{rk?:string,d?:number,t?:number,fixed?:boolean,factoryTest?:boolean}>,
 *   conflictingRecords?:Array<{rk?:string,d?:number,t?:number,fixed?:boolean,factoryTest?:boolean}>,
 *   factoryTestRecords?:Array<{rk?:string,d?:number,t?:number,fixed?:boolean,factoryTest?:boolean}>
 * }} outcomes
 * @returns {Array<{rawDate:string,counter:number|null,correctedTimestamp:number|null,fixed:boolean,outcome:string}>}
 */
export function buildHistoryBackfillCandidateDiagnostics(candidates, outcomes = {}) {
  const asSet = value => new Set(Array.isArray(value) ? value : []);
  const discarded = asSet(outcomes.discardedRecords);
  const windowExcluded = asSet(outcomes.windowExcludedRecords);
  const selected = asSet(outcomes.selectedRecords);
  const importable = asSet(outcomes.importableRecords);
  const conflicting = asSet(outcomes.conflictingRecords);
  const factoryKeys = new Set((Array.isArray(outcomes.factoryTestRecords) ? outcomes.factoryTestRecords : [])
    .map(record => `${record?.rk ?? ''}|${record?.d ?? ''}|${record?.t ?? ''}`));
  const factoryKey = record => `${record?.rk ?? ''}|${record?.d ?? ''}|${record?.t ?? ''}`;

  return (Array.isArray(candidates) ? candidates : []).map(candidate => {
    const record = candidate?.record;
    let outcome = 'unclassified';
    if (record?.factoryTest === true || factoryKeys.has(factoryKey(record))) outcome = 'factory-test';
    else if (discarded.has(record)) outcome = 'discarded';
    else if (windowExcluded.has(record)) outcome = Number.isFinite(record?.t) ? 'outside-window' : 'undated';
    else if (conflicting.has(record)) outcome = 'conflict';
    else if (importable.has(record)) outcome = 'eligible';
    else if (selected.has(record)) outcome = 'retained';

    return {
      rawDate: typeof candidate?.rawDate === 'string' ? candidate.rawDate.slice(0, 40) : '',
      counter: Number.isFinite(candidate?.counter) ? candidate.counter : null,
      correctedTimestamp: Number.isFinite(record?.t) ? record.t : null,
      fixed: record?.fixed === true,
      outcome
    };
  });
}


/**
 * Relie chaque candidat Bluetooth à l'objet qui entre réellement dans ingest().
 * Les deux tableaux sont alimentés dans le même ordre : onCollected intervient
 * juste après rows.push(), puis markHistoryRows() conserve cet ordre en clonant.
 * En cas de désalignement, ne pas produire de diagnostics potentiellement faux.
 *
 * @param {Array<{record:object,rawDate:string,counter:number}>} candidates
 * @param {Array<object>} records
 * @returns {Array<{record:object,rawDate:string,counter:number}>}
 */
export function bindHistoryBackfillCandidateRecords(candidates, records) {
  if (!Array.isArray(candidates) || !Array.isArray(records) || candidates.length !== records.length) {
    return [];
  }
  return candidates.map((candidate, index) => ({
    ...candidate,
    record: records[index]
  }));
}
