/** Limites d'entrée explicites pour éviter les lectures et décodages disproportionnés. */
const MiB = 1024 * 1024;

export const IMPORT_LIMITS = Object.freeze({
  csv: 5 * MiB,
  xls: 10 * MiB,
  xlsx: 10 * MiB,
  json: 25 * MiB,
  sourceArchivesTotal: 20 * MiB
});

const SOURCE_FORMATS = new Set(['csv', 'xls', 'xlsx']);
const BACKUP_FORMATS = new Set(['json']);

function formatBytes(bytes) {
  return bytes < MiB
    ? Math.round(bytes / 1024) + ' Ko'
    : (bytes / MiB).toFixed(1).replace('.', ',') + ' Mo';
}

/**
 * Refuse un fichier trop volumineux avant toute lecture, archive ou analyse.
 * @param {{name?:string,size:number}} file Fichier sélectionné.
 * @param {'source'|'backup'} [purpose] Nature de l'entrée.
 * @returns {{format:string,size:number,limit:number}} Contrôle réussi.
 */
export function assertImportFileSize(file, purpose = 'source') {
  if (!file || !Number.isSafeInteger(file.size) || file.size < 0) {
    throw new TypeError('Taille de fichier invalide.');
  }
  const name = typeof file.name === 'string' ? file.name.trim() : '';
  const format = name.split('.').pop()?.toLowerCase() ?? '';
  const allowed = purpose === 'backup' ? BACKUP_FORMATS : SOURCE_FORMATS;
  if (!allowed.has(format)) {
    throw new TypeError(purpose === 'backup'
      ? 'Format de sauvegarde non pris en charge : JSON attendu.'
      : 'Format source non pris en charge : CSV, XLS ou XLSX attendu.');
  }
  const limit = IMPORT_LIMITS[format];
  if (file.size > limit) {
    throw new RangeError(
      'Fichier ' + format.toUpperCase() + ' trop volumineux (' + formatBytes(file.size) +
      '). Limite : ' + formatBytes(limit) + '. Aucun contenu n’a été lu ni importé.'
    );
  }
  return { format, size: file.size, limit };
}

/**
 * Vérifie les tailles encodées des archives d'une sauvegarde avant tout décodage base64.
 * Les doublons d'une même empreinte ne comptent qu'une fois dans le budget total.
 * @param {unknown} sourceArchives Liste d'archives sérialisées.
 * @returns {{archiveCount:number,totalBytes:number}} Nombre unique et taille binaire totale.
 */
export function assertSourceArchiveRestoreLimits(sourceArchives) {
  if (!Array.isArray(sourceArchives)) {
    throw new TypeError('La liste des archives source de la sauvegarde est invalide.');
  }
  const unique = new Map();
  let totalBytes = 0;
  for (const value of sourceArchives) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new TypeError('Métadonnées d’archive source invalides.');
    }
    const candidate = /** @type {Record<string,unknown>} */ (value);
    const format = typeof candidate.format === 'string' ? candidate.format.toLowerCase() : '';
    if (!SOURCE_FORMATS.has(format)) {
      throw new TypeError('Format d’archive source non pris en charge.');
    }
    const size = candidate.size;
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) {
      throw new TypeError('Taille d’archive source invalide.');
    }
    const limit = IMPORT_LIMITS[format];
    if (size > limit) {
      throw new RangeError('Archive source ' + format.toUpperCase() + ' trop volumineuse : limite ' + formatBytes(limit) + '.');
    }
    const id = candidate.id;
    if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) {
      throw new TypeError('Identifiant SHA-256 d’archive source invalide.');
    }
    const encoded = candidate.contentBase64;
    if (typeof encoded !== 'string') {
      throw new TypeError('Contenu base64 d’archive source invalide.');
    }
    const previous = unique.get(id);
    if (previous) {
      if (previous.size !== size || previous.format !== format || previous.contentBase64 !== encoded) {
        throw new Error('Deux entrées d’archive portent la même empreinte avec des contenus différents.');
      }
      continue;
    }
    totalBytes += size;
    if (totalBytes > IMPORT_LIMITS.sourceArchivesTotal) {
      throw new RangeError('Les fichiers sources de cette sauvegarde dépassent la limite cumulée de ' +
        formatBytes(IMPORT_LIMITS.sourceArchivesTotal) + '. Restauration annulée avant décodage.');
    }
    unique.set(id, { size, format, contentBase64: encoded });
  }
  for (const [id, archive] of unique) {
    const expectedLength = Math.ceil(archive.size / 3) * 4;
    if (archive.contentBase64.length !== expectedLength) {
      throw new Error('Longueur base64 incohérente pour l’archive source ' + id.slice(0, 12) + '.');
    }
  }
  return { archiveCount: unique.size, totalBytes };
}
