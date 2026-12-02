/**
 * Résultats partagés des analyses énergétiques et des bilans de période.
 */
import { summarizeFanEnergyEstimate, summarizeFanEnergyByManualMode } from './energy-estimate.js';
import { summarizeDailyEnergyClimateContext } from './energy-climate.js';
import { summarizeWeeklyDiagnostic } from './weekly-diagnostic.js';

/** @param {Array<object>} rows Historique normalisé. @returns {object} Analyses énergétiques communes. */
export function buildEnergyAnalysisContext(rows) {
  return {
    fanEnergyEstimate: summarizeFanEnergyEstimate(rows),
    fanEnergyByMode: summarizeFanEnergyByManualMode(rows),
    dailyEnergyClimate: summarizeDailyEnergyClimateContext(rows),
    weeklyDiagnostic: summarizeWeeklyDiagnostic(rows)
  };
}
