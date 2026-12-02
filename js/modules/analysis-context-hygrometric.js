/**
 * Résultats partagés des analyses hygrométriques et temporelles.
 */
import { buildHygrometricDiagnosis, analyzeHourlyProfile24h, summarizeDailyPairedHygrometry, summarizeSeasonalPairedHygrometry } from './analysis.js';
import { buildHygrometricPanelContext } from './hygrometric-analysis.js';
import { summarizeDataQuality } from './data-quality.js';

/** @param {Array<object>} rows Historique normalisé. @returns {object} Analyses hygrométriques communes. */
export function buildHygrometricAnalysisContext(rows) {
  const panelContext = buildHygrometricPanelContext(rows);
  return {
    hygrometricDiagnosis: buildHygrometricDiagnosis(rows),
    hourlyProfile24h: analyzeHourlyProfile24h(rows),
    dailyPairedHygrometry: summarizeDailyPairedHygrometry(rows),
    seasonalPairedHygrometry: summarizeSeasonalPairedHygrometry(rows),
    dataQuality: summarizeDataQuality(rows),
    ...panelContext
  };
}
