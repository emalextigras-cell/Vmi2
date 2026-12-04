

/** Temporisation du téléchargement de l'historique VMI. */
export function armDownloadTimeout(download, finishDownload, delay = 20000) {
  clearTimeout(download.timeout);
  download.timeout = setTimeout(() => {
    if (download.on) finishDownload(false, true);
  }, delay);
}

/** Traduit le motif technique de fin du téléchargement en libellé explicite. */
export function formatHistoryDownloadStopReason(reason) {
  const labels = {
    timeout: 'pause de 20 s sans fragment historique accepté',
    'time-limit': 'durée maximale atteinte',
    'row-limit': 'plafond de lignes atteint',
    'integrity-gap': 'lacune de trames',
    'invalid-row': 'ligne historique invalide',
    disconnected: 'déconnexion Bluetooth',
    interrupted: 'interruption du transfert',
    cancelled: 'annulation',
    complete: 'transfert terminé',
    completed: 'fenêtre historique couverte',
    'known-boundary': 'borne historique connue',
    incomplete: 'arrêt incomplet'
  };
  return labels[reason] || (reason ? String(reason) : 'motif non renseigné');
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
    `structurellement valides ${count('validRows')}`, `rejetées ${count('invalidRows')}`,
    `ignorées ${count('skippedRows')}`, `borne ${count('cutRows')}`,
    `collectées ${count('collectedRows')}`, `échecs de décodage ${count('parseFailures')}`
  ].join(' · ');
}


/**
 * Traite une ligne de flux historique et met à jour son diagnostic.
 * Les dépendances liées au décodage et à l'interface sont injectées pour tester
 * exactement le même chemin que celui utilisé par le gestionnaire BLE.
 * @param {string} line Ligne CSV reconstruite depuis le flux Bluetooth.
 * @param {Record<string, any>} download État de la session de téléchargement.
 * @param {Record<string, Function>} handlers Fonctions de validation, décodage et effets de bord.
 * @returns {'ignored'|'header'|'invalid'|'cut'|'skipped'|'collected'|'stopped'}
 */
export function processHistoryDownloadLine(line, download, handlers) {
  if (!download?.on || download.reachedCut) return 'ignored';
  recordHistoryDownloadEvent(download.diagnostics, 'line');
  if (!download.dataStarted) {
    if (String(line).trimStart().startsWith('Date;Event;')) {
      download.dataStarted = true;
      recordHistoryDownloadEvent(download.diagnostics, 'header');
    }
    return 'header';
  }

  const validation = handlers.validateRow(line);
  if (!validation.valid) {
    download.invalidRows = (download.invalidRows || 0) + 1;
    recordHistoryDownloadEvent(download.diagnostics, 'invalid');
    handlers.onRejected?.(validation.reason || 'motif non précisé', line);
    return 'invalid';
  }

  recordHistoryDownloadEvent(download.diagnostics, 'valid');
  const fields = validation.fields;
  const parsedDate = handlers.parseDate(fields[0]);
  if (!parsedDate) {
    download.invalidRows = (download.invalidRows || 0) + 1;
    recordHistoryDownloadEvent(download.diagnostics, 'invalid');
    recordHistoryDownloadEvent(download.diagnostics, 'parseFailure');
    return 'invalid';
  }

  const signature = parsedDate.rk + '|' + handlers.counter(fields[11]);
  let decision;
  if (download.mode === 'backfill') {
    const result = handlers.classifyBackfill({ rk: parsedDate.rk, d: handlers.counter(fields[11]) });
    decision = typeof result === 'string' ? result : result.decision;
    if (decision === 'stop') {
      download.stopReason = (typeof result === 'object' && result.stopReason) || download.stopReason;
      handlers.onStop?.();
      return 'stopped';
    }
  } else {
    decision = handlers.classifyIncremental(signature);
    if (decision === 'cut') {
      recordHistoryDownloadEvent(download.diagnostics, 'cut');
      download.stopReason = 'known-boundary';
      download.reachedCut = true;
      return 'cut';
    }
  }

  if (decision === 'skip') {
    recordHistoryDownloadEvent(download.diagnostics, 'skipped');
    return 'skipped';
  }

  const record = handlers.parseRecord(fields);
  if (record) {
    download.rows.push(record);
    recordHistoryDownloadEvent(download.diagnostics, 'collected');
    handlers.onCollected?.({
      record,
      rawDate: parsedDate.rk,
      counter: handlers.counter(fields[11])
    });
  } else {
    download.invalidRows = (download.invalidRows || 0) + 1;
    recordHistoryDownloadEvent(download.diagnostics, 'invalid');
    recordHistoryDownloadEvent(download.diagnostics, 'parseFailure');
    return 'invalid';
  }

  if (download.mode === 'backfill') {
    const stopReason = handlers.getBackfillStopReason?.();
    if (stopReason) {
      download.stopReason = stopReason;
      handlers.onStop?.();
    }
  }
  return 'collected';
}
