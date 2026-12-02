/** Dates, constantes et normalisation des valeurs. */
export const DAY=864e5;
/** Formate un timestamp en date civile locale YYYY-MM-DD. */
export const localDateKey=timestamp=>{const d=new Date(timestamp);return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`};
/**
 * Découpe un intervalle [startAt, endAt) aux minuits locaux.
 * Les durées reflètent les journées civiles réelles, y compris les changements d'heure.
 * @param {number} startAt Début inclus, en millisecondes.
 * @param {number} endAt Fin exclue, en millisecondes.
 * @yields {{start:number,end:number,durationMs:number,dateKey:string}} Segment d'un jour local.
 */
export function* localDaySegments(startAt,endAt) {
  if (!Number.isFinite(startAt) || !Number.isFinite(endAt) || !(endAt > startAt)) return;
  let cursor=startAt;
  while(cursor<endAt) {
    const nextDay=new Date(cursor);
    nextDay.setHours(24,0,0,0);
    const segmentEnd=Math.min(endAt,nextDay.getTime());
    if(!(segmentEnd>cursor)) break;
    yield {start:cursor,end:segmentEnd,durationMs:segmentEnd-cursor,dateKey:localDateKey(cursor)};
    cursor=segmentEnd;
  }
}
/** Formate une valeur sur deux caractères.
 * @param {number|string} n Valeur à compléter.
 * @returns {string} Valeur formatée.
 */
export const pad=n=>String(n).padStart(2,'0');
/** Retourne la date locale du jour au format YYYY-MM-DD.
 * @returns {string} Date locale.
 */
export const localDay=()=>localDateKey(Date.now());
/** Retourne le timestamp du début d'un jour local.
 * @param {string} s Date au format YYYY-MM-DD.
 * @returns {number} Timestamp en millisecondes.
 */
export const dayStart=s=>{const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d).getTime()};
/** Décale une date du nombre de jours demandé.
 * @param {string} s Date de départ au format YYYY-MM-DD.
 * @param {number} k Nombre de jours à ajouter ou retirer.
 * @returns {string} Date résultante au format YYYY-MM-DD.
 */
/**
 * Décale une date au calendrier local et renvoie un Date à minuit.
 * @param {Date|number} date Date ou timestamp de départ.
 * @param {number} days Nombre de jours à ajouter ou retirer.
 * @returns {Date} Date locale résultante à minuit.
 */
export const shiftLocalDate=(date,days)=>{
  const d=new Date(date);
  d.setHours(0,0,0,0);
  d.setDate(d.getDate()+days);
  return d;
};
/** Décale une date du nombre de jours demandé.
 * @param {string} s Date de départ au format YYYY-MM-DD.
 * @param {number} k Nombre de jours à ajouter ou retirer.
 * @returns {string} Date résultante au format YYYY-MM-DD.
 */
export const shiftDay=(s,k)=>localDateKey(shiftLocalDate(dayStart(s||localDay()),k).getTime());
/** Retourne les bornes [début, fin) d'une journée civile locale.
 * @param {string} dateKey Date locale au format YYYY-MM-DD.
 * @returns {{start:number,end:number}} Minuit local et minuit local suivant.
 */
export const localDayBounds=dateKey=>{
  const start=dayStart(dateKey);
  return {start,end:shiftLocalDate(start,1).getTime()};
};
/** Formate une valeur numérique pour l'affichage.
 * @param {number} v Valeur à formater.
 * @returns {string} Nombre arrondi ou tiret si non numérique.
 */
export const fmt=v=>Number.isFinite(v)?v.toFixed(1):'–';
/** Convertit une valeur numérique ou textuelle en nombre fini.
 * @param {unknown} v Valeur source.
 * @returns {number|null} Nombre converti ou null.
 */
export const num=v=>{if(typeof v==='number')return Number.isFinite(v)?v:null;if(typeof v!=='string')return null;const n=parseFloat(v.trim().replace(',','.'));return Number.isFinite(n)?n:null};
export const MIN_VALID=new Date(2025,0,1).getTime();
export const HIST_MAX=100000;

/** Formate une durée en millisecondes en jours, heures et minutes.
 * @param {number} milliseconds Durée en millisecondes.
 * @returns {string} Durée lisible.
 */
export function formatDuration(milliseconds) {
  const minutes = Math.round(milliseconds / 60000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days) return days + ' j ' + (hours % 24) + ' h';
  if (hours) return hours + ' h ' + (minutes % 60) + ' min';
  return minutes + ' min';
}
