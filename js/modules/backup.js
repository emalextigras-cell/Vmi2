/** @typedef {import('../types/vmi-types.js').VmiRecord} VmiRecord */
/** @typedef {import('../types/vmi-types.js').UnknownRecord} UnknownRecord */
/** @typedef {{hist:VmiRecord[],live:VmiRecord[],stateTelemetry:object[],liveSamples:object[],meta:UnknownRecord,addedHistory:number,enrichedHistory:number,addedLive:number}} BackupMergeResult */

import { mergeRecordFields, isRawDateEligible } from './history.js';
import { mergeStateTelemetry } from './bluetooth-state-telemetry.js';
import { serializeSourceArchiveForBackup } from './source-archive.js';
import { normalizeLiveSensorSamples, mergeLiveSensorSamples } from './live-sensor-capture.js';

const BACKUP_RECORD_FIELDS = new Set([
  't', 'rk', 'eventRaw', 'volumeRaw', 'vmiModeRaw', 'consResRaw', 'consHydroRRaw',
  'consTmaxRaw', 'kmoteurRaw', 'jmoteurRaw', 'kreseauRaw', 'jreseauRaw',
  'motorPressureRaw', 'offsetPressureRaw', 'operatingPctRaw', 'operatingPct2Raw',
  'dcintRaw', 'd', 'seasonRaw', 'systemStateRaw', 'failureRaw', 'st', 'tExt',
  'sh', 't1', 'h1', 'vmiAbsP0', 'te', 'he', 'vmiAbsP1', 'rpm', 'debit',
  'vmiSpeedRaw', 'vmiPwmRaw', 'filterIndexPct', 'fil', 'vit', 'boost', 'hol',
  'fixed', 'factoryTest', 'syncPartial', 'id', 'sourceArchiveId', 'sourceFileName',
  'sourceRow', 'consDpRaw'
]);
const BACKUP_RECORD_NUMBERS = new Set([
  't', 'eventRaw', 'volumeRaw', 'vmiModeRaw', 'consResRaw', 'consHydroRRaw',
  'consTmaxRaw', 'kmoteurRaw', 'jmoteurRaw', 'kreseauRaw', 'jreseauRaw',
  'motorPressureRaw', 'offsetPressureRaw', 'operatingPctRaw', 'operatingPct2Raw',
  'dcintRaw', 'd', 'seasonRaw', 'systemStateRaw', 'failureRaw', 'st', 'tExt',
  'sh', 't1', 'h1', 'vmiAbsP0', 'te', 'he', 'vmiAbsP1', 'rpm', 'debit',
  'vmiSpeedRaw', 'vmiPwmRaw', 'filterIndexPct', 'fil', 'vit', 'boost', 'hol',
  'consDpRaw'
]);
const BACKUP_RECORD_STRINGS = new Set(['rk', 'sourceArchiveId', 'sourceFileName']);
const BACKUP_RECORD_BOOLEANS = new Set(['fixed', 'factoryTest', 'syncPartial']);
const STATE_TELEMETRY_FIELDS = new Set([
  't', 'volumeM3', 'rawSpeed', 'renewalRaw', 'airChangesPerHour', 'airflowM3h', 'fixedAirflow'
]);
const LIVE_SAMPLE_FIELDS = new Set([
  't', 'sessionId', 'st', 'sh', 'stRaw', 'shRaw', 't1', 'h1', 't1Raw', 'h1Raw',
  'te', 'he', 'teRaw', 'heRaw', 'rawSpeed', 'boost', 'holiday', 'renewal',
  'airChangesPerHour', 'airflowM3h', 'fixedAirflow', 'sourceTimestamps', 'quality'
]);
const LIVE_SAMPLE_NUMBERS = new Set([
  't', 'st', 'sh', 'stRaw', 'shRaw', 't1', 'h1', 't1Raw', 'h1Raw', 'te', 'he',
  'teRaw', 'heRaw', 'rawSpeed', 'renewal', 'airChangesPerHour', 'airflowM3h'
]);
const LIVE_SAMPLE_FLAGS = new Set(['boost', 'holiday', 'fixedAirflow']);
const LIVE_SAMPLE_QUALITY_FIELDS = new Set([
  'roomFresh', 'probesFresh', 'stateFresh', 'interiorValid', 'inletValid', 'resistanceProbeValid'
]);

function assertKnownFields(value, allowed, label) {
  const unknown = Object.keys(value).find(key => !allowed.has(key));
  if (unknown) throw new TypeError(label + ' : champ non reconnu "' + unknown + '".');
}

function validateBackupRecord(record, label, { requireValidDate = true } = {}) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new TypeError(label + ' doit être un objet.');
  }
  assertKnownFields(record, BACKUP_RECORD_FIELDS, label);
  if (!Number.isFinite(record.t) || (requireValidDate && !Number.isFinite(new Date(record.t).getTime()))) {
    throw new TypeError(label + '.t doit être un horodatage numérique valide.');
  }
  for (const key of BACKUP_RECORD_NUMBERS) {
    if (Object.hasOwn(record, key) && record[key] !== null && !Number.isFinite(record[key])) {
      throw new TypeError(label + '.' + key + ' doit être un nombre fini ou null.');
    }
  }
  for (const key of BACKUP_RECORD_STRINGS) {
    if (Object.hasOwn(record, key) && record[key] !== null && typeof record[key] !== 'string') {
      throw new TypeError(label + '.' + key + ' doit être une chaîne ou null.');
    }
  }
  for (const key of BACKUP_RECORD_BOOLEANS) {
    if (Object.hasOwn(record, key) && typeof record[key] !== 'boolean') {
      throw new TypeError(label + '.' + key + ' doit être un booléen.');
    }
  }
  if (Object.hasOwn(record, 'id') && record.id !== null &&
      typeof record.id !== 'string' && !(typeof record.id === 'number' && Number.isFinite(record.id))) {
    throw new TypeError(label + '.id doit être une chaîne ou un nombre fini.');
  }
  if (Object.hasOwn(record, 'sourceRow') &&
      (!Number.isSafeInteger(record.sourceRow) || record.sourceRow < 1)) {
    throw new TypeError(label + '.sourceRow doit être un entier positif.');
  }
}

function validateStateTelemetryRecord(record, index) {
  const label = 'stateTelemetry[' + index + ']';
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new TypeError(label + ' doit être un objet.');
  }
  assertKnownFields(record, STATE_TELEMETRY_FIELDS, label);
  for (const key of ['t', 'volumeM3', 'rawSpeed', 'renewalRaw', 'airChangesPerHour', 'airflowM3h']) {
    if (!Number.isFinite(record[key])) throw new TypeError(label + '.' + key + ' doit être un nombre fini.');
  }
  if (!Number.isFinite(new Date(record.t).getTime()) || record.volumeM3 <= 0 ||
      record.rawSpeed < 0 || record.renewalRaw < 0 || record.airChangesPerHour < 0 || record.airflowM3h < 0 ||
      typeof record.fixedAirflow !== 'boolean') {
    throw new TypeError(label + ' contient des valeurs hors contrat.');
  }
}

function validateLiveSampleRecord(record, index) {
  const label = 'liveSamples[' + index + ']';
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new TypeError(label + ' doit être un objet.');
  }
  assertKnownFields(record, LIVE_SAMPLE_FIELDS, label);
  if (!Number.isFinite(record.t) || !Number.isFinite(new Date(record.t).getTime()) ||
      typeof record.sessionId !== 'string' || !record.sessionId.trim()) {
    throw new TypeError(label + ' doit contenir un horodatage et une session valides.');
  }
  for (const key of ['st', 'sh', 'te', 'he']) {
    if (!Number.isFinite(record[key])) throw new TypeError(label + '.' + key + ' doit être présent et numérique.');
  }
  for (const key of LIVE_SAMPLE_NUMBERS) {
    if (Object.hasOwn(record, key) && record[key] !== null && !Number.isFinite(record[key])) {
      throw new TypeError(label + '.' + key + ' doit être un nombre fini ou null.');
    }
  }
  for (const key of LIVE_SAMPLE_FLAGS) {
    if (Object.hasOwn(record, key) && record[key] !== null && typeof record[key] !== 'boolean') {
      throw new TypeError(label + '.' + key + ' doit être un booléen ou null.');
    }
  }
  const timestamps = record.sourceTimestamps;
  if (!timestamps || typeof timestamps !== 'object' || Array.isArray(timestamps) ||
      Object.keys(timestamps).some(key => !['salon', 'probes', 'state'].includes(key)) ||
      !['salon', 'probes', 'state'].every(key => Number.isFinite(timestamps[key]) && timestamps[key] <= record.t)) {
    throw new TypeError(label + '.sourceTimestamps est invalide.');
  }
  const quality = record.quality;
  if (!quality || typeof quality !== 'object' || Array.isArray(quality) ||
      Object.keys(quality).some(key => !LIVE_SAMPLE_QUALITY_FIELDS.has(key)) ||
      [...LIVE_SAMPLE_QUALITY_FIELDS].some(key => typeof quality[key] !== 'boolean')) {
    throw new TypeError(label + '.quality est invalide.');
  }
  if (normalizeLiveSensorSamples([record]).length !== 1) {
    throw new TypeError(label + ' contient des mesures hors plage ou incohérentes.');
  }
}

/**
 * Valide la structure d'une sauvegarde VMI v1/v2/v3 sans transformer ses relevés.
 * Les champs historiques connus sont conservés ; un champ inconnu dans un relevé
 * provoque un refus explicite plutôt qu'une perte silencieuse.
 * @param {unknown} backup Sauvegarde décodée depuis JSON.
 * @returns {UnknownRecord} Sauvegarde validée.
 */
export function validateBackupPayload(backup) {
  if (!backup || typeof backup !== 'object' || Array.isArray(backup)) {
    throw new Error('Fichier de sauvegarde non reconnu : objet VMI avec historique attendu.');
  }
  const source = /** @type {UnknownRecord} */ (backup);
  if (source.app !== 'vmi-purevent' || !Array.isArray(source.hist)) {
    throw new Error('Fichier de sauvegarde non reconnu : objet VMI avec historique attendu.');
  }
  const version = source.version ?? 1;
  if (version !== 1 && version !== 2 && version !== 3) {
    throw new Error('Version de sauvegarde non prise en charge.');
  }
  if (source.exportedAt != null &&
      (typeof source.exportedAt !== 'string' || !Number.isFinite(Date.parse(source.exportedAt)))) {
    throw new TypeError('Date d’export de la sauvegarde invalide.');
  }
  if (source.meta != null &&
      (typeof source.meta !== 'object' || Array.isArray(source.meta))) {
    throw new TypeError('Les métadonnées de sauvegarde doivent être un objet.');
  }
  if (source.live != null && !Array.isArray(source.live)) {
    throw new TypeError('La liste des relevés directs de la sauvegarde est invalide.');
  }
  if (source.stateTelemetry != null && !Array.isArray(source.stateTelemetry)) {
    throw new TypeError('La liste de télémétrie Bluetooth de la sauvegarde est invalide.');
  }
  if (version === 1 && (source.sourceArchives !== undefined || source.liveSamples !== undefined)) {
    throw new TypeError('Une sauvegarde v1 ne peut pas contenir d’archives source ni de captures Bluetooth.');
  }
  if (version === 2 && (!Array.isArray(source.sourceArchives) || source.liveSamples !== undefined)) {
    throw new TypeError('La structure des sauvegardes v2 est invalide.');
  }
  if (version === 3 && !Array.isArray(source.liveSamples)) {
    throw new TypeError('La sauvegarde v3 ne contient pas de liste de captures Bluetooth valide.');
  }
  if (source.sourceArchives != null && !Array.isArray(source.sourceArchives)) {
    throw new TypeError('La liste des archives source de la sauvegarde est invalide.');
  }
  if (source.liveSamples !== undefined && !Array.isArray(source.liveSamples)) {
    throw new TypeError('La liste des captures Bluetooth de la sauvegarde est invalide.');
  }
  source.hist.forEach((record, index) => validateBackupRecord(record, 'hist[' + index + ']'));
  if (Array.isArray(source.live)) {
    // Les relevés directs hors plage de Date restent écartés par la règle existante,
    // sans faire échouer une restauration historique entière.
    source.live.forEach((record, index) => validateBackupRecord(record, 'live[' + index + ']', { requireValidDate: false }));
  }
  if (Array.isArray(source.stateTelemetry)) {
    source.stateTelemetry.forEach(validateStateTelemetryRecord);
  }
  if (Array.isArray(source.liveSamples)) {
    source.liveSamples.forEach(validateLiveSampleRecord);
  }
  return source;
}

/** Construit une sauvegarde versionnée sans modifier les données sources.
 * @param {{hist: VmiRecord[], live: VmiRecord[], meta: UnknownRecord, stateTelemetry?: object[], exportedAt?: string}} options Données à sauvegarder et horodatage d'export.
 * @returns {UnknownRecord} Instantané de sauvegarde compatible avec le format VMI.
 */
export function createBackupSnapshot({ hist, live, meta, stateTelemetry, exportedAt = new Date().toISOString() }) {
  const snapshot = {
    app: 'vmi-purevent', version: 1, exportedAt,
    hist: Array.isArray(hist) ? hist : [],
    live: Array.isArray(live) ? live : [],
    meta: meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {}
  };
  if (Array.isArray(stateTelemetry) && stateTelemetry.length) snapshot.stateTelemetry = stateTelemetry;
  return snapshot;
}

/**
 * Construit une sauvegarde JSON v2 avec les fichiers sources originaux vérifiés.
 * Le format v1 reste disponible via createBackupSnapshot().
 * @param {{hist:VmiRecord[],live:VmiRecord[],meta:UnknownRecord,stateTelemetry?:object[],sourceArchives:object[],exportedAt?:string,cryptoProvider?:Crypto}} options Données et archives à sauvegarder.
 * @returns {Promise<UnknownRecord>} Snapshot JSON v2 prêt à sérialiser.
 */
export async function createBackupSnapshotV2({
  hist, live, meta, stateTelemetry, sourceArchives, exportedAt = new Date().toISOString(), cryptoProvider
}) {
  if (!Array.isArray(sourceArchives)) throw new TypeError('Une liste d’archives source est obligatoire pour une sauvegarde v2.');
  const serializedArchives = [];
  for (const archive of sourceArchives) {
    serializedArchives.push(await serializeSourceArchiveForBackup(archive, cryptoProvider));
  }
  const snapshot = {
    app: 'vmi-purevent',
    version: 2,
    exportedAt,
    hist: Array.isArray(hist) ? hist : [],
    live: Array.isArray(live) ? live : [],
    meta: meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {},
    sourceArchives: serializedArchives
  };
  if (Array.isArray(stateTelemetry) && stateTelemetry.length) snapshot.stateTelemetry = stateTelemetry;
  return snapshot;
}

/**
 * Construit une sauvegarde JSON v3 avec captures BLE et, facultativement, les sources originales.
 * Les versions v1 et v2 restent inchangées.
 * @param {{hist:VmiRecord[],live:VmiRecord[],meta:UnknownRecord,stateTelemetry?:object[],liveSamples:object[],sourceArchives?:object[],exportedAt?:string,cryptoProvider?:Crypto}} options Données de sauvegarde.
 * @returns {Promise<UnknownRecord>} Snapshot JSON v3.
 */
export async function createBackupSnapshotV3({
  hist, live, meta, stateTelemetry, liveSamples, sourceArchives, exportedAt = new Date().toISOString(), cryptoProvider
}) {
  if (!Array.isArray(liveSamples)) throw new TypeError('Une liste de captures Bluetooth est obligatoire pour une sauvegarde v3.');
  const snapshot = {
    app: 'vmi-purevent', version: 3, exportedAt,
    hist: Array.isArray(hist) ? hist : [],
    live: Array.isArray(live) ? live : [],
    meta: meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {},
    liveSamples: normalizeLiveSensorSamples(liveSamples)
  };
  if (Array.isArray(stateTelemetry) && stateTelemetry.length) snapshot.stateTelemetry = stateTelemetry;
  if (Array.isArray(sourceArchives)) {
    const serializedArchives = [];
    for (const archive of sourceArchives) serializedArchives.push(await serializeSourceArchiveForBackup(archive, cryptoProvider));
    snapshot.sourceArchives = serializedArchives;
  }
  return snapshot;
}

/** Fusionne une sauvegarde dans les données locales en préservant les champs existants.
 * @param {{backup: UnknownRecord, currentHist?: VmiRecord[], currentLive?: VmiRecord[], currentStateTelemetry?: object[], currentLiveSamples?: object[], currentMeta?: UnknownRecord, minValid: number, maxLive?: number, maxStateTelemetry?: number, maxTimestamp?: number}} options Sauvegarde et état local à fusionner.
 * @returns {BackupMergeResult} Données fusionnées et compteurs d'import.
 */
export function mergeBackupData({
  backup, currentHist = [], currentLive = [], currentStateTelemetry = [], currentLiveSamples = [], currentMeta = {},
  minValid, maxLive = 10000, maxStateTelemetry = 2000, maxTimestamp = Date.now()
}) {
  const source = /** @type {UnknownRecord & {hist:VmiRecord[], live?:VmiRecord[], meta?:{lastSync?:string}}} */ (validateBackupPayload(backup));
  const backupVersion = source.version ?? 1;
  if (!Number.isFinite(minValid) || minValid <= 0) {
    throw new RangeError('minValid doit être un horodatage fini strictement positif.');
  }
  if (!Number.isSafeInteger(maxLive) || maxLive < 0) {
    throw new RangeError('maxLive doit être un entier sûr positif ou nul.');
  }
  if (!Number.isFinite(maxTimestamp)) {
    throw new RangeError('maxTimestamp doit être un horodatage fini.');
  }
  const isUsableHistory = record => isRawDateEligible(record, minValid) &&
    record.t >= minValid && record.t <= maxTimestamp;
  const history = new Map();
  const archived = [];
  const isArchivable = record => record && Number.isFinite(record.t) &&
    Number.isFinite(new Date(record.t).getTime()) && record.t <= maxTimestamp;
  for (const record of currentHist) {
    if (!isUsableHistory(record)) {
      if (isArchivable(record)) archived.push(record);
      continue;
    }
    const existing = history.get(record.t);
    history.set(record.t, existing ? mergeRecordFields(existing, record) : record);
  }
  const archivedEntries = new Set(archived.map(record => JSON.stringify(record)));
  let addedHistory = 0, enrichedHistory = 0;
  for (const record of source.hist) {
    if (!isUsableHistory(record)) {
      const serialized = JSON.stringify(record);
      if (isArchivable(record) && !archivedEntries.has(serialized)) {
        archived.push(record);
        archivedEntries.add(serialized);
        addedHistory++;
      }
      continue;
    }
    if (!history.has(record.t)) { history.set(record.t, record); addedHistory++; }
    else {
      const previous = history.get(record.t), merged = mergeRecordFields(previous, record);
      if (Object.keys(merged).some(key => merged[key] !== previous[key])) enrichedHistory++;
      history.set(record.t, merged);
    }
  }
  const hist = [...archived, ...history.values()].sort((a,b) => {
    const left = Number.isFinite(a?.t) ? a.t : Number.POSITIVE_INFINITY;
    const right = Number.isFinite(b?.t) ? b.t : Number.POSITIVE_INFINITY;
    return left - right;
  });

  // Les horodatages futurs sont écartés des relevés directs, qu'ils viennent
  // de la sauvegarde ou de l'état local.
  const isUsableLive = record => record && Number.isFinite(record.t) &&
    Number.isFinite(new Date(record.t).getTime()) && record.t <= maxTimestamp;
  let live = currentLive.filter(isUsableLive), addedLive = 0;
  if (Array.isArray(source.live)) {
    const byTime = new Map();
    for (const record of live) {
      const existing = byTime.get(record.t);
      byTime.set(record.t, existing ? mergeRecordFields(existing, record) : record);
    }
    for (const record of source.live) {
      if (!isUsableLive(record)) continue;
      if (!byTime.has(record.t)) { byTime.set(record.t,record); addedLive++; }
      else byTime.set(record.t,mergeRecordFields(byTime.get(record.t),record));
    }
    live=[...byTime.values()].sort((a,b)=>a.t-b.t);
    if(maxLive===0) live=[];
    else if(live.length>maxLive) live=live.slice(-maxLive);
  }
  if (backupVersion === 3 && !Array.isArray(source.liveSamples)) {
    throw new TypeError('La sauvegarde v3 ne contient pas de liste de captures Bluetooth valide.');
  }
  const liveSamples = backupVersion === 3
    ? mergeLiveSensorSamples(currentLiveSamples, /** @type {object[]} */ (source.liveSamples), maxTimestamp)
    : normalizeLiveSensorSamples(currentLiveSamples);
  const stateTelemetry = Array.isArray(source.stateTelemetry)
    ? mergeStateTelemetry(currentStateTelemetry, source.stateTelemetry, maxTimestamp, maxStateTelemetry)
    : currentStateTelemetry;
  const meta={...(currentMeta && typeof currentMeta === 'object' && !Array.isArray(currentMeta) ? currentMeta : {})};
  if(source.meta?.lastSync&&(!meta.lastSync||source.meta.lastSync>String(meta.lastSync))) meta.lastSync=source.meta.lastSync;
  return { hist, live, liveSamples, stateTelemetry, meta, addedHistory, enrichedHistory, addedLive };
}
