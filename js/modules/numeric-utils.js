/** Extrema numériques calculés sans expansion des éléments en arguments. */
/**
 * Retourne les bornes des valeurs finies ; ignore NaN et les infinis.
 * Renvoie null si le tableau est vide ou ne contient aucune valeur finie.
 * @param {unknown} values Valeurs numériques à examiner.
 * @returns {{min:number,max:number}|null} Bornes numériques, ou null sans valeur exploitable.
 */
export function minMax(values) {
  if (!Array.isArray(values) || values.length === 0) return null;
  let min = Infinity;
  let max = -Infinity;
  let found = false;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    if (value < min) min = value;
    if (value > max) max = value;
    found = true;
  }
  return found ? { min, max } : null;
}
