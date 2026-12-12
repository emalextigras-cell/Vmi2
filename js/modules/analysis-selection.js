/**
 * Sélectionne indépendamment la période des analyses et celle de l'historique.
 * Les fenêtres relatives sont ancrées sur le dernier relevé admissible, comme l'historique.
 */
import { selectDataRange } from './history-selection.js';
import { filterAnalyticallyEligibleRecords } from './analysis-exclusions.js';

function localDayStart(value) {
  const match = typeof value === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(0);
  date.setHours(0, 0, 0, 0);
  date.setFullYear(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }
  return date.getTime();
}

/**
 * @param {Array<object>} records Historique normalisé.
 * @param {{period?:'24h'|'7d'|'30d'|'season'|'custom',customStart?:string,customEnd?:string,maxTimestamp?:number}} [options]
 * @returns {Array<object>} Relevés de la période demandée.
 */
export function selectAnalysisRange(records, {
  period = '7d',
  customStart = '',
  customEnd = '',
  maxTimestamp = Date.now()
} = {}) {
  // Appliquer la quarantaine avant la sélection : une ligne exclue ne doit
  // jamais déplacer l'ancrage des fenêtres relatives (24 h, 7 j ou 30 j).
  const eligibleRecords = filterAnalyticallyEligibleRecords(records);

  if (period === 'custom') {
    const start = localDayStart(customStart);
    const endStart = localDayStart(customEnd);
    if (start === null || endStart === null || endStart < start) return [];
    const end = new Date(endStart);
    end.setDate(end.getDate() + 1);
    const endExclusive = end.getTime();
    if (!Number.isFinite(endExclusive) || endExclusive <= start) return [];
    return selectDataRange(eligibleRecords, { daysSetting: 0, maxTimestamp })
      .filter(row => row.t >= start && row.t < endExclusive);
  }

  const daysByPeriod = { '24h': 1, '7d': 7, '30d': 30, season: 0 };
  if (!Object.hasOwn(daysByPeriod, period)) return [];
  return selectDataRange(eligibleRecords, {
    daysSetting: daysByPeriod[period],
    maxTimestamp
  });
}
