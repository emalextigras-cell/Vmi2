/** @typedef {import('../types/vmi-types.js').VmiRecord} VmiRecord */
/** @typedef {import('../types/vmi-types.js').UnknownRecord} UnknownRecord */

/** Fonctions pures de nettoyage et de conservation de l'historique local. */
import { MIN_VALID } from './date-utils.js';

/** Déduplique des relevés triés par horodatage selon les champs pertinents à l'analyse.
 * Les lignes doivent être triées par t croissant ; le premier relevé d'un groupe
 * identique est conservé et un groupe contradictoire est entièrement écarté.
 * @template {{t?: number}} T
 * @param {T[]} rows Relevés ordonnés par horodatage.
 * @param {(row:T)=>unknown} fingerprint Valeurs qui définissent l'identité métier d'un relevé.
 * @returns {{rows:T[],duplicateTimestampCount:number,conflictingTimestampCount:number}} Résultat dédupliqué et compteurs.
 */
/** Filtre les relevés dont l'horodatage est une date JavaScript valide et les trie par ordre croissant.
 * Retourne toujours un nouveau tableau ; les relevés sources ne sont pas modifiés.
 * @template {{t:number}} T
 * @param {T[]} records Relevés à ordonner.
 * @returns {T[]} Relevés datés et triés chronologiquement.
 */
export function sortValidTimestampRows(records) {
  return (Array.isArray(records) ? records : [])
    .filter(row => Number.isFinite(row?.t) && Number.isFinite(new Date(row.t).getTime()))
    .sort((a, b) => a.t - b.t);
}

export function deduplicateByRelevantValues(rows, fingerprint) {
  const groups = [];
  for (const row of rows) {
    const last = groups[groups.length - 1];
    if (last && last.timestamp === row.t) last.rows.push(row);
    else groups.push({ timestamp: row.t, rows: [row] });
  }
  const unique = [];
  let duplicateTimestampCount = 0, conflictingTimestampCount = 0;
  for (const group of groups) {
    if (group.rows.length > 1) duplicateTimestampCount++;
    const signatures = new Set(group.rows.map(row => JSON.stringify(fingerprint(row))));
    if (signatures.size > 1) {
      conflictingTimestampCount++;
      continue;
    }
    unique.push(group.rows[0]);
  }
  return { rows: unique, duplicateTimestampCount, conflictingTimestampCount };
}



function normalizeInstallDateKey(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  let year, month, day;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const french = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (iso) [, year, month, day] = iso.map(Number);
  else if (french) [, day, month, year] = french.map(Number);
  else return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function rawCalendarDateKey(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s|$)/.exec(value.trim());
  if (!match) return null;
  const day = Number(match[1]), month = Number(match[2]), year = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Détermine si la date de référence d'un relevé précède la date d'installation.
 * Les relevés corrigés utilisent leur horodatage reconstruit ; les autres utilisent
 * la date brute VMI+ afin de ne pas confondre une horloge VMI fausse avec une date réelle.
 */
export function isFactoryTestRecord(record, installDate) {
  if (record?.factoryTest === true) return true;
  const installDay = normalizeInstallDateKey(installDate);
  if (!installDay) return false;
  let referenceDay;
  if (record?.fixed === true && Number.isFinite(record.t) && Number.isFinite(new Date(record.t).getTime())) {
    const date = new Date(record.t);
    const year = date.getFullYear(), month = date.getMonth() + 1, day = date.getDate();
    referenceDay = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  } else {
    referenceDay = rawCalendarDateKey(record?.rk);
  }
  return Boolean(referenceDay && referenceDay < installDay);
}

/** Marque les essais d'usine sans modifier les objets d'origine ni leur horodatage. */
export function markFactoryTestRecords(records, installDate) {
  if (!Array.isArray(records)) return [];
  return records.map(record => isFactoryTestRecord(record, installDate) && record?.factoryTest !== true
    ? { ...record, factoryTest: true }
    : record);
}

/**
 * La date brute rk fait foi pour les nouveaux relevés : les anciens relevés
 * déjà validés par une correction d'horloge restent conservés.
 */
/** Vérifie l'éligibilité temporelle d'un relevé sans modifier sa date.
 * @param {Partial<VmiRecord> & {rk?: string}} record Relevé à vérifier.
 * @param {number} [minValid] Timestamp minimal accepté pour les dates corrigées.
 * @returns {boolean} true si le relevé peut être conservé.
 */
export function isRawDateEligible(record, minValid = MIN_VALID) {
  if (record?.factoryTest === true) return false;
  if (!record || !Number.isFinite(record.t) || !Number.isFinite(new Date(record.t).getTime())) return false;
  if (record.fixed === true) return record.t >= minValid;
  if (typeof record.rk === 'string' && record.rk.trim()) {
    const match = record.rk.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s/);
    if (match) {
      const day = Number(match[1]);
      const month = Number(match[2]);
      const year = Number(match[3]);
      const calendarDate = new Date(Date.UTC(year, month - 1, day));
      if (calendarDate.getUTCFullYear() !== year ||
          calendarDate.getUTCMonth() !== month - 1 ||
          calendarDate.getUTCDate() !== day) return false;
      return year >= 2025;
    }
  }
  // Sans date brute, conserver le relevé : l’horodatage peut rester vérifiable.
  return true;
}

/** Filtre les relevés selon leur date brute et leur horodatage maximal.
 * @param {VmiRecord[]} records Relevés à filtrer.
 * @param {number} [minValid] Timestamp minimal accepté pour les dates corrigées.
 * @param {number} [maxTimestamp] Timestamp maximal accepté.
 * @returns {VmiRecord[]} Relevés temporellement admissibles.
 */
export function filterRawDateHistory(records, minValid = MIN_VALID, maxTimestamp = Date.now()) {
  return (Array.isArray(records) ? records : []).filter(record =>
    isRawDateEligible(record, minValid) && record.t >= minValid && record.t <= maxTimestamp
  );
}
/** Filtre les relevés vides puis limite la taille de l'historique.
 * @param {VmiRecord[]} records Relevés à conserver.
 * @param {number} maxRecords Nombre maximal de relevés.
 * @returns {{records: VmiRecord[], removed: number}} Historique conservé et nombre retiré.
 */
export function pruneHistory(records, maxRecords) {
  const valid = (Array.isArray(records) ? records : []).filter(record =>
    record && (record.st != null || record.sh != null || record.tExt != null || record.te != null ||
      record.he != null || record.rpm != null || record.t1 != null || record.h1 != null ||
      record.debit != null || record.vmiSpeedRaw != null || record.vmiAbsP0 != null || record.vmiAbsP1 != null ||
      record.filterIndexPct != null || record.vmiPwmRaw != null || record.vmiModeRaw != null ||
      record.volumeRaw != null || record.consDpRaw != null || record.fil != null ||
      record.eventRaw != null || record.consResRaw != null || record.consHydroRRaw != null ||
      record.consTmaxRaw != null || record.kmoteurRaw != null || record.jmoteurRaw != null ||
      record.kreseauRaw != null || record.jreseauRaw != null || record.motorPressureRaw != null ||
      record.offsetPressureRaw != null || record.operatingPctRaw != null || record.operatingPct2Raw != null ||
      record.dcintRaw != null || record.seasonRaw != null || record.systemStateRaw != null ||
      record.failureRaw != null)
  );
  const limit = Number.isFinite(maxRecords) ? Math.max(0, Math.floor(maxRecords)) : valid.length;
  const removed = Math.max(0, valid.length - limit);
  return { records: removed ? valid.slice(removed) : valid, removed };
}

/**
 * Complète un relevé existant avec les valeurs non nulles d'une nouvelle source.
 * Les champs déjà renseignés sont conservés si la nouvelle source ne les fournit pas.
 */
/** Fusionne deux relevés en conservant les valeurs connues en cas de transfert partiel.
 * @param {Partial<VmiRecord>|null|undefined} existing Relevé déjà stocké.
 * @param {Partial<VmiRecord>|null|undefined} incoming Relevé entrant.
 * @returns {Partial<VmiRecord>|null|undefined} Relevé fusionné.
 */
export function mergeRecordFields(existing, incoming) {
  if (!existing) return incoming;
  if (!incoming) return existing;
  const merged = { ...existing };
  for (const [key, value] of Object.entries(incoming)) {
    if (value != null) merged[key] = value;
  }
  // Un transfert partiel ne doit jamais dégrader un relevé déjà complet.
  // Un relevé sans marqueur (CSV/import historique) est considéré comme complet.
  if (Object.hasOwn(existing, 'syncPartial') || Object.hasOwn(incoming, 'syncPartial')) {
    merged.syncPartial = existing.syncPartial === true && incoming.syncPartial === true;
  }
  return merged;
}

/**
 * Fusionne les imports par horodatage sans perdre les champs déjà renseignés.
 * @param {VmiRecord[]} currentRecords Historique déjà stocké.
 * @param {VmiRecord[]} importedRecords Relevés entrants.
 * @param {number} [maxTimestamp] Horodatage maximal de référence.
 * @param {{futureToleranceMs?: number}} [options] Tolérance future facultative, nulle par défaut et plafonnée à 120 secondes.
 * @returns {VmiRecord[]} Historique fusionné et trié.
 */
export function mergeImportedHistory(currentRecords, importedRecords, maxTimestamp = Date.now(), options = {}) {
  const requestedTolerance = Number.isFinite(options.futureToleranceMs)
    ? Math.max(0, Math.floor(options.futureToleranceMs))
    : 0;
  const maxAcceptedTimestamp = maxTimestamp + Math.min(120_000, requestedTolerance);
  const byTimestamp = new Map();
  const archived = [];
  for (const record of (Array.isArray(currentRecords) ? currentRecords : [])) {
    if (!isRawDateEligible(record) || record.t > maxAcceptedTimestamp) {
      archived.push(record);
      continue;
    }
    const existing = byTimestamp.get(record.t);
    byTimestamp.set(record.t, existing ? mergeRecordFields(existing, record) : record);
  }
  const archivedEntries = new Set(archived.map(record => JSON.stringify(record)));
  (Array.isArray(importedRecords) ? importedRecords : []).forEach(record => {
    if (!record || !Number.isFinite(record.t) || !Number.isFinite(new Date(record.t).getTime()) ||
        record.t > maxAcceptedTimestamp) return;
    if (!isRawDateEligible(record)) {
      const serialized = JSON.stringify(record);
      if (!archivedEntries.has(serialized)) {
        archived.push(record);
        archivedEntries.add(serialized);
      }
      return;
    }
    byTimestamp.set(record.t, mergeRecordFields(byTimestamp.get(record.t), record));
  });
  return [...archived, ...byTimestamp.values()].sort((a, b) => {
    const left = Number.isFinite(a?.t) ? a.t : Number.POSITIVE_INFINITY;
    const right = Number.isFinite(b?.t) ? b.t : Number.POSITIVE_INFINITY;
    return left - right;
  });
}
