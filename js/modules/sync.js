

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
 * En bootstrap, les lignes déjà persistées (partielles ou non) sont ignorées,
 * mais elles ne coupent jamais le flux : seules les lignes inconnues sont ajoutées.
 * Les lignes partielles déjà connues sont collectées à nouveau pour pouvoir être
 * confirmées par un transfert complet. Les lignes complètes connues restent ignorées
 * et une borne complète arrête le téléchargement.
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
