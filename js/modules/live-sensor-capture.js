import { isPlausibleHumidity, isPlausibleTemperature } from './data-quality.js';

/** @typedef {{sal_t?:number|null,sal_h?:number|null,sal_t_raw?:number|null,sal_h_raw?:number|null,s1_t?:number|null,s1_h?:number|null,s1_t_raw?:number|null,s1_h_raw?:number|null,s2_t?:number|null,s2_h?:number|null,s2_t_raw?:number|null,s2_h_raw?:number|null,vit?:number|null,boost?:boolean|null,hol?:boolean|null,renewal?:number|null,airChangesPerHour?:number|null,airflowM3h?:number|null,fixedAirflow?:boolean|null}} LiveSensorValues */
/** @typedef {{salon?:number,probes?:number,state?:number}} LiveSensorTimestamps */

export const LIVE_SENSOR_CAPTURE_INTERVAL_MS = 5 * 60 * 1000;
export const LIVE_SENSOR_MAX_AGE_MS = 35 * 1000;

/**
 * Protège l'export CSV contre l'interprétation de texte restauré comme formule tableur.
 * Les valeurs numériques restent numériques ; les chaînes dangereuses sont préfixées d'une apostrophe.
 * @param {unknown} value Valeur de cellule.
 * @returns {string} Cellule CSV échappée.
 */
export function escapeLiveSensorCsvCell(value) {
  const text = value == null ? '' : typeof value === 'number' ? String(value).replace('.', ',') : String(value);
  const first = typeof value === 'string' ? value.trimStart().charAt(0) : '';
  const formulaLike = first === '=' || first === '+' || first === '@' || first === '-';
  const safe = formulaLike ? "'" + text : text;
  const needsQuotes = safe.includes(';') || safe.includes('"') ||
    safe.includes(String.fromCharCode(13)) || safe.includes(String.fromCharCode(10));
  return needsQuotes ? '"' + safe.replace(/"/g, '""') + '"' : safe;
}

/**
 * Retourne les mesures requises encore fraîches au moment de la capture.
 * @param {{now?:number,cur?:LiveSensorValues,lastSeen?:LiveSensorTimestamps,maxAgeMs?:number}} [options] État courant et horodatages des notifications.
 * @returns {{ready:boolean,reasons:string[]}} État de disponibilité et causes de blocage.
 */
export function getLiveSensorCaptureReadiness({
  now = Date.now(),
  cur = /** @type {LiveSensorValues} */ ({}),
  lastSeen = /** @type {LiveSensorTimestamps} */ ({}),
  maxAgeMs = LIVE_SENSOR_MAX_AGE_MS
} = {}) {
  const reasons = [];
  const fresh = timestamp => Number.isFinite(timestamp) && timestamp <= now && now - timestamp <= maxAgeMs;
  if (!fresh(lastSeen.salon)) reasons.push('mesure du salon absente ou trop ancienne');
  if (!fresh(lastSeen.probes)) reasons.push('mesures des sondes absentes ou trop anciennes');
  if (!fresh(lastSeen.state)) reasons.push('état VMI absent ou trop ancien');
  const valid = (value, check) => Number.isFinite(value) && check(value);
  if (!valid(cur.sal_t, isPlausibleTemperature) || !valid(cur.sal_h, isPlausibleHumidity)) reasons.push('mesures intérieures invalides');
  if (!valid(cur.s2_t, isPlausibleTemperature) || !valid(cur.s2_h, isPlausibleHumidity)) reasons.push('mesures d’air entrant invalides');
  return { ready: reasons.length === 0, reasons };
}

/**
 * Construit un échantillon brut et traçable à partir des dernières notifications BLE.
 * @param {{now?:number,sessionId?:string,cur?:LiveSensorValues,lastSeen?:LiveSensorTimestamps,maxAgeMs?:number}} [options] Mesures et provenance.
 * @returns {object|null} Échantillon exploitable ou null si une mesure requise est absente/invalide.
 */
export function createLiveSensorSample({ now = Date.now(), sessionId, cur = {}, lastSeen = {}, maxAgeMs = LIVE_SENSOR_MAX_AGE_MS } = {}) {
  if (typeof sessionId !== 'string' || !sessionId.trim()) return null;
  const readiness = getLiveSensorCaptureReadiness({ now, cur, lastSeen, maxAgeMs });
  if (!readiness.ready) return null;
  const optional = (value, check) => Number.isFinite(value) && check(value) ? value : null;
  return {
    t: now, sessionId,
    st: cur.sal_t, sh: cur.sal_h,
    stRaw: Number.isFinite(cur.sal_t_raw) ? cur.sal_t_raw : null,
    shRaw: Number.isFinite(cur.sal_h_raw) ? cur.sal_h_raw : null,
    t1: optional(cur.s1_t, isPlausibleTemperature),
    h1: optional(cur.s1_h, isPlausibleHumidity),
    t1Raw: Number.isFinite(cur.s1_t_raw) ? cur.s1_t_raw : null,
    h1Raw: Number.isFinite(cur.s1_h_raw) ? cur.s1_h_raw : null,
    te: cur.s2_t, he: cur.s2_h,
    teRaw: Number.isFinite(cur.s2_t_raw) ? cur.s2_t_raw : null,
    heRaw: Number.isFinite(cur.s2_h_raw) ? cur.s2_h_raw : null,
    rawSpeed: Number.isFinite(cur.vit) ? cur.vit - 1 : null,
    boost: typeof cur.boost === 'boolean' ? cur.boost : null,
    holiday: typeof cur.hol === 'boolean' ? cur.hol : null,
    renewal: Number.isFinite(cur.renewal) ? cur.renewal : null,
    airChangesPerHour: Number.isFinite(cur.airChangesPerHour) ? cur.airChangesPerHour : null,
    airflowM3h: Number.isFinite(cur.airflowM3h) ? cur.airflowM3h : null,
    fixedAirflow: typeof cur.fixedAirflow === 'boolean' ? cur.fixedAirflow : null,
    sourceTimestamps: { salon: lastSeen.salon, probes: lastSeen.probes, state: lastSeen.state },
    quality: {
      roomFresh: true, probesFresh: true, stateFresh: true,
      interiorValid: true, inletValid: true,
      resistanceProbeValid: Number.isFinite(cur.s1_t) && isPlausibleTemperature(cur.s1_t) &&
        Number.isFinite(cur.s1_h) && isPlausibleHumidity(cur.s1_h)
    }
  };
}

/** Valide les échantillons persistés ou importés sans modifier leur contenu. */
export function normalizeLiveSensorSamples(records) {
  if (!Array.isArray(records)) return [];
  const byKey = new Map();
  for (const record of records) {
    if (!record || typeof record !== 'object' || Array.isArray(record) ||
        !Number.isFinite(record.t) || typeof record.sessionId !== 'string' || !record.sessionId ||
        !Number.isFinite(record.st) || !isPlausibleTemperature(record.st) ||
        !Number.isFinite(record.sh) || !isPlausibleHumidity(record.sh) ||
        !Number.isFinite(record.te) || !isPlausibleTemperature(record.te) ||
        !Number.isFinite(record.he) || !isPlausibleHumidity(record.he) ||
        !Number.isFinite(new Date(record.t).getTime()) ||
        !record.sourceTimestamps || typeof record.sourceTimestamps !== 'object' ||
        ![record.sourceTimestamps.salon,record.sourceTimestamps.probes,record.sourceTimestamps.state].every(value=>Number.isFinite(value)&&value<=record.t) ||
        !record.quality || typeof record.quality !== 'object') continue;
    const key = record.sessionId + ':' + record.t;
    byKey.set(key, {
      t: record.t, sessionId: record.sessionId,
      st: record.st, sh: record.sh,
      stRaw: Number.isFinite(record.stRaw) ? record.stRaw : null,
      shRaw: Number.isFinite(record.shRaw) ? record.shRaw : null,
      t1: Number.isFinite(record.t1) ? record.t1 : null,
      h1: Number.isFinite(record.h1) ? record.h1 : null,
      t1Raw: Number.isFinite(record.t1Raw) ? record.t1Raw : null,
      h1Raw: Number.isFinite(record.h1Raw) ? record.h1Raw : null,
      te: record.te, he: record.he,
      teRaw: Number.isFinite(record.teRaw) ? record.teRaw : null,
      heRaw: Number.isFinite(record.heRaw) ? record.heRaw : null,
      rawSpeed: Number.isFinite(record.rawSpeed) ? record.rawSpeed : null,
      boost: typeof record.boost === 'boolean' ? record.boost : null,
      holiday: typeof record.holiday === 'boolean' ? record.holiday : null,
      renewal: Number.isFinite(record.renewal) ? record.renewal : null,
      airChangesPerHour: Number.isFinite(record.airChangesPerHour) ? record.airChangesPerHour : null,
      airflowM3h: Number.isFinite(record.airflowM3h) ? record.airflowM3h : null,
      fixedAirflow: typeof record.fixedAirflow === 'boolean' ? record.fixedAirflow : null,
      sourceTimestamps: { salon: record.sourceTimestamps.salon, probes: record.sourceTimestamps.probes, state: record.sourceTimestamps.state },
      quality: {
        roomFresh: record.quality.roomFresh === true,
        probesFresh: record.quality.probesFresh === true,
        stateFresh: record.quality.stateFresh === true,
        interiorValid: record.quality.interiorValid === true,
        inletValid: record.quality.inletValid === true,
        resistanceProbeValid: record.quality.resistanceProbeValid === true
      }
    });
  }
  return [...byKey.values()].sort((a, b) => a.t - b.t);
}

/** Ajoute un échantillon, dédoublonné par session et horodatage. */
export function appendLiveSensorSample(records, sample) {
  if (!sample) return normalizeLiveSensorSamples(records);
  return normalizeLiveSensorSamples([...normalizeLiveSensorSamples(records), sample]);
}

/** Fusionne deux ensembles d'échantillons en conservant les sessions et l'ordre temporel. */
export function mergeLiveSensorSamples(current = [], imported = [], maxTimestamp = Date.now()) {
  const eligible = [...normalizeLiveSensorSamples(current), ...normalizeLiveSensorSamples(imported)]
    .filter(record => record.t <= maxTimestamp);
  return normalizeLiveSensorSamples(eligible);
}
