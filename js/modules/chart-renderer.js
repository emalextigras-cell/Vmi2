/** @typedef {import('../types/vmi-types.js').VmiRecord} VmiRecord */
/** Rendu SVG des graphiques et infobulles tactiles. */
import { absoluteHumidity } from './psychrometry.js';
import { minMax } from './numeric-utils.js';
import { pad, dayStart, shiftDay } from './date-utils.js';
import { isPlausibleHumidity, isPlausibleTemperature, isPlaceholderSensorRecord } from './data-quality.js';
import { isDisplayVmiRecord } from './history-selection.js';
const COLORS=['#286348','#c16b32','#356da5','#8056a8'];
const viewStates=new Map();
/** Réinitialise les états d'affichage des graphiques.
 * @returns {void}
 */
export function resetChartViews(){viewStates.clear();}
const fmtTick=(t,withHour)=>{const d=new Date(t);return withHour?`${pad(d.getDate())}/${pad(d.getMonth()+1)} ${pad(d.getHours())}h`:`${pad(d.getDate())}/${pad(d.getMonth()+1)}/${String(d.getFullYear()).slice(2)}`};
const fmtPoint=(t,daily)=>{const d=new Date(t);return daily?`${pad(d.getHours())}:${pad(d.getMinutes())}`:`${pad(d.getDate())}/${pad(d.getMonth()+1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`};
/* Conserve les relevés tels quels : aucune valeur manquante n'est interpolée.
   Un point absent ou rejeté crée une interruption visible dans la courbe. */
/** Normalise les points d'une série en conservant les trous de données.
 * @param {Array<{t:number, v:number|null, blocked?:boolean, reason?:string}>} points Points de la série.
 * @returns {Array<{t:number, v:number|null, blocked:boolean, reason?:string}>} Points normalisés.
 */
export function fillMissing(points){
 return points.map(p=>({
  t:p.t,
  v:Number.isFinite(p.v)?p.v:null,
  blocked:!!p.blocked||!Number.isFinite(p.v),
  ...(p.reason?{reason:p.reason}:{})
 }));
}
/** Construit l'index trié des instants des points bloqués.
 * @param {Array<{t:number, blocked?:boolean}>} points Points horodatés.
 * @returns {number[]} Instants bloqués triés par ordre croissant.
 */
export function createBlockedTimeIndex(points){
 const blockedTimes=[];
 for(const point of points){
  if(point.blocked&&Number.isFinite(point.t))blockedTimes.push(point.t);
 }
 blockedTimes.sort((a,b)=>a-b);
 return blockedTimes;
}
/** Recherche un point bloqué dans un intervalle ouvert, via un index pré-calculé.
 * @param {number[]} blockedTimes Instants bloqués triés par ordre croissant.
 * @param {number} startTime Début exclusif de l'intervalle.
 * @param {number} endTime Fin exclusive de l'intervalle.
 * @returns {boolean} true si un point bloqué est présent.
 */
function hasBlockedTimeBetween(blockedTimes,startTime,endTime){
 if(Number.isNaN(startTime)||Number.isNaN(endTime)||endTime<=startTime)return false;
 let lo=0,hi=blockedTimes.length;
 while(lo<hi){
  const mid=(lo+hi)>>1;
  if(blockedTimes[mid]<=startTime)lo=mid+1;
  else hi=mid;
 }
 return lo<blockedTimes.length&&blockedTimes[lo]<endTime;
}
/** Indique si un intervalle contient un point marqué comme manquant.
 * Un index fourni en quatrième argument évite de reconstruire la liste à chaque appel.
 * @param {Array<{t:number, blocked?:boolean}>} points Points horodatés.
 * @param {number} startTime Début exclusif de l'intervalle.
 * @param {number} endTime Fin exclusive de l'intervalle.
 * @param {number[]} [blockedTimes] Index trié des instants bloqués.
 * @returns {boolean} true si un point bloqué est présent.
 */
export function hasBlockedBetween(points,startTime,endTime,blockedTimes=createBlockedTimeIndex(points)){
 return hasBlockedTimeBetween(blockedTimes,startTime,endTime);
}

/** Analyse les causes des ruptures sans modifier les points ni la règle de tracé.
 * @param {Array<{t:number,v:number|null,blocked?:boolean,reason?:string}>} points Série chronologique.
 * @returns {{thresholdMs:number,breaks:Array<{from:number,to:number,gapMs:number,reasons:string[]}>}}
 */
export function analyzeSeriesBreaks(points){
 const dts=[];
 for(let i=1;i<points.length&&dts.length<400;i++){
  const delta=points[i].t-points[i-1].t;
  if(Number.isFinite(delta)&&delta>0)dts.push(delta);
 }
 dts.sort((a,b)=>a-b);
 const thresholdMs=Math.max(4*3600000,6*(dts.length?dts[Math.floor(dts.length/2)]:0));
 const valid=[];
 points.forEach((point,index)=>{if(Number.isFinite(point.v))valid.push({point,index});});
 const breaks=[];
 for(let i=1;i<valid.length;i++){
  const previous=valid[i-1],current=valid[i],gapMs=current.point.t-previous.point.t;
  const reasons=[];
  if(gapMs>thresholdMs)reasons.push('time-gap');
  for(let j=previous.index+1;j<current.index;j++){
   const point=points[j];
   if(!point.blocked)continue;
   const reason=['placeholder','invalid','missing'].includes(point.reason)?point.reason:'missing';
   if(!reasons.includes(reason))reasons.push(reason);
  }
  if(reasons.length)breaks.push({from:previous.point.t,to:current.point.t,gapMs,reasons});
 }
 return {thresholdMs,breaks};
}

function continuityDiagnostics(series){
 const labels={ 'time-gap':'intervalle temporel trop long', placeholder:'trame de remplacement 20 °C / 50 %', invalid:'valeur hors plage plausible', missing:'mesure absente' };
 const entries=series.map(item=>({item,analysis:analyzeSeriesBreaks(item.points)}))
  .filter(entry=>entry.analysis.breaks.length);
 if(!entries.length)return '';
 const total=entries.reduce((sum,entry)=>sum+entry.analysis.breaks.length,0);
 const content=entries.map(({item,analysis})=>{
  const counts={};
  analysis.breaks.forEach(entry=>entry.reasons.forEach(reason=>{counts[reason]=(counts[reason]||0)+1;}));
  const summary=Object.entries(counts).map(([reason,count])=>`${count} × ${labels[reason]}`).join(' ; ');
  const examples=analysis.breaks.slice(0,5).map(entry=>{
   const start=new Date(entry.from).toLocaleString('fr-FR'),end=new Date(entry.to).toLocaleString('fr-FR');
   const hours=(entry.gapMs/3600000).toFixed(1).replace('.',',');
   return `<li>${escapeHtml(start)} → ${escapeHtml(end)} (${hours} h) : ${entry.reasons.map(reason=>labels[reason]).join(' + ')}</li>`;
  }).join('');
  const more=analysis.breaks.length>5?`<li>… et ${analysis.breaks.length-5} autre(s) interruption(s)</li>`:'';
  return `<section><strong>${escapeHtml(item.name)}</strong><p>${summary}</p><ul>${examples}${more}</ul></section>`;
 }).join('');
 return `<details class="chart-data chart-continuity"><summary>Comprendre les interruptions (${total})</summary><div class="chart-table-scroll">${content}<p>Une interruption n'est pas corrigée ni interpolée : les relevés bruts restent inchangés.</p></div></details>`;
}
function escapeHtml(value){
 return String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
}
/** Échantillonne une série sur toute sa période, en conservant ses extrémités.
 * @param {Array<{t:number,v:number|null}>} points Points chronologiques.
 * @param {number} [maxPoints=24] Nombre maximal de valeurs à présenter.
 * @returns {Array<{t:number,v:number|null}>} Échantillon réparti sur la période.
 */
export function sampleChartPoints(points,maxPoints=24){
 const valid=(Array.isArray(points)?points:[]).filter(point=>
  Number.isFinite(point?.t)&&Number.isFinite(point?.v));
 if(!Number.isSafeInteger(maxPoints)||maxPoints<2||valid.length<=maxPoints)return valid;
 return Array.from({length:maxPoints},(_,index)=>
  valid[Math.round(index*(valid.length-1)/(maxPoints-1))]);
}

/** Lit les valeurs exactes de toutes les séries à un même horodatage.
 * Une valeur absente reste null ; aucune interpolation n'est effectuée.
 * @param {number} timestamp Instant sélectionné.
 * @param {Array<{name:string,points:Array<{t:number,v:number|null}>}>} series Séries affichées.
 * @returns {{timestamp:number,values:Array<{name:string,value:number|null}>}}
 */
export function buildChartSelection(timestamp,series){
 return {
  timestamp,
  values:series.map(item=>{
   let low=0,high=item.points.length;
   while(low<high){
    const middle=(low+high)>>1;
    if(item.points[middle].t<timestamp)low=middle+1;
    else high=middle;
   }
   const point=item.points[low];
   return {name:item.name,value:point?.t===timestamp&&Number.isFinite(point.v)?point.v:null};
  })
 };
}

function accessibleDataTable(title,series){
 const rows=series.flatMap(item=>sampleChartPoints(item.points).map(point=>
  `<tr><th scope="row">${escapeHtml(item.name)}</th><td>${new Date(point.t).toLocaleString('fr-FR')}</td><td>${point.v.toFixed(2).replace('.',',')}</td></tr>`
 ));
 if(!rows.length)return '';
 const pointCount=series.reduce((sum,item)=>sum+item.points.filter(point=>Number.isFinite(point.v)).length,0);
 return `<details class="chart-data"><summary>Consulter les valeurs en tableau (échantillon réparti sur la période)</summary><div class="chart-table-scroll"><p class="chart-table-note">${pointCount} valeur(s) disponibles. Jusqu’à 24 points par série, répartis du premier au dernier relevé pour représenter toute la période ; les trous restent expliqués séparément.</p><table><caption>${escapeHtml(title)} — valeurs numériques et horodatages</caption><thead><tr><th scope="col">Série</th><th scope="col">Date et heure</th><th scope="col">Valeur</th></tr></thead><tbody>${rows.join('')}</tbody></table></div></details>`;
}

function drawChart(id,title,series,selectedDate,$){
 const el=$(id);
 const view=viewStates.get(id)||{factor:1,center:.5,hiddenSeries:new Set()};
 if(!(view.hiddenSeries instanceof Set))view.hiddenSeries=new Set();
 let visibleSeries=series.filter((item,index)=>!view.hiddenSeries.has(index));
 if(!visibleSeries.length){view.hiddenSeries.clear();visibleSeries=series;}
 viewStates.set(id,view);
 const all=visibleSeries.flatMap(item=>item.points.filter(point=>Number.isFinite(point.v)));
 if(!all.length){el.innerHTML='<p class="note">Pas de données disponibles pour cette période.</p>';return}
 const W=700,H=215,L=48,R=12,T=18,B=30;
 const daily=!!selectedDate;
 const observedBounds=minMax(all.map(point=>point.t));
 let x0,x1;
 if(daily){x0=dayStart(selectedDate);x1=dayStart(shiftDay(selectedDate,1))}
 else{
  if(!observedBounds){el.innerHTML='<p class="note">Aucune date exploitable pour cette période.</p>';return}
  x0=observedBounds.min;x1=observedBounds.max;
  if(x0===x1)x1=x0+3600000;
 }
 const baseX0=x0,baseX1=x1,baseSpan=baseX1-baseX0;
 const viewSpan=baseSpan/view.factor;
 x0=baseX0+(baseSpan-viewSpan)*view.center;x1=x0+viewSpan;
 const valueBounds=minMax(all.map(point=>point.v));
 if(!valueBounds){el.innerHTML='<p class="note">Aucune valeur numérique exploitable pour cette période.</p>';return}
 let y0=valueBounds.min,y1=valueBounds.max;
 if(y0===y1){y0-=1;y1+=1}
 const margin=(y1-y0)*.1;y0-=margin;y1+=margin;
 const X=timestamp=>L+(timestamp-x0)/(x1-x0)*(W-L-R);
 const Y=value=>T+(1-(value-y0)/(y1-y0))*(H-T-B);
 let svg='';
 for(let i=0;i<=4;i++){
  const value=y0+(y1-y0)*i/4,y=Y(value);
  svg+=`<line class="gridline" x1="${L}" x2="${W-R}" y1="${y}" y2="${y}"/><text x="${L-7}" y="${y+3}" text-anchor="end">${value.toFixed(1)}</text>`;
 }
 if(daily){
  for(let hour=0;hour<=24;hour+=3){
   const tick=new Date(x0);tick.setHours(hour,0,0,0);
   const x=X(tick.getTime());
   svg+=`<line class="gridline" x1="${x}" x2="${x}" y1="${T}" y2="${H-B}"/><text x="${x}" y="${H-10}" text-anchor="${hour===0?'start':hour===24?'end':'middle'}">${pad(hour)}h</text>`;
  }
 }else{
  const span=x1-x0,withHour=span<=3*86400000;
  for(let i=0;i<=4;i++){
   const timestamp=x0+span*i/4,x=X(timestamp);
   svg+=`<text x="${x}" y="${H-10}" text-anchor="${i===0?'start':i===4?'end':'middle'}">${fmtTick(timestamp,withHour)}</text>`;
  }
 }
 /* Les trous de mesure et les longues interruptions ne sont jamais interpolés. */
 const gaps=new Map(),blockedIndexes=new Map();
 for(const item of visibleSeries){
  blockedIndexes.set(item,createBlockedTimeIndex(item.points));
  const deltas=[];
  for(let i=1;i<item.points.length&&deltas.length<400;i++)deltas.push(item.points[i].t-item.points[i-1].t);
  deltas.sort((a,b)=>a-b);
  gaps.set(item,Math.max(4*3600000,6*(deltas.length?deltas[Math.floor(deltas.length/2)]:0)));
 }
 for(const item of visibleSeries){
  const points=item.points.filter(point=>typeof point.v==='number'&&Number.isFinite(point.v));
  if(!points.length)continue;
  const gap=gaps.get(item);
  const step=points.length>5000?Math.ceil(points.length/5000):1;
  const selected=points.filter((point,index)=>index%step===0||index===points.length-1);
  let path='',previous=null,segmentLength=0,dots='';
  selected.forEach(point=>{
   const blockedBetween=previous!==null&&hasBlockedBetween(item.points,previous.t,point.t,blockedIndexes.get(item));
   if(previous===null||point.t-previous.t>gap||blockedBetween){
    if(segmentLength===1)dots+=`<circle cx="${X(previous.t).toFixed(1)}" cy="${Y(previous.v).toFixed(1)}" r="1.8" fill="${item.color}"/>`;
    path+=`M${X(point.t).toFixed(1)} ${Y(point.v).toFixed(1)}`;
    segmentLength=1;
   }else{
    path+=`L${X(point.t).toFixed(1)} ${Y(point.v).toFixed(1)}`;
    segmentLength++;
   }
   previous=point;
  });
  if(segmentLength===1&&previous)dots+=`<circle cx="${X(previous.t).toFixed(1)}" cy="${Y(previous.v).toFixed(1)}" r="1.8" fill="${item.color}"/>`;
  svg+=`<path d="${path}" fill="none" stroke="${item.color}" stroke-width="1.8" stroke-linejoin="round"/>${dots}`;
 }
 const controls=series.map((item,index)=>
  `<label class="chart-series-option"><input type="checkbox" data-series-index="${index}" ${view.hiddenSeries.has(index)?'':'checked'}><span class="dot" style="background:${item.color}" aria-hidden="true"></span><span>${escapeHtml(item.name)}</span></label>`
 ).join('');
 const observedPeriod=observedBounds
  ?`${new Date(observedBounds.min).toLocaleString('fr-FR')} → ${new Date(observedBounds.max).toLocaleString('fr-FR')}`
  :'Période indisponible';
 const selectionTimes=Array.from(new Set(visibleSeries.flatMap(item=>item.points
  .map(point=>point.t).filter(timestamp=>Number.isFinite(timestamp))))).sort((a,b)=>a-b);
 const initialIndex=Math.max(0,selectionTimes.length-1);
 el.innerHTML=`<div class="chart-toolbar">
  <fieldset class="chart-series-controls"><legend>Séries affichées</legend>${controls}</fieldset>
  <div class="chart-period-summary"><strong>Période observée</strong><span>${observedPeriod}</span><span>${all.length} valeur(s) · ${visibleSeries.length} série(s) visible(s)</span></div>
  <div class="zoom-controls"><button type="button" data-zoom="out" aria-label="Dézoomer" ${view.factor<=1?'disabled':''}>−</button><span>${view.factor.toFixed(1).replace('.0','')}×</span><button type="button" data-zoom="in" aria-label="Zoomer" ${view.factor>=20?'disabled':''}>+</button><button type="button" data-zoom="left" aria-label="Déplacer vers la gauche" ${view.factor<=1?'disabled':''}>◀</button><button type="button" data-zoom="right" aria-label="Déplacer vers la droite" ${view.factor<=1?'disabled':''}>▶</button><button type="button" data-zoom="reset" ${view.factor<=1?'disabled':''}>Réinitialiser</button></div>
 </div>
 <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(title)}. Période ${escapeHtml(observedPeriod)}. Valeurs et dates accessibles dans le sélecteur et le tableau.">${svg}<line id="${id}Cur" class="gridline" y1="${T}" y2="${H-B}" x1="0" x2="0" style="display:none"/></svg>
 <div class="chart-point-selector"><label for="${id}Point">Sélectionner un instant du graphique (clavier ou tactile)</label><input id="${id}Point" type="range" min="0" max="${Math.max(0,selectionTimes.length-1)}" value="${initialIndex}" step="1" ${selectionTimes.length<=1?'disabled':''}><output id="${id}Selection" for="${id}Point" role="status" aria-live="polite"></output></div>
 <div class="tip" aria-hidden="true"></div>${accessibleDataTable(title,visibleSeries)}${continuityDiagnostics(visibleSeries)}`;
 el.querySelectorAll('[data-zoom]').forEach(button=>button.addEventListener('click',()=>{
  const action=button.dataset.zoom;
  if(action==='in')view.factor=Math.min(20,view.factor*1.6);
  else if(action==='out'){view.factor=Math.max(1,view.factor/1.6);if(view.factor===1)view.center=.5}
  else if(action==='left')view.center=Math.max(0,view.center-.18/view.factor);
  else if(action==='right')view.center=Math.min(1,view.center+.18/view.factor);
  else{view.factor=1;view.center=.5}
  drawChart(id,title,series,selectedDate,$);
 }));
 el.querySelectorAll('[data-series-index]').forEach(input=>input.addEventListener('change',()=>{
  const index=Number(input.dataset.seriesIndex);
  if(input.checked)view.hiddenSeries.delete(index);
  else{
   if(visibleSeries.length<=1){input.checked=true;return}
   view.hiddenSeries.add(index);
  }
  drawChart(id,title,series,selectedDate,$);
 }));
 const svgElement=el.querySelector('svg');
 const tip=el.querySelector('.tip');
 const cursor=el.querySelector('#'+id+'Cur');
 const selectionInput=el.querySelector('#'+id+'Point');
 const selectionOutput=el.querySelector('#'+id+'Selection');
 const renderSelection=(index,announce)=>{
  if(!selectionTimes.length)return;
  const safeIndex=Math.max(0,Math.min(selectionTimes.length-1,index));
  const timestamp=selectionTimes[safeIndex];
  const selection=buildChartSelection(timestamp,visibleSeries);
  const values=selection.values.map(entry=>
   `${entry.name} : ${entry.value===null?'non disponible':entry.value.toFixed(1)}`
  ).join(' · ');
  const message=`${new Date(timestamp).toLocaleString('fr-FR')} · ${values}`;
  selectionInput.value=String(safeIndex);
  selectionOutput.textContent=message;
  selectionOutput.setAttribute('aria-live',announce?'polite':'off');
  tip.textContent=message;
  tip.setAttribute('aria-hidden','false');
  tip.style.display='block';
  const x=X(timestamp);
  cursor.setAttribute('x1',x);cursor.setAttribute('x2',x);cursor.style.display='block';
 };
 selectionInput.addEventListener('input',()=>renderSelection(Number(selectionInput.value),true));
 if(selectionTimes.length)renderSelection(initialIndex,true);
 const move=event=>{
  const rect=svgElement.getBoundingClientRect(),width=rect.width||W;
  const timeValue=x0+((event.clientX-rect.left)*(W/width)-L)/(W-L-R)*(x1-x0);
  let low=0,high=selectionTimes.length;
  while(low<high){
   const middle=(low+high)>>1;
   if(selectionTimes[middle]<timeValue)low=middle+1;
   else high=middle;
  }
  let best=Math.min(low,selectionTimes.length-1);
  if(low>0&&Math.abs(selectionTimes[low-1]-timeValue)<Math.abs(selectionTimes[best]-timeValue))best=low-1;
  if(selectionTimes.length)renderSelection(best,false);
  const container=el.getBoundingClientRect();
  tip.style.left=Math.max(0,Math.min(event.clientX-container.left+8,container.width-tip.offsetWidth-2))+'px';
  tip.style.top='22px';
 };
 svgElement.addEventListener('pointermove',move);
 svgElement.addEventListener('pointerdown',move);
 svgElement.addEventListener('pointerleave',event=>{
  if(event.pointerType==='mouse'){
   tip.style.display='none';tip.setAttribute('aria-hidden','true');cursor.style.display='none';
  }
 });
}
function seriesFor(data,key,name,color,derive=null,invalid=null){
 const points=data.map(r=>{
  const placeholder=isPlaceholderSensorRecord(r);
  const value=placeholder?null:(derive?derive(r):r[key]);
  const isInvalid=!placeholder&&(invalid?invalid(r):false);
  const reason=placeholder?'placeholder':isInvalid?'invalid':!Number.isFinite(value)?'missing':null;
  return {t:r.t,v:value,blocked:!!reason,reason};
 });
 return {name,color,points:fillMissing(points)};
}
/**
 * Prépare le contrat d'entrée du moteur graphique : relevés affichables,
 * triés chronologiquement, sans modifier l'historique source.
 * @param {unknown} data Relevés bruts ou normalisés.
 * @param {string|null} selectedDate Jour affiché, ou null pour toute la période.
 * @returns {import('../types/vmi-types.js').ChartViewModel} Modèle prêt pour le rendu.
 */
export function buildChartViewModel(data, selectedDate = null) {
 const records=(Array.isArray(data)?data:[]).filter(isDisplayVmiRecord).sort((a,b)=>a.t-b.t);
 return { records, selectedDate };
}

/** Met à jour les graphiques à partir d'un modèle d'affichage validé.
 * @param {VmiRecord[]} data Relevés disponibles.
 * @param {string|null} selectedDate Jour affiché, ou null pour toute la période.
 * @param {(id:string)=>HTMLElement|null} $ Fonction de résolution des éléments DOM.
 * @returns {void}
 */
export function renderCharts(data,selectedDate,$){
 const viewModel=buildChartViewModel(data,selectedDate);
 const chartData=viewModel.records;
 const chartDate=viewModel.selectedDate;
 drawChart('chartRH','Humidité relative (%)',[
  seriesFor(chartData,'sh','Salon',COLORS[0],r=>isPlausibleHumidity(r.sh)?r.sh:null,r=>Number.isFinite(r.sh)&&!isPlausibleHumidity(r.sh)),seriesFor(chartData,'h1','Sonde résistances',COLORS[1],r=>isPlausibleHumidity(r.h1)?r.h1:null,r=>Number.isFinite(r.h1)&&!isPlausibleHumidity(r.h1)),seriesFor(chartData,'he','Air entrant',COLORS[2],r=>isPlausibleHumidity(r.he)?r.he:null,r=>Number.isFinite(r.he)&&!isPlausibleHumidity(r.he))],chartDate,$);
 drawChart('chartVmiAbs','Humidité absolue exportée par VMI+ (unité brute non confirmée)',[
  seriesFor(chartData,'vmiAbsP0','P0 sortie résistance',COLORS[1]),
  seriesFor(chartData,'vmiAbsP1','P1 entrée air',COLORS[2])],chartDate,$);
 drawChart('chartHA','Humidité absolue calculée (g/m³)',[
  // Même comparaison que la V13 d'origine : salon contre air entrant.
  // La sonde P0 reste visible dans les graphiques de température et d'humidité relative,
  // mais n'est pas mélangée à cette comparaison psychrométrique.
  seriesFor(chartData,'sh','Salon',COLORS[0],r=>isPlausibleTemperature(r.st)&&isPlausibleHumidity(r.sh)?absoluteHumidity(r.st,r.sh):null,r=>(Number.isFinite(r.st)&&!isPlausibleTemperature(r.st))||(Number.isFinite(r.sh)&&!isPlausibleHumidity(r.sh))),
  seriesFor(chartData,'he','Air entrant',COLORS[2],r=>isPlausibleTemperature(r.te)&&isPlausibleHumidity(r.he)?absoluteHumidity(r.te,r.he):null,r=>(Number.isFinite(r.te)&&!isPlausibleTemperature(r.te))||(Number.isFinite(r.he)&&!isPlausibleHumidity(r.he)))],chartDate,$);
 drawChart('chartTemp','Températures (°C)',[
  // Composition historique V13 : salon, P0 et P1. La température extérieure
  // reste conservée dans les données mais n'élargit pas l'échelle de ce graphique.
  seriesFor(chartData,'st','Salon',COLORS[0],r=>isPlausibleTemperature(r.st)?r.st:null,r=>Number.isFinite(r.st)&&!isPlausibleTemperature(r.st)),
  seriesFor(chartData,'t1','P0 sortie résistance',COLORS[1],r=>isPlausibleTemperature(r.t1)?r.t1:null,r=>Number.isFinite(r.t1)&&!isPlausibleTemperature(r.t1)),
  seriesFor(chartData,'te','P1 entrée air',COLORS[2],r=>isPlausibleTemperature(r.te)?r.te:null,r=>Number.isFinite(r.te)&&!isPlausibleTemperature(r.te))],chartDate,$);
 drawChart('chartRPM','Régime ventilateur (tr/min)',[seriesFor(chartData,'rpm','Régime',COLORS[0])],chartDate,$);
 drawChart('chartDebit','Débit VMI+ (m³/h)',[seriesFor(chartData,'debit','Débit exporté',COLORS[1])],chartDate,$);
}
