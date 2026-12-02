/**
 * Résultats partagés des analyses de modes et de fonctionnement.
 */
import {
  analyzeSpeedLevels,
  analyzeSpeedTimeContext,
  summarizeEnergyReadiness,
  summarizeOperatingReference,
  summarizeRawVmiMode,
  summarizeRawVmiSpeed,
  summarizeTemperatureLimit
} from './analysis.js';

/**
 * @param {Array<object>} rows Historique normalisé.
 * @param {{targetRH?:number,minSamples?:number}} options Paramètres des comparaisons.
 * @returns {object} Analyses de fonctionnement communes.
 */
export function buildOperatingAnalysisContext(rows, { targetRH = 50, minSamples = 10 } = {}) {
  return {
    speedLevels: analyzeSpeedLevels(rows, minSamples, targetRH),
    speedTimeAssistant: analyzeSpeedTimeContext(rows, { minSamples: 10, minDays: 5 }),
    speedTimePanel: analyzeSpeedTimeContext(rows, { minSamples: 5, minDays: 2 }),
    energyReadiness: summarizeEnergyReadiness(rows),
    operatingReference: summarizeOperatingReference(rows),
    rawVmiMode: summarizeRawVmiMode(rows),
    rawVmiSpeed: summarizeRawVmiSpeed(rows),
    temperatureLimit: summarizeTemperatureLimit(rows)
  };
}
