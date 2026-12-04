/** @typedef {{id:string,sha256:string,fileName:string,mimeType:string,size:number,lastModified:number|null,format:string,importedAt:string,lastImportedAt:string,importCount:number}} SourceArchiveIndexEntry */

import { saveSourceArchive } from './source-archive.js';

const sourceImportQueues = new WeakMap();

/**
 * Sérialise un import source complet avec les restaurations de sauvegarde.
 * Le verrou couvre l'archivage ET l'intégration de l'historique.
 * @template T
 * @param {object} store Instance de stockage utilisée par l'import ou la restauration.
 * @param {() => Promise<T>} operation Opération exclusive.
 * @returns {Promise<T>} Résultat de l'opération.
 */
export function enqueueSourceImportOperation(store, operation) {
  if (!store || typeof store !== 'object') throw new TypeError('Un stockage source est obligatoire.');
  if (typeof operation !== 'function') throw new TypeError('Une opération source est obligatoire.');
  const previous = sourceImportQueues.get(store) || Promise.resolve();
  const current = previous.then(operation);
  sourceImportQueues.set(store, current.catch(() => {}));
  return current;
}

/**
 * Erreur de traitement après archivage : l'original est conservé et son identité
 * est jointe à l'erreur pour que l'interface puisse l'indiquer.
 */
export class SourceImportError extends Error {
  /**
   * @param {unknown} cause Erreur survenue pendant le traitement ou l'import.
   * @param {SourceArchiveIndexEntry} archive Métadonnées de l'archive source déjà enregistrée.
   */
  constructor(cause, archive) {
    const message = cause instanceof Error ? cause.message : String(cause ?? 'Erreur inconnue pendant l’import.');
    super(message);
    /** @type {unknown} */ (this.originalError = cause);
    this.name = 'SourceImportError';
    this.archive = archive;
  }
}

/**
 * Archive le fichier original avant de lancer son traitement.
 * Si l'archivage échoue, le callback n'est jamais exécuté.
 * Si le traitement échoue, l'archive reste disponible et l'erreur l'identifie.
 *
 * @template T
 * @param {File} file Fichier VMI+ CSV/XLS/XLSX.
 * @param {{get:(key:IDBValidKey)=>Promise<unknown>,setMany:(entries:Array<[IDBValidKey,unknown]>)=>Promise<void>}} store Stockage IndexedDB.
 * @param {(file:File,archive:SourceArchiveIndexEntry)=>Promise<T>} importFile Traitement et intégration des relevés normalisés.
 * @param {{importedAt?:string,cryptoProvider?:Crypto}} [options] Options d'archivage.
 * @returns {Promise<{archive:{id:string,key:string,duplicate:boolean,metadata:SourceArchiveIndexEntry},result:T}>} Archive et résultat du traitement.
 */
export async function archiveAndImportSource(file, store, importFile, options = {}) {
  if (typeof importFile !== 'function') {
    throw new TypeError('Une fonction de traitement du fichier est obligatoire.');
  }

  return enqueueSourceImportOperation(store, async () => {
    // Le verrou reste détenu jusqu'à la fin de l'intégration de l'historique.
    // Une restauration ne peut donc pas écrire un snapshot calculé avant cet import.
    const archive = await saveSourceArchive(file, store, options);

    try {
      const result = await importFile(file, archive.metadata);
      return { archive, result };
    } catch (error) {
      throw new SourceImportError(error, archive.metadata);
    }
  });
}
