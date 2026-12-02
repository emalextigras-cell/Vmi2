/** @typedef {{id:string,sha256:string,fileName:string,mimeType:string,size:number,lastModified:number|null,format:string,importedAt:string,lastImportedAt:string,importCount:number}} SourceArchiveIndexEntry */
/** @typedef {{schemaVersion:1,id:string,sha256:string,fileName:string,mimeType:string,size:number,lastModified:number|null,format:string,importedAt:string,lastImportedAt:string,importCount:number,blob:Blob}} SourceArchiveRecord */
/** @typedef {{schemaVersion:1,archives:SourceArchiveIndexEntry[]}} SourceArchiveIndex */

const INDEX_KEY = 'sourceArchive:index';
const ARCHIVE_KEY_PREFIX = 'sourceArchive:';
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const SUPPORTED_EXTENSIONS = new Set(['csv', 'xls', 'xlsx']);
const storeQueues = new WeakMap();

/** Vérifie qu'une valeur expose l'API minimale d'un Blob/File.
 * @param {unknown} value Valeur à tester.
 * @returns {value is Blob} true si la valeur est de type Blob.
 */
function isBlobLike(value) {
  if (!value || typeof value !== 'object') return false;
  const candidate = /** @type {Blob} */ (value);
  return typeof candidate.arrayBuffer === 'function' &&
    typeof candidate.slice === 'function' &&
    Number.isFinite(candidate.size) &&
    candidate.size >= 0;
}

/** Valide l'API de stockage en lecture. */
function assertReadableStore(store) {
  if (!store || typeof store.get !== 'function') {
    throw new TypeError('Un stockage avec get() est obligatoire.');
  }
}

/** Valide l'API nécessaire aux écritures atomiques. */
function assertWritableStore(store) {
  assertReadableStore(store);
  if (typeof store.setMany !== 'function') {
    throw new TypeError('Un stockage avec setMany() est obligatoire.');
  }
}

/** Sérialise les écritures d'archives dans une même instance de stockage. */
function enqueueStoreWrite(store, operation) {
  const previous = storeQueues.get(store) || Promise.resolve();
  const current = previous.then(operation);
  storeQueues.set(store, current.catch(() => {}));
  return current;
}

/**
 * Calcule l'empreinte SHA-256 du contenu binaire.
 * @param {Blob} blob Fichier source.
 * @param {Crypto} [cryptoProvider] Fournisseur Web Crypto injectable pour les tests.
 * @returns {Promise<string>} Empreinte hexadécimale minuscule.
 */
export async function sha256Blob(blob, cryptoProvider = globalThis.crypto) {
  if (!isBlobLike(blob)) throw new TypeError('Le fichier source doit être un Blob ou un File.');
  if (!cryptoProvider?.subtle || typeof cryptoProvider.subtle.digest !== 'function') {
    throw new Error('Web Crypto SHA-256 est indisponible dans ce navigateur.');
  }
  const digest = await cryptoProvider.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Vérifie les champs minimaux d'un enregistrement d'archive.
 * @param {unknown} record Valeur à valider.
 * @returns {record is SourceArchiveRecord} true si l'enregistrement est exploitable.
 */
export function isValidSourceArchiveRecord(record) {
  if (!record || typeof record !== 'object') return false;
  const candidate = /** @type {Record<string, unknown>} */ (record);
  return candidate.schemaVersion === 1 &&
    typeof candidate.id === 'string' &&
    SHA256_PATTERN.test(candidate.id) &&
    candidate.sha256 === candidate.id &&
    typeof candidate.fileName === 'string' &&
    Boolean(candidate.fileName.trim()) &&
    typeof candidate.size === 'number' &&
    Number.isFinite(candidate.size) &&
    candidate.size >= 0 &&
    typeof candidate.format === 'string' &&
    SUPPORTED_EXTENSIONS.has(candidate.format) &&
    typeof candidate.importedAt === 'string' &&
    Number.isFinite(Date.parse(candidate.importedAt)) &&
    typeof candidate.importCount === 'number' &&
    Number.isSafeInteger(candidate.importCount) &&
    candidate.importCount >= 1 &&
    isBlobLike(candidate.blob) &&
    candidate.blob.size === candidate.size;
}

/** Valide une entrée de l'index d'archives.
 * @param {unknown} entry Valeur à valider.
 * @returns {entry is SourceArchiveIndexEntry} true si l'entrée est valide.
 */
function isValidIndexEntry(entry) {
  if (!entry || typeof entry !== 'object') return false;
  const candidate = /** @type {Record<string, unknown>} */ (entry);
  return typeof candidate.id === 'string' &&
    SHA256_PATTERN.test(candidate.id) &&
    candidate.sha256 === candidate.id &&
    typeof candidate.fileName === 'string' &&
    typeof candidate.size === 'number' &&
    Number.isFinite(candidate.size) &&
    candidate.size >= 0 &&
    typeof candidate.format === 'string' &&
    SUPPORTED_EXTENSIONS.has(candidate.format) &&
    typeof candidate.importedAt === 'string' &&
    Number.isFinite(Date.parse(candidate.importedAt)) &&
    typeof candidate.importCount === 'number' &&
    Number.isSafeInteger(candidate.importCount) &&
    candidate.importCount >= 1;
}

/** Normalise l'index sans accepter de références mal formées.
 * @param {unknown} value Valeur issue d'IndexedDB.
 * @returns {SourceArchiveIndex} Index normalisé.
 */
function normalizeIndex(value) {
  const candidate = /** @type {{schemaVersion?:unknown,archives?:unknown[]}|null} */ (value);
  if (!candidate || candidate.schemaVersion !== 1 || !Array.isArray(candidate.archives)) {
    return { schemaVersion: 1, archives: [] };
  }
  return {
    schemaVersion: 1,
    archives: candidate.archives.filter(isValidIndexEntry)
  };
}

/** Construit les métadonnées publiques de l'index sans y recopier le Blob.
 * @param {SourceArchiveRecord} record Archive complète.
 * @returns {SourceArchiveIndexEntry} Métadonnées légères.
 */
function toIndexEntry(record) {
  return {
    id: record.id,
    sha256: record.sha256,
    fileName: record.fileName,
    mimeType: record.mimeType,
    size: record.size,
    lastModified: record.lastModified,
    format: record.format,
    importedAt: record.importedAt,
    lastImportedAt: record.lastImportedAt,
    importCount: record.importCount
  };
}

/**
 * Vérifie un fichier déjà archivé en recalculant son empreinte.
 * @param {unknown} record Archive à vérifier.
 * @param {Crypto} [cryptoProvider] Fournisseur Web Crypto.
 * @returns {Promise<{valid:boolean,expected:string|null,actual:string|null,reason:string|null}>} Résultat du contrôle.
 */
export async function verifySourceArchive(record, cryptoProvider = globalThis.crypto) {
  if (!isValidSourceArchiveRecord(record)) {
    return { valid: false, expected: null, actual: null, reason: 'invalid-record' };
  }
  const actual = await sha256Blob(record.blob, cryptoProvider);
  return {
    valid: actual === record.sha256,
    expected: record.sha256,
    actual,
    reason: actual === record.sha256 ? null : 'hash-mismatch'
  };
}

/**
 * Archive un CSV/XLS/XLSX original dans le stockage fourni.
 * L'archive et son index sont écrits dans une seule transaction setMany().
 * @param {File} file Fichier d'origine ; un nom avec extension est obligatoire.
 * @param {{get:(key:IDBValidKey)=>Promise<unknown>,setMany:(entries:Array<[IDBValidKey,unknown]>)=>Promise<void>}} store Adaptateur IndexedDB.
 * @param {{importedAt?:string,cryptoProvider?:Crypto}} [options] Options de test et date d'import.
 * @returns {Promise<{id:string,key:string,duplicate:boolean,metadata:SourceArchiveIndexEntry}>} Résultat sans exposer le Blob.
 */
export async function saveSourceArchive(file, store, options = {}) {
  assertWritableStore(store);
  if (!isBlobLike(file)) throw new TypeError('Le fichier source doit être un Blob ou un File.');
  const fileName = String(file.name ?? '').trim();
  if (!fileName) throw new TypeError('Le nom du fichier source est obligatoire.');
  const extension = fileName.split('.').pop()?.toLowerCase() ?? '';
  if (!SUPPORTED_EXTENSIONS.has(extension)) {
    throw new TypeError('Format source non pris en charge : CSV, XLS ou XLSX attendu.');
  }
  const importedAtValue = options.importedAt ?? new Date().toISOString();
  const importedAtDate = new Date(importedAtValue);
  if (!Number.isFinite(importedAtDate.getTime())) throw new TypeError('La date d’import est invalide.');
  const importedAt = importedAtDate.toISOString();

  return enqueueStoreWrite(store, async () => {
    const cryptoProvider = options.cryptoProvider ?? globalThis.crypto;
    const sha256 = await sha256Blob(file, cryptoProvider);
    const key = ARCHIVE_KEY_PREFIX + sha256;
    const [storedIndex, candidateRecord] = await Promise.all([store.get(INDEX_KEY), store.get(key)]);
    const index = normalizeIndex(storedIndex);
    const existingRecord = isValidSourceArchiveRecord(candidateRecord) ? candidateRecord : null;
    const existingIsValid = existingRecord !== null &&
      existingRecord.id === sha256 &&
      (await verifySourceArchive(existingRecord, cryptoProvider)).valid;

    /** @type {SourceArchiveRecord} */
    let record;
    if (existingIsValid) {
      record = {
        ...existingRecord,
        lastImportedAt: importedAt,
        importCount: existingRecord.importCount + 1
      };
    } else {
      record = {
        schemaVersion: 1,
        id: sha256,
        sha256,
        fileName,
        mimeType: String(file.type ?? ''),
        size: file.size,
        lastModified: Number.isFinite(file.lastModified) ? file.lastModified : null,
        format: extension,
        importedAt,
        lastImportedAt: importedAt,
        importCount: 1,
        blob: file.slice(0, file.size, String(file.type ?? ''))
      };
    }

    const archives = index.archives.filter(entry => entry.id !== sha256);
    archives.push(toIndexEntry(record));
    archives.sort((left, right) => Date.parse(right.lastImportedAt ?? right.importedAt) -
      Date.parse(left.lastImportedAt ?? left.importedAt));
    await store.setMany([[key, record], [INDEX_KEY, { schemaVersion: 1, archives }]]);

    return {
      id: sha256,
      key,
      duplicate: existingIsValid,
      metadata: toIndexEntry(record)
    };
  });
}

/**
 * Lit une archive par empreinte, sans la transformer.
 * @param {{get:(key:IDBValidKey)=>Promise<unknown>}} store Adaptateur de stockage.
 * @param {string} id Empreinte SHA-256.
 * @returns {Promise<SourceArchiveRecord|null>} Enregistrement complet ou null.
 */
export async function getSourceArchive(store, id) {
  assertReadableStore(store);
  if (typeof id !== 'string' || !SHA256_PATTERN.test(id)) {
    throw new TypeError('Identifiant d’archive SHA-256 invalide.');
  }
  const record = await store.get(ARCHIVE_KEY_PREFIX + id);
  if (record == null) return null;
  if (!isValidSourceArchiveRecord(record) || record.id !== id) {
    throw new Error('Enregistrement d’archive source invalide.');
  }
  return record;
}

/**
 * Liste les métadonnées des archives sans charger leurs Blobs.
 * @param {{get:(key:IDBValidKey)=>Promise<unknown>}} store Adaptateur de stockage.
 * @returns {Promise<SourceArchiveIndexEntry[]>} Métadonnées triées de la plus récente à la plus ancienne.
 */
export async function listSourceArchives(store) {
  assertReadableStore(store);
  const index = normalizeIndex(await store.get(INDEX_KEY));
  return [...index.archives].sort((left, right) =>
    Date.parse(right.lastImportedAt ?? right.importedAt) -
    Date.parse(left.lastImportedAt ?? left.importedAt));
}
