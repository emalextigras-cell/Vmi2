/**
 * Résultats partagés des analyses hygrométriques et temporelles.
 */
import {
  buildHygrometricDiagnosis,
  analyzeHygrometricPeriods,
  summarizeDailyTrends,
  analyzeHourlyPatterns,
  detectRapidChanges
} from './analysis.js';
import { summarizeDataQuality } from './data-quality.js';

/** @param {Array<object>} rows Historique normalisé. @returns {object} Analyses hygrométriques communes. */
export function buildHygrometricAnalysisContext(rows) {
  return {
    hygrometricDiagnosis: buildHygrometricDiagnosis(rows),
    dataQuality: summarizeDataQuality(rows),
    hygrometricPeriods: analyzeHygrometricPeriods(rows, { threshold: 1, maxGapHours: 2 }),
    dailyTrends: summarizeDailyTrends(rows),
    hourlyPatterns: analyzeHourlyPatterns(rows, 3),
    rapidChanges: detectRapidChanges(rows)
  };
}
