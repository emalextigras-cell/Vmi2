/** @typedef {import('../types/vmi-types.js').VmiRecord} VmiRecord */
import { escapeLiveSensorCsvCell } from './live-sensor-capture.js';

const HEADERS = [
  'date_heure','salon_temp_C','salon_HR_pct','temperature_exterieure_vmi_plus_C',
  'salon_HA_calculee_g_m3','salon_rosee_C','sonde1_temp_C','sonde1_HR_pct',
  'vmi_plus_P0_Hum_abs_brute','air_entrant_temp_C','air_entrant_HR_pct',
  'vmi_plus_P1_Hum_abs_brute','air_entrant_HA_calculee_g_m3','regime_tr_min',
  'etat_filtre_brut','indice_encrassement_pct','duree_fonctionnement_j',
  'debit_vmi_plus_brut','vitesse_vmi_plus_code_brut','pwm_vmi_plus_brut',
  'mode_vmi_plus_brut','volume_vmi_plus_m3_brut','cons_dp_vmi_plus_brut',
  'date_brute_vmi_plus','date_reconstruite'
];

/** Sérialise le CSV analytique en conservant les colonnes existantes et la provenance date.
 * @param {VmiRecord[]} rows Relevés éligibles à l'export.
 * @param {{formatTime:(timestamp:number|undefined)=>string,formatNumber:(value:number|null|undefined)=>string,calculatePsychrometry:(record:Partial<VmiRecord>)=>{haIn:number|null,dewIn:number|null,haOut:number|null}}} dependencies Formateurs déjà utilisés par l'interface.
 * @returns {string} CSV au séparateur point-virgule.
 */
export function historyToCsv(rows, { formatTime, formatNumber, calculatePsychrometry }) {
  if (typeof formatTime !== 'function' || typeof formatNumber !== 'function' ||
      typeof calculatePsychrometry !== 'function') {
    throw new TypeError('Les formateurs et le calcul psychrométrique sont obligatoires.');
  }
  const lines = [HEADERS.join(';')];
  for (const record of (Array.isArray(rows) ? rows : [])) {
    const psychrometry = calculatePsychrometry({ st: record.st, sh: record.sh, te: record.te, he: record.he });
    lines.push([
      formatTime(record.t),formatNumber(record.st),formatNumber(record.sh),formatNumber(record.tExt),
      formatNumber(psychrometry.haIn),formatNumber(psychrometry.dewIn),formatNumber(record.t1),
      formatNumber(record.h1),formatNumber(record.vmiAbsP0),formatNumber(record.te),
      formatNumber(record.he),formatNumber(record.vmiAbsP1),formatNumber(psychrometry.haOut),
      formatNumber(record.rpm),formatNumber(record.fil),formatNumber(record.filterIndexPct),
      formatNumber(record.d),formatNumber(record.debit),formatNumber(record.vmiSpeedRaw),
      formatNumber(record.vmiPwmRaw),formatNumber(record.vmiModeRaw),formatNumber(record.volumeRaw),
      formatNumber(record.consDpRaw),escapeLiveSensorCsvCell(record.rk),record.fixed === true ? 'oui' : 'non'
    ].join(';'));
  }
  return lines.join('\r\n');
}
