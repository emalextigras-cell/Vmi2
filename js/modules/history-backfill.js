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
