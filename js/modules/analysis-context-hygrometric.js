/**
 * Résultats partagés des analyses hygrométriques et temporelles.
 */
import { buildHygrometricDiagnosis } from './analysis.js';
import { buildHygrometricPanelContext } from './hygrometric-analysis.js';
import { summarizeDataQuality } from './data-quality.js';

/** @param {Array<object>} rows Historique normalisé. @returns {object} Analyses hygrométriques communes. */
export function buildHygrometricAnalysisContext(rows) {
  const panelContext = buildHygrometricPanelContext(rows);
  return {
    hygrometricDiagnosis: buildHygrometricDiagnosis(rows),
    dataQuality: summarizeDataQuality(rows),
    ...panelContext
  };
}
