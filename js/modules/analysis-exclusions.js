/**
 * Quarantaine analytique réversible des relevés identifiés comme doublons
 * de séquences inter-archives à dates calendaires contradictoires.
 *
 * Les enregistrements, leurs dates, les archives sources et les sauvegardes
 * ne sont jamais modifiés. Cette règle cible l'archive et les lignes explicitement
 * vérifiées dans l'audit des 77 copies XLSX du 04/12/2026.
 */
const KNOWN_ANALYSIS_EXCLUSIONS = Object.freeze([
  Object.freeze({
    sourceArchiveId: '6192a3f4e9f5a0b4abbecaeb8e784155c9b9d4f914093073a97ebe51de6d016a',
    sourceFileName: '00_A0_50_48_B4_A3-2026-11-08-21_06.xlsx',
    firstSourceRow: 5,
    lastSourceRow: 81,
    reason: 'duplicate-cross-archive-sequence',
    description: 'Séquence strictement identique retrouvée dans une archive CSV à une date calendaire différente.'
  })
]);

/**
 * Retourne le motif d'exclusion analytique d'un relevé, sans le modifier.
 * @param {unknown} record Relevé historique.
 * @returns {{reason:string,description:string,sourceFileName:string,sourceRow:number}|null}
 */
export function getKnownAnalysisExclusion(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
  const row = /** @type {Record<string, unknown>} */ (record);
  const sourceRow = row.sourceRow;
  if (typeof sourceRow !== 'number' || !Number.isSafeInteger(sourceRow)) return null;
  const rule = KNOWN_ANALYSIS_EXCLUSIONS.find(candidate =>
    row.sourceArchiveId === candidate.sourceArchiveId &&
    row.sourceFileName === candidate.sourceFileName &&
    sourceRow >= candidate.firstSourceRow &&
    sourceRow <= candidate.lastSourceRow
  );
  if (!rule) return null;
  return {
    reason: rule.reason,
    description: rule.description,
    sourceFileName: rule.sourceFileName,
    sourceRow
  };
}

/**
 * Filtre les relevés quarantainés pour les consommateurs analytiques.
 * @template {object} T
 * @param {T[]} records Relevés candidats.
 * @returns {T[]} Nouvel array ; les objets sources restent inchangés.
 */
export function filterAnalyticallyEligibleRecords(records) {
  return (Array.isArray(records) ? records : [])
    .filter(record => getKnownAnalysisExclusion(record) === null);
}

/**
 * Résume les exclusions connues dans l'historique complet.
 * @param {unknown[]} records Historique normalisé.
 * @returns {{count:number,archives:Array<{fileName:string,firstSourceRow:number,lastSourceRow:number,reason:string,description:string,count:number}>}}
 */
export function summarizeKnownAnalysisExclusions(records) {
  const groups = new Map();
  for (const record of Array.isArray(records) ? records : []) {
    const exclusion = getKnownAnalysisExclusion(record);
    if (!exclusion) continue;
    const group = groups.get(exclusion.sourceFileName) || {
      fileName: exclusion.sourceFileName,
      firstSourceRow: exclusion.sourceRow,
      lastSourceRow: exclusion.sourceRow,
      reason: exclusion.reason,
      description: exclusion.description,
      count: 0
    };
    group.firstSourceRow = Math.min(group.firstSourceRow, exclusion.sourceRow);
    group.lastSourceRow = Math.max(group.lastSourceRow, exclusion.sourceRow);
    group.count++;
    groups.set(exclusion.sourceFileName, group);
  }
  const archives = [...groups.values()];
  return {
    count: archives.reduce((total, group) => total + group.count, 0),
    archives
  };
}
