/**
 * Contexte d'analyse partagé pour un rendu historique donné.
 * Les fonctions métier restent dans leurs modules spécialisés ; ce module
 * orchestre une seule fois les résultats consommés par les panneaux et l'assistant.
 */
import {
  buildHygrometricDiagnosis,
  analyzeHygrometricPeriods,
  summarizeDailyTrends,
  analyzeHourlyPatterns,
  detectRapidChanges,
  analyzeSpeedLevels,
  analyzeSpeedTimeContext,
  summarizeEnergyReadiness,
  summarizeOperatingReference,
  summarizeRawVmiMode,
  summarizeRawVmiSpeed,
  summarizeTemperatureLimit
} from './analysis.js';
import { summarizeDataQuality } from './data-quality.js';
import { analyzeSeasonalVentilation } from './seasonal-advice.js';
import { summarizeFanEnergyEstimate, summarizeFanEnergyByManualMode } from './energy-estimate.js';
import { summarizeDailyEnergyClimateContext } from './energy-climate.js';
import { summarizeWeeklyDiagnostic } from './weekly-diagnostic.js';

/**
 * Calcule les analyses communes à l'assistant et aux panneaux de l'application.
 * Les seuils distincts des deux comparaisons horaires sont volontairement conservés.
 * @param {Array<object>} data Historique sélectionné pour le rendu.
 * @param {{targetRH?:number,minSamples?:number}} options Paramètres configurables.
 * @returns {object} Résultats métier réutilisables pendant ce rendu.
 */
const contextCache = new WeakMap();

export function buildVmiAnalysisContext(data, { targetRH = 50, minSamples = 10 } = {}) {
  const rows = Array.isArray(data) ? data : [];
  const cached = contextCache.get(rows);
  if (cached && cached.targetRH === targetRH && cached.minSamples === minSamples) return cached.result;
  const result = {
    hygrometricDiagnosis: buildHygrometricDiagnosis(rows),
    dataQuality: summarizeDataQuality(rows),
    hygrometricPeriods: analyzeHygrometricPeriods(rows, { threshold: 1, maxGapHours: 2 }),
    dailyTrends: summarizeDailyTrends(rows),
    hourlyPatterns: analyzeHourlyPatterns(rows, 3),
    rapidChanges: detectRapidChanges(rows),
    speedLevels: analyzeSpeedLevels(rows, minSamples, targetRH),
    speedTimeAssistant: analyzeSpeedTimeContext(rows, { minSamples: 10, minDays: 5 }),
    speedTimePanel: analyzeSpeedTimeContext(rows, { minSamples: 5, minDays: 2 }),
    seasonalVentilation: analyzeSeasonalVentilation(rows),
    fanEnergyEstimate: summarizeFanEnergyEstimate(rows),
    fanEnergyByMode: summarizeFanEnergyByManualMode(rows),
    dailyEnergyClimate: summarizeDailyEnergyClimateContext(rows),
    weeklyDiagnostic: summarizeWeeklyDiagnostic(rows),
    energyReadiness: summarizeEnergyReadiness(rows),
    operatingReference: summarizeOperatingReference(rows),
    rawVmiMode: summarizeRawVmiMode(rows),
    rawVmiSpeed: summarizeRawVmiSpeed(rows),
    temperatureLimit: summarizeTemperatureLimit(rows)
  };
  contextCache.set(rows, { targetRH, minSamples, result });
  return result;
}
