/**
 * Contexte d'analyse partagé pour un rendu historique donné.
 * Les sous-contextes séparent les domaines hygrométrique, fonctionnement et énergie.
 */
import { buildHygrometricAnalysisContext } from './analysis-context-hygrometric.js';
import { buildOperatingAnalysisContext } from './analysis-context-operating.js';
import { buildEnergyAnalysisContext } from './analysis-context-energy.js';
import { analyzeSeasonalVentilation } from './seasonal-advice.js';

const contextCache = new WeakMap();

/**
 * Calcule les analyses communes à l'assistant et aux panneaux de l'application.
 * Les seuils distincts des deux comparaisons horaires sont volontairement conservés.
 * @param {Array<object>} data Historique sélectionné pour le rendu.
 * @param {{targetRH?:number,minSamples?:number}} options Paramètres configurables.
 * @returns {object} Résultats métier réutilisables pendant ce rendu.
 */
export function buildVmiAnalysisContext(data, { targetRH = 50, minSamples = 10 } = {}) {
  const rows = Array.isArray(data) ? data : [];
  const cached = contextCache.get(rows);
  if (cached && cached.targetRH === targetRH && cached.minSamples === minSamples) return cached.result;
  const result = {
    ...buildHygrometricAnalysisContext(rows),
    ...buildOperatingAnalysisContext(rows, { targetRH, minSamples }),
    ...buildEnergyAnalysisContext(rows),
    seasonalVentilation: analyzeSeasonalVentilation(rows)
  };
  contextCache.set(rows, { targetRH, minSamples, result });
  return result;
}
