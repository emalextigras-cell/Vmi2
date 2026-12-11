import { summarizeDataQuality, buildDataQualityMessage } from './data-quality.js';
import { filterAnalyticallyEligibleRecords, getKnownAnalysisExclusion } from './analysis-exclusions.js';
import { isRawDateEligible } from './history.js';
import { MIN_VALID } from './date-utils.js';

/** @typedef {import('../types/vmi-types.js').VmiRecord} VmiRecord */

/**
 * Résume l'état de disponibilité, de qualité et de provenance sans modifier
 * les relevés ni assimiler une provenance inconnue à une source absente.
 * @param {{
 *   history?: VmiRecord[],
 *   analysisHistory?: VmiRecord[],
 *   sourceArchives?: Array<{id?:string}>,
 *   sourceArchivesLoaded?:boolean,
 *   liveSamples?: unknown[],
 *   stateTelemetry?: unknown[],
 *   now?:number,
 *   formatNumber?:(value:number)=>string,
 *   formatTimestamp?:(timestamp:number)=>string
 * }} [input] Données déjà chargées par l'application.
 */
export function buildDataOverview(input = {}) {
  const history = Array.isArray(input.history) ? input.history : [];
  const candidateAnalysisHistory = Array.isArray(input.analysisHistory) ? input.analysisHistory : [];
  const analysisHistory = filterAnalyticallyEligibleRecords(candidateAnalysisHistory);
  const sourceArchives = Array.isArray(input.sourceArchives) ? input.sourceArchives : [];
  const liveSamples = Array.isArray(input.liveSamples) ? input.liveSamples : [];
  const stateTelemetry = Array.isArray(input.stateTelemetry) ? input.stateTelemetry : [];
  const now = Number.isFinite(input.now) ? input.now : Date.now();
  const archiveIndexLoaded = input.sourceArchivesLoaded !== false;
  const archiveIds = new Set(sourceArchives
    .map(archive => archive?.id)
    .filter(id => typeof id === 'string' && id.length > 0));
  const recordsWithArchiveReference = history.filter(record =>
    typeof record?.sourceArchiveId === 'string' && record.sourceArchiveId.length > 0);
  const recordsWithAvailableArchive = recordsWithArchiveReference.filter(record =>
    typeof record.sourceArchiveId === 'string' && archiveIds.has(record.sourceArchiveId));
  const recordsWithMissingArchive = recordsWithArchiveReference.length - recordsWithAvailableArchive.length;
  const recordsWithoutArchiveReference = history.length - recordsWithArchiveReference.length;
  const recordsWithSourceRow = history.filter(record =>
    typeof record?.sourceRow === 'number' &&
    Number.isSafeInteger(record.sourceRow) && record.sourceRow > 0).length;
  let periodStart = null;
  let periodEnd = null;
  for (const record of analysisHistory) {
    const timestamp = record?.t;
    if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) ||
        !Number.isFinite(new Date(timestamp).getTime())) continue;
    periodStart = periodStart == null ? timestamp : Math.min(periodStart, timestamp);
    periodEnd = periodEnd == null ? timestamp : Math.max(periodEnd, timestamp);
  }

  const eligibleRecords = new Set(analysisHistory);
  const rawDateEligibleRecords = new Set(candidateAnalysisHistory);
  const exclusionReasons = {
    factoryTestCount: 0,
    knownAnalysisExclusionCount: 0,
    rawDateIneligibleCount: 0,
    invalidTimestampCount: 0,
    otherCount: 0
  };
  for (const record of history) {
    if (eligibleRecords.has(record)) continue;
    if (record?.factoryTest === true) {
      exclusionReasons.factoryTestCount++;
    } else if (rawDateEligibleRecords.has(record) && getKnownAnalysisExclusion(record)) {
      exclusionReasons.knownAnalysisExclusionCount++;
    } else if (typeof record?.t !== 'number' || !Number.isFinite(record.t) ||
        !Number.isFinite(new Date(record.t).getTime()) ||
        record.t < MIN_VALID || record.t > now) {
      exclusionReasons.invalidTimestampCount++;
    } else if (!isRawDateEligible(record, MIN_VALID)) {
      exclusionReasons.rawDateIneligibleCount++;
    } else {
      exclusionReasons.otherCount++;
    }
  }

  const quality = summarizeDataQuality(analysisHistory);
  const qualityMessage = buildDataQualityMessage(quality, {
    formatNumber: input.formatNumber,
    formatTimestamp: input.formatTimestamp
  });

  return {
    storedCount: history.length,
    eligibleCount: analysisHistory.length,
    excludedCount: Math.max(0, history.length - analysisHistory.length),
    exclusionReasons,
    periodStart,
    periodEnd,
    latestTimestamp: periodEnd,
    sourceArchiveCount: archiveIndexLoaded ? sourceArchives.length : null,
    recordsWithArchiveReferenceCount: recordsWithArchiveReference.length,
    recordsWithAvailableArchiveCount: archiveIndexLoaded ? recordsWithAvailableArchive.length : null,
    recordsWithMissingArchiveCount: archiveIndexLoaded ? recordsWithMissingArchive : null,
    recordsWithoutArchiveReferenceCount: recordsWithoutArchiveReference,
    recordsWithSourceRowCount: recordsWithSourceRow,
    liveSampleCount: liveSamples.length,
    stateTelemetryCount: stateTelemetry.length,
    quality,
    qualityMessage
  };
}
