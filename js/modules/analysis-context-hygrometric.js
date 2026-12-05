/**
 * Résultats partagés des analyses hygrométriques et temporelles.
 */
import { buildHygrometricDiagnosis, analyzeHourlyProfile24h, summarizeDailyPairedHygrometry, summarizeSeasonalPairedHygrometry } from './analysis.js';
import { buildHygrometricPanelContext, prepareHygrometricRows } from './hygrometric-analysis.js';
import { summarizeDataQuality } from './data-quality.js';

/** @param {Array<object>} rows Historique normalisé. @returns {object} Analyses hygrométriques communes. */
export function buildHygrometricAnalysisContext(rows) {
  const inputRows = Array.isArray(rows) ? rows : [];
  const pairedPreparation = prepareHygrometricRows(inputRows);
  const pairedRows = pairedPreparation.rows;
  const panelContext = buildHygrometricPanelContext(inputRows, pairedRows);
  return {
    hygrometricDiagnosis: buildHygrometricDiagnosis(inputRows, {}, pairedPreparation),
    hourlyProfile24h: analyzeHourlyProfile24h(inputRows, 3, pairedRows),
    dailyPairedHygrometry: summarizeDailyPairedHygrometry(inputRows, 3, pairedRows),
    seasonalPairedHygrometry: summarizeSeasonalPairedHygrometry(inputRows, {}, pairedRows),
    dataQuality: summarizeDataQuality(inputRows),
    ...panelContext
  };
}
