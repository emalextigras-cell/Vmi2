

/** Temporisation du téléchargement de l'historique VMI. */
export function armDownloadTimeout(download, finishDownload, delay = 20000) {
  clearTimeout(download.timeout);
  download.timeout = setTimeout(() => {
    if (download.on) finishDownload(false, true);
  }, delay);
}


/**
 * Renvoie le dernier relevé reçu qui porte un compteur de jours exploitable.
 * L'ordre du flux BLE est la référence : ne pas prendre le maximum, car le
 * compteur peut avoir été remis à zéro entre deux lignes.
 * @param {Array<{d?:number}>} records Lignes dans l'ordre de réception.
 * @returns {{d?:number}|null} Dernier relevé avec compteur entier fini.
 */
export function findNewestCounterRecord(records) {
  if (!Array.isArray(records)) return null;
  for (let index = records.length - 1; index >= 0; index--) {
    const record = records[index];
    if (record && Number.isFinite(record.d) && Number.isInteger(record.d) && record.d >= 0) {
      return record;
    }
  }
  return null;
}

/** Construit les signatures utilisées pour reprendre un téléchargement historique.
 * Les relevés partiels restent connus pour éviter les doublons, mais sont suivis
 * séparément afin qu'une nouvelle réception complète puisse les confirmer.
 * @param {Array<{rk?:string,d?:number,syncPartial?:boolean}>} records Historique admissible.
 * @returns {{sigs:Set<string>,knownSigs:Set<string>,partialSigs:Set<string>,seenSigs:Set<string>,bootstrap:boolean}}
 */
export function createHistoryDownloadContext(records) {
  const usableRecords = (Array.isArray(records) ? records : []).filter(record =>
    record && record.rk && Number.isFinite(record.d)
  );
  const signatureOf = record => record.rk + '|' + record.d;
  const sigs = new Set(usableRecords.filter(record => record.syncPartial !== true).map(signatureOf));
  const knownSigs = new Set(usableRecords.map(signatureOf));
  const partialSigs = new Set(usableRecords.filter(record => record.syncPartial === true).map(signatureOf));
  return {
    sigs,
    knownSigs,
    partialSigs,
    seenSigs: new Set(),
    bootstrap: sigs.size === 0
  };
}

/**
 * Classe une ligne reçue pendant une synchronisation d'historique.
 * Les lignes partielles connues sont recollectées ; les lignes complètes connues
 * sont ignorées. En bootstrap, aucune ligne locale ne coupe le flux ; hors bootstrap,
 * une borne complète arrête le téléchargement.
 * @param {string} signature Signature stable rk|d.
 * @param {{
 *  baselineSignatures: Set<string>,
 *  knownSignatures: Set<string>,
 *  partialSignatures?: Set<string>,
 *  seenSignatures: Set<string>,
 *  bootstrap?: boolean
 * }} options Ensembles de signatures de la synchronisation.
 * @returns {'cut'|'skip'|'collect'} Décision de traitement.
 */
export function classifyHistoryDownloadRow(signature, options) {
  const key = String(signature ?? '');
  if (!key) return 'skip';
  if (options.seenSignatures.has(key)) return 'skip';
  if (!options.bootstrap && options.baselineSignatures.has(key)) return 'cut';
  if (options.partialSignatures?.has(key)) {
    options.seenSignatures.add(key);
    return 'collect';
  }
  if (options.knownSignatures.has(key)) return 'skip';
  options.seenSignatures.add(key);
  return 'collect';
}

/** Compteurs explicites du parcours de parsing d'un téléchargement historique. */
/** @type {Record<string,string>} */
const HISTORY_DOWNLOAD_DIAGNOSTIC_EVENTS = Object.freeze({
  line: 'linesSeen', header: 'headerLines', valid: 'validRows', invalid: 'invalidRows',
  skipped: 'skippedRows', cut: 'cutRows', collected: 'collectedRows', parseFailure: 'parseFailures'
});

/** @returns {Record<string,number>} Compteurs indépendants d'une session. */
export function createHistoryDownloadDiagnostics() {
  return Object.fromEntries(Object.values(HISTORY_DOWNLOAD_DIAGNOSTIC_EVENTS).map(key => [key, 0]));
}

/** @param {Record<string,number>} diagnostics @param {string} event */
export function recordHistoryDownloadEvent(diagnostics, event) {
  const key = HISTORY_DOWNLOAD_DIAGNOSTIC_EVENTS[event];
  if (!diagnostics || !key) return;
  diagnostics[key] = Number.isSafeInteger(diagnostics[key]) && diagnostics[key] >= 0 ? diagnostics[key] + 1 : 1;
}

/** Résumé lisible des lignes effectivement passées au parseur. */
export function formatHistoryDownloadDiagnostics(diagnostics) {
  const values = diagnostics || {};
  const count = key => Number.isSafeInteger(values[key]) ? values[key] : 0;
  return [
    `lignes examinées ${count('linesSeen')}`, `en-têtes ${count('headerLines')}`,
    `valides ${count('validRows')}`, `rejetées ${count('invalidRows')}`,
    `ignorées ${count('skippedRows')}`, `borne ${count('cutRows')}`,
    `collectées ${count('collectedRows')}`, `échecs de décodage ${count('parseFailures')}`
  ].join(' · ');
}
