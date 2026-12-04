/** Limites d'entrée explicites pour éviter les lectures et décodages disproportionnés. */
const MiB = 1024 * 1024;

export const IMPORT_LIMITS = Object.freeze({
  csv: 5 * MiB,
  xls: 10 * MiB,
  xlsx: 10 * MiB,
  xlsxExpanded: 50 * MiB,
  xlsxEntries: 10000,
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


/**
 * Inspecte le répertoire central ZIP d'un XLSX avant de le confier à SheetJS.
 * Refuse les archives multi-disques/ZIP64, malformées ou décompressant au-delà
 * du budget mémoire retenu. N'extrait aucune entrée.
 * @param {ArrayBuffer|ArrayBufferView} input Octets du fichier XLSX.
 * @returns {{entryCount:number,totalUncompressedBytes:number}} Budget vérifié.
 */
export function assertXlsxArchiveBudget(input) {
  let bytes;
  if (input instanceof ArrayBuffer) {
    bytes = new Uint8Array(input);
  } else if (ArrayBuffer.isView(input)) {
    bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  } else {
    throw new TypeError('Contenu XLSX invalide.');
  }
  if (bytes.byteLength < 22) throw new TypeError('Archive XLSX ZIP incomplète.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minEocd = Math.max(0, bytes.byteLength - 22 - 65535);
  let eocdOffset = -1;
  for (let offset = bytes.byteLength - 22; offset >= minEocd; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50 &&
        offset + 22 + view.getUint16(offset + 20, true) === bytes.byteLength) {
      eocdOffset = offset;
      break;
    }
  }
  if (eocdOffset < 0) throw new TypeError('Archive XLSX ZIP invalide : répertoire central absent.');

  const diskNumber = view.getUint16(eocdOffset + 4, true);
  const directoryDisk = view.getUint16(eocdOffset + 6, true);
  const entriesOnDisk = view.getUint16(eocdOffset + 8, true);
  const entryCount = view.getUint16(eocdOffset + 10, true);
  const directorySize = view.getUint32(eocdOffset + 12, true);
  const directoryOffset = view.getUint32(eocdOffset + 16, true);
  const commentLength = view.getUint16(eocdOffset + 20, true);
  if (eocdOffset + 22 + commentLength !== bytes.byteLength) {
    throw new TypeError('Archive XLSX ZIP invalide : commentaire tronqué.');
  }
  if (diskNumber !== 0 || directoryDisk !== 0 || entriesOnDisk !== entryCount) {
    throw new TypeError('Archive XLSX ZIP multi-disques non prise en charge.');
  }
  if (entryCount === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    throw new RangeError('Archive XLSX ZIP64 non prise en charge par le contrôle de sécurité.');
  }
  if (entryCount > IMPORT_LIMITS.xlsxEntries) {
    throw new RangeError('Archive XLSX contenant trop d’entrées ZIP.');
  }
  const directoryEnd = directoryOffset + directorySize;
  if (directoryEnd > eocdOffset || directoryOffset > bytes.byteLength) {
    throw new TypeError('Archive XLSX ZIP invalide : répertoire central hors limites.');
  }

  let offset = directoryOffset;
  let totalUncompressedBytes = 0;
  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > directoryEnd || view.getUint32(offset, true) !== 0x02014b50) {
      throw new TypeError('Archive XLSX ZIP invalide : entrée centrale tronquée.');
    }
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const entryCommentLength = view.getUint16(offset + 32, true);
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff) {
      throw new RangeError('Archive XLSX ZIP64 non prise en charge par le contrôle de sécurité.');
    }
    if ((flags & 1) !== 0 || (method !== 0 && method !== 8)) {
      throw new TypeError('Archive XLSX chiffrée ou méthode ZIP non prise en charge.');
    }
    const nextOffset = offset + 46 + nameLength + extraLength + entryCommentLength;
    if (nextOffset > directoryEnd) {
      throw new TypeError('Archive XLSX ZIP invalide : métadonnées d’entrée tronquées.');
    }
    totalUncompressedBytes += uncompressedSize;
    if (totalUncompressedBytes > IMPORT_LIMITS.xlsxExpanded) {
      throw new RangeError('Archive XLSX trop volumineuse après décompression : limite ' +
        formatBytes(IMPORT_LIMITS.xlsxExpanded) + '. Import annulé avant SheetJS.');
    }
    if (compressedSize === 0 && uncompressedSize > 0) {
      throw new TypeError('Archive XLSX ZIP invalide : taille compressée incohérente.');
    }
    offset = nextOffset;
  }
  if (offset !== directoryEnd) {
    throw new TypeError('Archive XLSX ZIP invalide : taille du répertoire central incohérente.');
  }
  return { entryCount, totalUncompressedBytes };
}
