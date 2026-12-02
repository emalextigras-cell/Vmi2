/** @typedef {import('../types/vmi-types.js').VmiRecord} VmiRecord */
/** @typedef {import('../types/vmi-types.js').UnknownRecord} UnknownRecord */
/** @typedef {{hist:VmiRecord[],live:VmiRecord[],stateTelemetry:object[],liveSamples:object[],meta:UnknownRecord,addedHistory:number,enrichedHistory:number,addedLive:number}} BackupMergeResult */

import { mergeRecordFields, isRawDateEligible } from './history.js';
import { mergeStateTelemetry } from './bluetooth-state-telemetry.js';
import { serializeSourceArchiveForBackup } from './source-archive.js';
import { normalizeLiveSensorSamples, mergeLiveSensorSamples } from './live-sensor-capture.js';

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
  if (!backup || backup.app !== 'vmi-purevent' || !Array.isArray(backup.hist)) {
    throw new Error('Fichier de sauvegarde non reconnu.');
  }
  const backupVersion = backup.version ?? 1;
  if (backupVersion !== 1 && backupVersion !== 2 && backupVersion !== 3) {
    throw new Error('Version de sauvegarde non prise en charge.');
  }
  const source = /** @type {UnknownRecord & {hist:VmiRecord[], live?:VmiRecord[], meta?:{lastSync?:string}}} */ (backup);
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
