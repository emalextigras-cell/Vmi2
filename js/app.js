import { DAY, pad, localDay, dayStart, shiftDay, fmt, num, formatDuration, MIN_VALID, HIST_MAX } from './modules/date-utils.js';
import { pruneHistory, mergeImportedHistory, filterRawDateHistory, markFactoryTestRecords } from './modules/history.js';
import { commitHistorySync } from './modules/history-sync-commit.js';
import { createBackupSnapshot, createBackupSnapshotV2, createBackupSnapshotV3, mergeBackupData, validateBackupPayload } from './modules/backup.js';
import { assertImportFileSize, assertXlsxArchiveBudget } from './modules/import-limits.js';
import { getSourceArchive, listSourceArchives, prepareSourceArchiveRestoreEntries, serializeSourceArchiveForBackup, verifySourceArchive } from './modules/source-archive.js';
import { $, sleep, APP_VERSION } from './modules/core.js';
import { createStore, normalizeStoreSnapshot } from './modules/store.js';
import { requestPersistentStorage } from './modules/storage-persistence.js';
import { fromOldRow, readLegacyLocalStorageHistory } from './modules/legacy-migration.js';
import { median, compareOperatingPeriods } from './modules/analysis.js';
import { buildVmiAnalysisContext } from './modules/analysis-context.js';
import { minMax } from './modules/numeric-utils.js';
import { renderCharts, resetChartViews } from './modules/charts.js';
import { createBluetoothService } from './modules/bluetooth-service.js';
import { SVC_C, CH_C, SVC_T, CH_T } from './modules/bluetooth-protocol.js';
import { createConnectionStatusTracker } from './modules/connection-status.js';
import { createPureventNotificationHandler } from './modules/bluetooth-notification-adapter.js';
import { createHistoryStreamState, markHistoryRows } from './modules/bluetooth-history-stream.js';
import { validateBluetoothHistoryRow } from './modules/bluetooth-history-row.js';
import { armDownloadTimeout, findNewestCounterRecord, classifyHistoryDownloadRow, createHistoryDownloadContext, createHistoryDownloadDiagnostics, formatHistoryDownloadDiagnostics, formatHistoryDownloadStopReason, processHistoryDownloadLine } from './modules/sync.js';
import { createHistoryBackfillSession, selectHistoryBackfillWindow, buildHistoryBackfillCandidateDiagnostics, bindHistoryBackfillCandidateRecords } from './modules/history-backfill.js';
import { parseCell, recFrom, getColumnMapping, findVmiHeaderRowIndex, parseCsvRows, parseVmiImportRows, parseVmiInstallDate, isCsvFile, detectCrossArchiveDateConflicts, partitionConflictingImportRecords, partitionEligibleImportRecords } from './modules/dataio.js';
import { archiveAndImportSource, enqueueSourceImportOperation, SourceImportError } from './modules/source-import.js';
import { fixClock, evaluateCounterBaseline } from './modules/clock-correction.js';
import { absoluteHumidity, psychro, validTemp } from './modules/psychrometry.js';
import { isPlausibleHumidity, isPlausibleTemperature, buildDataQualityMessage } from './modules/data-quality.js';
import { buildDataOverview } from './modules/data-overview.js';
import { renderHygrometricPeriods as renderHygrometricPeriodsView } from './modules/hygrometric-periods-renderer.js';


import { createLiveMeasurementFilters } from './modules/measurement-filter.js';
import { LIVE_SENSOR_CAPTURE_INTERVAL_MS, LIVE_SENSOR_MAX_AGE_MS, getLiveSensorCaptureReadiness, createLiveSensorSample, normalizeLiveSensorSamples, appendLiveSensorSample, escapeLiveSensorCsvCell } from './modules/live-sensor-capture.js';
import { applyAdvancedCommand } from './modules/bluetooth-advanced-commands.js';
import { createStateTelemetryRecord, appendStateTelemetry, normalizeStateTelemetry } from './modules/bluetooth-state-telemetry.js';
import { renderStateTelemetryChart, renderOperatingProfile } from './modules/bluetooth-telemetry-chart.js';

// Garde volontairement fermée jusqu'à validation des registres sur capture VMI+.
const ADVANCED_COMMANDS_ENABLED = false;
import { buildLiveFreshnessText } from './modules/live-freshness.js';
import { formatDiagnosisConfidence } from './modules/diagnostic-confidence.js';
import { renderVmiContextualAssistant, renderVmiAnalysisExplanations, renderVmiRecommendationList, getVmiComplementaryRecommendations } from './modules/assistant-view.js';
import { buildVmiAssistantSummary } from './modules/assistant-summary.js';
import { buildDashboardDecisionSummary } from './modules/dashboard-summary.js';
import { renderDashboardDecisionSummary } from './modules/dashboard-renderer.js';
import { renderTemporalAnalysisDetails } from './modules/temporal-analysis-renderer.js';
import { renderEnergyReadiness } from './modules/energy-readiness-renderer.js';
import { selectDataRange } from './modules/history-selection.js';
import { selectAnalysisRange } from './modules/analysis-selection.js';
import { filterAnalyticallyEligibleRecords, summarizeKnownAnalysisExclusions } from './modules/analysis-exclusions.js';
import { buildHistoryChronology } from './modules/history-chronology.js';
import { renderHistoryChronology as renderHistoryChronologyView } from './modules/history-chronology-renderer.js';
import { buildTechnicalDiagnosticSnapshot, renderTechnicalDiagnostic } from './modules/technical-diagnostic.js';
import { buildAiDiagnosticSnapshot, buildAiDiagnosticExport, formatAiDiagnosticMarkdown, calculateDiagnosticDeltaHA } from './modules/ai-diagnostic-export.js';
import { createBleDiagnosticTracker, formatBleDiagnosticSnapshot } from './modules/bluetooth-diagnostics.js';
import { renderHistoryFreshness, renderRecommendation, renderSeasonalAdvice } from './modules/history-advice-renderer.js';
import { renderFanEnergyEstimate, renderDailyEnergyClimateContext, renderWeeklyDiagnostic } from './modules/energy-analysis-renderer.js';
import { historyToCsv } from './modules/history-csv.js';

/** @typedef {import('./types/vmi-types.js').VmiRecord} VmiRecord */
/** @typedef {import('./types/vmi-types.js').UnknownRecord} UnknownRecord */


if('serviceWorker' in navigator){navigator.serviceWorker.register('sw.js').catch(error=>recordError('Enregistrement du service worker impossible : '+(error?.message||error)))}

/* Le protocole et le transport Bluetooth sont encapsulés dans bluetooth-service.js. */





const errors=[];
function recordError(m){
 errors.push(new Date().toLocaleTimeString('fr-FR')+' '+m);if(errors.length>30)errors.shift();
 const b=$('errBanner');b.textContent='⚠ Une erreur interne est survenue ('+errors.length+'). Touche « Diagnostic » (en bas de page) pour la copier.';b.style.display='block';
}
window.addEventListener('error',e=>recordError('Erreur : '+(e.message||(e.error&&e.error.message)||'inconnue')+(e.filename?' ('+String(e.filename).split('/').pop()+':'+e.lineno+')':'')));
window.addEventListener('unhandledrejection',e=>recordError('Promesse rejetée : '+((e.reason&&e.reason.message)||e.reason)));











let manualCommandPending=false,bluetoothService=null;

/** @type {UnknownRecord} */ let meta={};
let cur={},lastSeen={};
let stateTelemetry=[];
let liveSamples=[];
let sourceArchives=[];
let sourceArchivesLoaded=false;
/** @type {'all'|'imports'|'history'|'live'|'telemetry'} */
let historySourceFilter='all';
let liveCaptureState={active:false,sessionId:null,startedAt:null,nextSampleAt:null,pending:false};
let liveCaptureStartPending=false;
let liveSampleWrite=Promise.resolve();
let stateTelemetryRangeDays=30;
let stateTelemetryWrite=Promise.resolve();
/** @type {VmiRecord[]} */ let hist=[];
let selectedDate=null,daysSetting=30;
/** @type {'24h'|'7d'|'30d'|'season'|'custom'} */
let analysisPeriod='7d',analysisCustomStart='',analysisCustomEnd='';
let logLines=[],dlFrames=0,pendingBackfillOptions=null;
let download={on:false,mode:'incremental',rows:[],buf:'',sigs:new Set(),knownSigs:new Set(),seenSigs:new Set(),bootstrap:false,got:false,lastPacket:0,lastAcceptedHistoryFragment:null,timeout:null,backfillDeadlineTimer:null,backfillSession:null,backfillWindow:null,historyStream:createHistoryStreamState(),integrityGap:false,dataStarted:false,announcedTotalRows:null,diagnostics:createHistoryDownloadDiagnostics(),candidateDiagnostics:[]};
const bleDiagnosticTracker=createBleDiagnosticTracker();
const DB='VMI_PUREVENT_DB_TEST',STORE='data';
const dbStore=createStore({ databaseName: DB, storeName: STORE, onError: message => log(message) });
const { get: dbGet, set: dbSet, setMany: dbSetMany } = dbStore;
const connected=()=>!!(bluetoothService&&bluetoothService.connected());
const liveMeasurementFilters=createLiveMeasurementFilters();

/** Demande la protection du stockage local et informe sans bloquer l'application. */
async function updateStorageProtection(){
 const result=await requestPersistentStorage();
 const status=$('storageProtection');
 if(!status)return;
 const labels={
  persisted:'Stockage persistant accordé par le navigateur.',
  granted:'Stockage persistant activé pour cette application.',
  denied:'Le navigateur a refusé le stockage persistant. Une sauvegarde externe est fortement recommandée.',
  unsupported:'Ce navigateur ne permet pas de demander le stockage persistant.',
  error:'Impossible de vérifier la protection du stockage : '+(result.error||'erreur inconnue')
 };
 status.textContent=labels[result.status]||labels.error;
 status.dataset.state=result.status;
 renderBackupReminder();
}
function renderBackupReminder(){
 const reminder=$('backupReminder');
 if(!reminder)return;
 const last=Number(meta.lastBackupAt)||0;
 const age=last?Date.now()-last:Infinity;
 const due=age>=7*DAY;
 reminder.textContent=due
  ? (last?'Dernière sauvegarde générée il y a plus de 7 jours.':'Aucune sauvegarde externe enregistrée dans cette application.')+' La VMI ne conserve qu’environ 4 semaines de relevés : exporte maintenant le fichier JSON et conserve-le hors de ce navigateur.'
  : 'Dernière sauvegarde générée le '+new Date(last).toLocaleString('fr-FR')+'. Pense à conserver le fichier JSON hors de ce navigateur.';
 reminder.dataset.due=String(due);
}
void updateStorageProtection();
setInterval(renderBackupReminder,60*60*1000);

function showError(e){$('err').textContent=e?String(e.message||e):''}
function persist(key,value,label='Sauvegarde IndexedDB'){
 return dbSet(key,value).catch(error=>{
  const message=label+' impossible : '+(error?.message||error);
  showError(message);log(message);recordError('Échec IndexedDB : '+message);throw error;
 });
}
function persistMany(entries,label='Sauvegarde transactionnelle'){
 return dbSetMany(entries).catch(error=>{
  const message=label+' impossible : '+(error?.message||error);
  showError(message);log(message);recordError('Échec IndexedDB : '+message);throw error;
 });
}
function renderLog(){const p=$('log');p.textContent=logLines.slice(-70).join('\n');p.scrollTop=p.scrollHeight}
function log(s){logLines.push(`${new Date().toLocaleTimeString('fr-FR')} ${s}`);if(logLines.length>300)logLines.shift();if($('logDetails').open)renderLog()}
$('logDetails').addEventListener('toggle',()=>{if($('logDetails').open)renderLog()});
const connectionStatusTracker=createConnectionStatusTracker();
function setStatus(s,isConnected=false){
 const state=connectionStatusTracker.update(s,isConnected);
 $('st').textContent=s;
 $('bleState').textContent=state.label;
 $('bleState').dataset.state=state.state;
 $('connectionLastChange').textContent=state.changedAt
  ? 'Dernier changement d’état : '+new Date(state.changedAt).toLocaleString('fr-FR')+'.'
  : 'Aucun changement d’état enregistré depuis le démarrage de cette session.';
 $('conn').disabled=isConnected||state.state==='connecting'||state.state==='syncing'||state.state==='disconnecting';
 $('disc').disabled=!isConnected||state.state==='disconnecting';
 const overview=$('dashboardConnectionStatus');
 if(overview)overview.textContent=s;
}

/* La lecture IndexedDB ancienne reste ici ; la conversion des lignes est isolée.
   Un état "unavailable" interdit de marquer la migration terminée : l'ancienne base
   n'a alors pas été vérifiée et pourrait encore contenir l’historique à récupérer. */
async function readOldDatabase(){
 if(typeof indexedDB==='undefined'||typeof indexedDB.databases!=='function')return {status:'unavailable'};
 let list;
 try{list=await indexedDB.databases()}catch(e){return {status:'unavailable',error:e}}
 if(!Array.isArray(list))return {status:'unavailable'};
 if(!list.some(d=>d&&d.name==='VMI_DB'))return {status:'absent'};
 let old=null;
 try{
  old=await new Promise((res,rej)=>{const r=indexedDB.open('VMI_DB');r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
  if(!old.objectStoreNames.contains('vmi_store'))return {status:'read',hist:[]};
  const get=k=>new Promise((res,rej)=>{const r=old.transaction('vmi_store','readonly').objectStore('vmi_store').get(k);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
  return {status:'read',hist:await get('vmi_hist')};
 }catch(e){return {status:'unavailable',error:e}}
 finally{if(old)old.close()}
}
async function init(){
 const storedHistory=await dbGet('hist');
 const storedLiveSamples=await dbGet('liveSamples');
 liveSamples=normalizeLiveSensorSamples(storedLiveSamples);
 const storedMeta=await dbGet('meta');
 const storedStateTelemetry=await dbGet('stateTelemetry');
 stateTelemetry=normalizeStateTelemetry(storedStateTelemetry);
 renderStateTelemetryPanel();
 const snapshot=normalizeStoreSnapshot({
  history:storedHistory,meta:storedMeta
 });
 hist=/** @type {VmiRecord[]} */ (snapshot.history);meta=snapshot.meta;
 renderBackupReminder();
 const migrated=await dbGet('migrated');
 // Le marqueur est l'unique preuve d'une migration achevée. Des données déjà présentes
 // ne doivent pas empêcher une nouvelle tentative après une migration interrompue.
 const migrationPending=migrated!==true;
 let migrationCompleted=false;
 if(migrationPending){
  const old=await readOldDatabase();
  if(old.status==='unavailable'){
   $('importInfo').textContent='Migration de l’ancien historique en attente : le navigateur ne permet pas de vérifier l’ancienne base. Les données actuelles sont conservées ; réessaie avec Chrome à jour ou importe une sauvegarde.';
  }else{
   migrationCompleted=true;
   let oldHist=[];
   if(old.status==='read'){
    if(Array.isArray(old.hist))oldHist=old.hist.map(fromOldRow).filter(Boolean);
   }
   if(!oldHist.length){
    const fallback=readLegacyLocalStorageHistory();
    if(fallback.status==='read')oldHist=fallback.rows.map(fromOldRow).filter(Boolean);
    else{
     const message='Récupération de l’ancien historique local impossible : '+String(fallback.error);
     log(message);recordError(message);migrationCompleted=false;
    }
   }
   // Fusion par horodatage : une nouvelle tentative ne remplace jamais un historique
   // plus récent déjà enregistré dans la base de préversion.
   hist=mergeImportedHistory(hist,oldHist);
  }
 }
 hist.sort((a,b)=>(Number.isFinite(a?.t)?a.t:Infinity)-(Number.isFinite(b?.t)?b.t:Infinity));
 // Reclasser l'historique déjà présent à partir de la date d'installation mémorisée.
 hist=markFactoryTestRecords(hist,meta.vmiInstallDate);
 // Initialiser une seule fois la référence persistante à partir du dernier relevé daté.
 // Elle sera ensuite actualisée uniquement après une synchronisation Bluetooth complète.
 if(!meta.counterBaseline){
  const baselineRecord=filterRawDateHistory(hist,MIN_VALID).reverse().find(record=>Number.isFinite(record.d));
  if(baselineRecord){meta.counterBaseline={d:baselineRecord.d,observedAt:baselineRecord.t};await dbSet('meta',meta)}
 }
 if(migrationPending&&migrationCompleted){
  // Les données fusionnées et le marqueur sont validés ensemble : un échec permet une nouvelle tentative.
  await dbSetMany([['hist',hist],['migrated',true]]);
 }else{
  // Si l'ancienne base n'a pas pu être vérifiée, conserver les données courantes sans
  // marquer la migration comme terminée : elle pourra être retentée au prochain démarrage.
  await dbSet('hist',hist);
  // Nettoyage de l’ancien stockage de l’enregistrement direct.
  await dbSet('live',[]);
 }
 render();
 refreshLiveCaptureControls();
}

/* Psychrométrie : approximation de Magnus */














/* Trames */




async function setClock(allowDuringDownload=false){
 if(!connected()){showError('Connecte-toi d’abord à la VMI.');return false}
 if(download.on&&!allowDuringDownload)return false;
 const d=new Date();
 const ok=await bluetoothService.setClock(d);
 $('dlp').textContent=ok?'Heure confirmée par la VMI : '+d.toLocaleString('fr-FR'):'Mise à l’heure écrite, mais accusé protocolaire absent.';
 return ok;
}

function refreshLiveCaptureControls(message=null){
 const start=$('startLiveCapture'),stop=$('stopLiveCapture'),exportButton=$('exportLiveCapture'),status=$('liveCaptureStatus');
 if(start instanceof HTMLButtonElement)start.disabled=!connected()||liveCaptureState.active||liveCaptureStartPending;
 if(stop instanceof HTMLButtonElement)stop.disabled=!liveCaptureState.active;
 if(exportButton instanceof HTMLButtonElement)exportButton.disabled=!liveSamples.length;
 if(status){
  if(message)status.textContent=message;
  else if(liveCaptureState.active){
   const count=liveSamples.filter(sample=>sample.sessionId===liveCaptureState.sessionId).length;
   status.textContent='Capture active · '+count+' relevé(s) dans cette session · un relevé toutes les 5 minutes. Arrêt automatique à la déconnexion.';
  }else{
   status.textContent='Capture inactive · '+liveSamples.length+' relevé(s) conservé(s) localement. Démarre-la manuellement pendant une connexion Bluetooth.';
  }
 }
}
function stopLiveSensorCapture(reason='Capture arrêtée.'){
 if(!liveCaptureState.active){refreshLiveCaptureControls(reason);return;}
 liveCaptureState.active=false;
 liveCaptureState.nextSampleAt=null;
 liveCaptureState.sessionId=null;
 liveCaptureState.startedAt=null;
 refreshLiveCaptureControls(reason+' '+liveSamples.length+' relevé(s) conservé(s).');
}
async function startLiveSensorCapture(){
 if(!connected()){refreshLiveCaptureControls('Connecte-toi à la VMI avant de démarrer la capture.');return}
 if(liveCaptureState.active||liveCaptureStartPending)return;
 liveCaptureStartPending=true;
 refreshLiveCaptureControls('Préparation de la nouvelle session après sauvegarde de la mesure précédente…');
 try{
  // Un arrêt suivi d'un redémarrage ne doit pas construire un snapshot avant la fin
  // de l'écriture précédente, sinon le nouvel array pourrait écraser le dernier échantillon.
  await liveSampleWrite;
  if(!connected()){refreshLiveCaptureControls('Connexion Bluetooth interrompue avant le démarrage.');return}
  const now=Date.now();
  const sessionId=globalThis.crypto?.randomUUID?.()||('capture-'+now.toString(36)+'-'+Math.random().toString(36).slice(2,10));
  liveCaptureState={active:true,sessionId,startedAt:now,nextSampleAt:now,pending:false};
  refreshLiveCaptureControls('Capture démarrée. Première mesure dès que les trois flux Bluetooth sont frais.');
  void tickLiveSensorCapture(now);
 }finally{
  liveCaptureStartPending=false;
  refreshLiveCaptureControls();
 }
}
async function tickLiveSensorCapture(now=Date.now()){
 if(!liveCaptureState.active||liveCaptureState.pending||now<(liveCaptureState.nextSampleAt??Infinity))return;
 if(!connected()){stopLiveSensorCapture('Connexion Bluetooth interrompue : capture arrêtée.');return}
 const readiness=getLiveSensorCaptureReadiness({now,cur,lastSeen});
 if(!readiness.ready){
  liveCaptureState.nextSampleAt=now+5000;
  refreshLiveCaptureControls('Capture active · en attente de mesures fraîches : '+readiness.reasons.join(' ; ')+'.');
  return;
 }
 const sample=createLiveSensorSample({now,sessionId:liveCaptureState.sessionId,cur,lastSeen});
 if(!sample){
  liveCaptureState.nextSampleAt=now+5000;
  refreshLiveCaptureControls('Capture active · échantillon non valide, nouvelle tentative dans 5 secondes.');
  return;
 }
 const next=appendLiveSensorSample(liveSamples,sample);
 liveCaptureState.pending=true;
 const snapshot=next;
 liveSampleWrite=liveSampleWrite.then(async()=>{
  await persist('liveSamples',snapshot,'Enregistrement des captures Bluetooth');
  liveSamples=snapshot;
  liveCaptureState.nextSampleAt=sample.t+LIVE_SENSOR_CAPTURE_INTERVAL_MS;
  refreshLiveCaptureControls('Mesure enregistrée à '+new Date(sample.t).toLocaleTimeString('fr-FR')+'. Prochaine capture dans 5 minutes.');
 }).catch(error=>{
  liveCaptureState.nextSampleAt=Date.now()+5000;
  refreshLiveCaptureControls('Échec de sauvegarde de la capture : '+(error?.message||error)+'. Nouvelle tentative dans 5 secondes.');
 }).finally(()=>{liveCaptureState.pending=false});
 await liveSampleWrite;
}
function exportLiveSensorSamplesCsv(){
 if(!liveSamples.length){refreshLiveCaptureControls('Aucune capture Bluetooth à exporter.');return}
 const fields=['Date','Session','Temp salon filtrée °C','HR salon filtrée %','Temp salon brute °C','HR salon brute %','Temp sonde 1 filtrée °C','HR sonde 1 filtrée %','Temp sonde 1 brute °C','HR sonde 1 brute %','Temp air entrant filtrée °C','HR air entrant filtrée %','Temp air entrant brute °C','HR air entrant brute %','Code vitesse brut','Boost','Vacances','Renouvellement brut','Renouvellement vol/h','Débit m3/h','Débit fixe','Horodatage salon','Horodatage sondes','Horodatage état'];
 const cell=escapeLiveSensorCsvCell;
 const rows=[fields.map(cell).join(';')];
 for(const sample of liveSamples){
  rows.push([
   fmtLocal(sample.t),sample.sessionId,sample.st,sample.sh,sample.stRaw,sample.shRaw,sample.t1,sample.h1,sample.t1Raw,sample.h1Raw,sample.te,sample.he,sample.teRaw,sample.heRaw,
   sample.rawSpeed,sample.boost,sample.holiday,sample.renewal,sample.airChangesPerHour,
   sample.airflowM3h,sample.fixedAirflow,
   fmtLocal(sample.sourceTimestamps.salon),fmtLocal(sample.sourceTimestamps.probes),fmtLocal(sample.sourceTimestamps.state)
  ].map(cell).join(';'));
 }
 downloadText(rows.join('\r\n'), 'vmi-captures-bluetooth-'+localDay()+'.csv','text/csv;charset=utf-8');
 refreshLiveCaptureControls(liveSamples.length+' capture(s) exportée(s) en CSV.');
}
$('startLiveCapture').onclick=startLiveSensorCapture;
$('stopLiveCapture').onclick=()=>stopLiveSensorCapture('Capture arrêtée manuellement.');
$('exportLiveCapture').onclick=exportLiveSensorSamplesCsv;

function recordStateTelemetry({timestamp,decoded}){
 const record=createStateTelemetryRecord({timestamp,decoded});
 if(!record)return;
 const next=appendStateTelemetry(stateTelemetry,record);
 if(next.at(-1)?.t===stateTelemetry.at(-1)?.t)return;
 stateTelemetry=next;
 renderStateTelemetryPanel();
 const snapshot=stateTelemetry;
 stateTelemetryWrite=stateTelemetryWrite.then(()=>persist('stateTelemetry',snapshot,'Enregistrement du renouvellement Bluetooth')).catch(error=>{
  log('Historique du renouvellement Bluetooth non sauvegardé : '+(error?.message||error));
 });
}

function renderStateTelemetryPanel(){
 stateTelemetryRangeDays=daysSetting;
 const renewalContainer=$('telemetryRenewalChart');
 const airflowContainer=$('telemetryAirflowChart');
 const summaryContainer=$('telemetrySummary');
 const transitionTableContainer=$('telemetryTransitionTable');
 const operatingProfileContainer=$('operatingProfileSummary');
 if(renewalContainer&&airflowContainer&&summaryContainer){
  renderStateTelemetryChart({
   renewalContainer,airflowContainer,summaryContainer,transitionTableContainer,
   records:stateTelemetry,rangeDays:stateTelemetryRangeDays,selectedDate
  });
 }
 if(operatingProfileContainer){
  renderOperatingProfile(operatingProfileContainer,filterRawDateHistory(hist,MIN_VALID),stateTelemetryRangeDays,Date.now(),selectedDate);
 }
}

const handleNotification = createPureventNotificationHandler({
 getDownload:()=>download,
 getCur:()=>cur,
 getLastSeen:()=>lastSeen,
 onStateTelemetry:recordStateTelemetry,
 parseDownloadLine,
 incrementDlFrames:()=>++dlFrames,
 armTimer,
 finishDownload,
 updateLiveMetrics,
 log,
 $,
 filterMeasurement:(key,raw)=>liveMeasurementFilters.filter(key,raw),
 resetMeasurementFilter:key=>liveMeasurementFilters.reset(key),
 onDiagnostic:(category,metadata)=>{bleDiagnosticTracker.record(category,metadata);refreshTechnicalDiagnostic();},
 notifyResponse:(kind,decoded)=>bluetoothService?.notifyResponse(kind,decoded)
});
function onNotification(ev){
 try{handleNotification(ev)}catch(e){log('Erreur de décodage d’une trame : '+(e.message||e));recordError('Décodage d’une trame : '+(e.message||e))}
}
bluetoothService=createBluetoothService({
 sleep,
 onSessionStart:()=>{$('reloadAfterBleStall').hidden=true;bleDiagnosticTracker.reset();refreshTechnicalDiagnostic();},
 onSetupStalled:details=>{
  $('reloadAfterBleStall').hidden=false;
  setStatus('Une opération GATT reste en attente depuis '+Math.round(details.elapsedMs/1000)+' s. Recharge l’application pour réinitialiser cette tentative.');
  log('Opération GATT toujours en attente après '+details.elapsedMs+' ms ; le verrou est conservé.');
 },
 onSetupSettled:()=>{$('reloadAfterBleStall').hidden=true;},
 onSessionEnd:()=>{bleDiagnosticTracker.finish();refreshTechnicalDiagnostic();},
 onDiagnostic:(category,metadata)=>{bleDiagnosticTracker.record(category,metadata);refreshTechnicalDiagnostic();},
 setStatus,
 log,
 showError,
 onNotification,
 getLastStateAt:()=>lastSeen.state,
 isDownloadActive:()=>download.on,
 isCommandPending:()=>manualCommandPending,
 onAutoHistory:()=>autoHistory(),
 onConnected:()=>{
  liveMeasurementFilters.resetAll();
  lastSeen={};
  refreshLiveCaptureControls();
 },
 onSessionCleanup:()=>{
  stopLiveSensorCapture('Déconnexion Bluetooth : capture arrêtée.');
  // Le service appelle ce callback juste avant de libérer la caractéristique GATT.
  const startCaptureButton=$('startLiveCapture');
  const stopCaptureButton=$('stopLiveCapture');
  if(startCaptureButton instanceof HTMLButtonElement)startCaptureButton.disabled=true;
  if(stopCaptureButton instanceof HTMLButtonElement)stopCaptureButton.disabled=true;
  liveMeasurementFilters.resetAll();
  if(download.on)void finishDownload(false,true,true);
  manualCommandPending=false;
  [...document.querySelectorAll('[data-r]'), ...document.querySelectorAll('[data-advanced]')].forEach(control=>control.disabled=download.on);
 },
 onManualConnectRequested:()=>{
  $('conn').disabled=true;
  showError('');
 },
 onManualConnectSettled:isConnected=>{
  if(!isConnected)pendingBackfillOptions=null;
  $('conn').disabled=isConnected;
  refreshLiveCaptureControls();
 }
});

function refreshTechnicalDiagnostic(){
 renderTechnicalDiagnostic($('technicalDiagnostic'),{
  cur,lastSeen,connected:connected(),now:Date.now(),maxAgeMs:35000,
  bleDiagnostics:bleDiagnosticTracker.snapshot()
 });
}
function updateDashboardLiveMeasurements(result){
 const set=(id,value)=>{const element=$(id);if(element)element.textContent=value};
 const value=(raw,unit)=>Number.isFinite(raw)?fmt(raw)+' '+unit:'–';
 set('dashboardLiveIndoorTemp',value(cur.sal_t,'°C'));
 set('dashboardLiveIndoorRH',value(cur.sal_h,'%'));
 set('dashboardLiveIndoorHA',value(result.haIn,'g/m³'));
 set('dashboardLiveIncomingTemp',value(cur.s2_t,'°C'));
 set('dashboardLiveIncomingRH',value(cur.s2_h,'%'));
 set('dashboardLiveIncomingHA',value(result.haOut,'g/m³'));
 set('dashboardLiveDeltaHA',Number.isFinite(result.haIn)&&Number.isFinite(result.haOut)
  ?fmt(result.haIn-result.haOut)+' g/m³':'–');
 const received=[];
 if(Number.isFinite(lastSeen.salon))received.push('salon : '+fmtLocal(lastSeen.salon));
 if(Number.isFinite(lastSeen.probes))received.push('air entrant : '+fmtLocal(lastSeen.probes));
 set('dashboardLiveMeasurementStatus',received.length
  ?'Dernières réceptions Bluetooth — '+received.join(' · ')+
   '. Si la liaison est déconnectée, ces valeurs sont les dernières reçues et non des mesures instantanées.'
  :'Aucune mesure Bluetooth reçue depuis cette connexion.');
}
function updateLiveMetrics(){
 $('sampleAge').textContent=buildLiveFreshnessText(lastSeen);
 const r={st:cur.sal_t,sh:cur.sal_h,te:cur.s2_t,he:cur.s2_h};
 const p=psychro(r);
 updateDashboardLiveMeasurements(p);
 $('haSalon').textContent=fmt(p.haIn);$('haExt').textContent=fmt(p.haOut);$('dew').textContent=fmt(p.dewIn);$('dewExt').textContent=fmt(p.dewOut);
 $('deltaHA').textContent=p.haIn!=null&&p.haOut!=null?fmt(p.haIn-p.haOut):'–';
 $('deltaT').textContent=validTemp(r.st)&&validTemp(r.te)?fmt(r.st-r.te):'–';
 const box=$('hygroAdvice');
 if(p.haIn==null||p.haOut==null){box.className='advice';box.textContent='En attente de mesures valides pour comparer les masses de vapeur d’eau.';return}
 const delta=p.haIn-p.haOut;
 if(delta>1){box.className='advice good';box.textContent=`L’air entrant contient environ ${fmt(delta)} g/m³ de vapeur d’eau en moins que l’air du salon. Dans ces conditions, le renouvellement d’air peut contribuer à réduire l’humidité intérieure.`}
 else if(delta< -1){box.className='advice warn';box.textContent=`L’air entrant contient environ ${fmt(Math.abs(delta))} g/m³ de vapeur d’eau de plus que l’air du salon. Une ventilation accrue ne garantit donc pas un assèchement.`}
 else{box.className='advice';box.textContent='Les humidités absolues sont proches. L’effet asséchant potentiel de l’air entrant est limité à cet instant.'}
}

$('conn').onclick=()=>bluetoothService.connectBLE();
$('disc').onclick=()=>bluetoothService.disconnect();
$('reloadAfterBleStall').onclick=()=>window.location.reload();

/* Boutons de commande : une commande à la fois, avec vérification de l'état renvoyé par la VMI */
const EXPECT={24:v=>['vit',v+1,'Mode manuel '+(v+1)],25:v=>['boost',v,'Boost '+(v?'activé':'arrêté')],26:v=>['hol',v>0,'Mode vacances '+(v?`${v} jour(s)`:'arrêté')]};
document.querySelectorAll('[data-r]').forEach(b=>b.addEventListener('click',async()=>{
 if(manualCommandPending||download.on)return;
 if(!connected()){showError('VMI non connectée.');$('cmdResult').textContent='';return}
 manualCommandPending=true;
 const commandToken=bluetoothService.getSessionToken(),commandDevice=bluetoothService.getDevice();
 const commandIsCurrent=()=>bluetoothService.isSessionCurrent(commandToken,commandDevice)&&connected();
 const controls=[...document.querySelectorAll('[data-r]')];
 controls.forEach(x=>x.disabled=true);
 showError('');
 const reg=Number(b.dataset.r),value=Number(b.dataset.v),[key,expected,label]=EXPECT[reg](value);
 const result=$('cmdResult');
 try{
  while(bluetoothService.isPolling(commandToken)&&commandIsCurrent())await sleep(50);
  if(!commandIsCurrent())return;
  result.textContent='Envoi de la commande à la VMI…';
  const t0=Date.now();
  const sent=await bluetoothService.sendAndWait(reg,value,'state');
  if(!commandIsCurrent()){result.textContent='Connexion interrompue : l’état de la commande n’a pas pu être vérifié.';return}
  if(!sent.written){result.textContent='La commande n’a pas pu être envoyée (voir le journal Bluetooth).';return}
  result.textContent=sent.responded?'Commande envoyée et réponse reçue, vérification de l’état…':'Commande écrite, mais sans réponse typée : tentative de relecture de l’état…';
  if(!commandIsCurrent()){result.textContent='Connexion interrompue : l’état de la commande n’a pas pu être vérifié.';return}
  if(!((lastSeen.state||0)>t0)){
   const readSent=await bluetoothService.sendAndWait(3,0,'state');
   if(!commandIsCurrent()){result.textContent='Connexion interrompue : l’état de la commande n’a pas pu être vérifié.';return}
   if(!readSent.responded)log('La relecture de l’état n’a pas reçu de réponse typée.');
  }
  if(!commandIsCurrent()){result.textContent='Connexion interrompue : l’état de la commande n’a pas pu être vérifié.';return}
  if((lastSeen.state||0)>t0&&cur[key]===expected)result.textContent='✓ Confirmé par la VMI : '+label+'.';
  else if((lastSeen.state||0)>t0)result.textContent='⚠ La VMI a répondu mais l’état affiché n’est pas '+label.toLowerCase()+'. Vérifie sur la VMI ou dans VMI+.';
  else result.textContent='⚠ Commande envoyée mais aucune réponse de la VMI : l’état n’a pas pu être vérifié.';
 }catch(e){
  showError(e);result.textContent='Erreur pendant la commande.';
 }finally{
  if(bluetoothService.getSessionToken()===commandToken){manualCommandPending=false;controls.forEach(x=>x.disabled=download.on)}
 }
}));
const setCommandsDisabled=dis=>[...document.querySelectorAll('[data-r]'), ...document.querySelectorAll('[data-advanced]')].forEach(x=>x.disabled=dis);

async function runAdvancedCommand(action,value,label){
 if(!ADVANCED_COMMANDS_ENABLED){
  $('cmdResult').textContent='Commande avancée bloquée : registre non validé sur cette VMI. Capturer l’action dans VMI+ officielle avant réactivation.';
  return;
 }
 if(manualCommandPending||download.on)return;
 if(!connected()){showError('VMI non connectée.');$('cmdResult').textContent='';return}
 if(action==='preheatSetpoint'&&!confirm('Régler une consigne démarre le préchauffage électrique. Confirmer ?'))return;
 if(action==='preheatPower'&&value===true&&!confirm('Démarrer le préchauffage électrique peut augmenter la consommation jusqu’à 1 800 W. Confirmer ?'))return;
 manualCommandPending=true;
 const commandToken=bluetoothService.getSessionToken(),commandDevice=bluetoothService.getDevice();
 const commandIsCurrent=()=>bluetoothService.isSessionCurrent(commandToken,commandDevice)&&connected();
 const controls=[...document.querySelectorAll('[data-r]'), ...document.querySelectorAll('[data-advanced]')];
 controls.forEach(control=>control.disabled=true);
 showError('');
 const result=$('cmdResult');
 let lastCommandState=null;
 const deps={
  isConnected:commandIsCurrent,
  readState:async()=>{
   const read=await bluetoothService.sendAndWait(0x03,0,'state');
   if(!read.written||!read.responded||!read.response)throw new Error('Lecture d’état Purevent sans réponse valide.');
   return read.response;
  },
  writeCommand:async(register,commandValue)=>{
   const sent=await bluetoothService.sendAndWait(register,commandValue,'state');
   if(!sent.written)throw new Error('Écriture Bluetooth non effectuée.');
   lastCommandState=sent.responded?sent.response:null;
   return sent;
  },
  getLastCommandState:async()=>lastCommandState
 };
 try{
  while(bluetoothService.isPolling(commandToken)&&commandIsCurrent())await sleep(50);
  if(!commandIsCurrent())return;
  result.textContent='Lecture de l’état actuel de la VMI…';
  const outcome=await applyAdvancedCommand(deps,action,value);
  if(!commandIsCurrent()){result.textContent='Connexion interrompue : confirmation impossible.';return}
  result.textContent=(outcome.changed?'✓ Réglage appliqué et confirmé : ':'✓ Déjà dans l’état demandé : ')+label+'.';
  log('Commande avancée confirmée par relecture d’état : '+label+'.');
 }catch(error){
  showError(error);
  result.textContent='⚠ '+(error.message||error);
  log('Commande avancée non confirmée ('+label+') : '+(error.message||error));
 }finally{
  if(commandToken===bluetoothService.getSessionToken()){manualCommandPending=false;controls.forEach(control=>control.disabled=download.on)}
 }
}

document.querySelectorAll('[data-advanced]').forEach(button=>button.addEventListener('click',()=>{
 const action=button.dataset.advanced;
 const value=button.dataset.value==='true'?true:button.dataset.value==='false'?false:Number(button.dataset.value);
 const labels={
  surventilation:value?'Activer la surventilation':'Arrêter la surventilation',
  fixedAirflow:value?'Activer le débit fixe':'Désactiver le débit fixe',
  preheatPower:value?'Démarrer le préchauffage':'Arrêter le préchauffage',
  preheatSetpoint:'Consigne de préchauffage '+value+' °C',
  summerLimit:'Limite estivale '+value+' °C'
 };
 void runAdvancedCommand(action,value,labels[action]);
}));
$('summerLimitApply').addEventListener('click',()=>{
 const value=Number((/** @type {HTMLSelectElement} */ ($('summerLimitInput'))).value);
 void runAdvancedCommand('summerLimit',value,'Limite estivale '+value+' °C');
});
$('preheatSetpointApply').addEventListener('click',()=>{
 const value=Number((/** @type {HTMLSelectElement} */ ($('preheatSetpointInput'))).value);
 void runAdvancedCommand('preheatSetpoint',value,'Consigne de préchauffage '+value+' °C');
});
$('clk').onclick=()=>setClock(false);

/* Correction des dates historiques isolée dans clock-correction.js. */
async function ingest(recs,label,maxTimestamp=Date.now(),options={}){
 const installDate=options.installDate||meta.vmiInstallDate||null;
 hist=markFactoryTestRecords(hist,installDate);
 // Les téléchargements Bluetooth peuvent contenir une horloge VMI ancienne :
 // il faut d'abord reconstruire leur date avec le compteur d, puis classifier.
 const bluetoothHistoryDownload=options.allowPre2020RawDates===true;
 const incomingRecords=bluetoothHistoryDownload?recs:markFactoryTestRecords(recs,installDate);
 const factoryTestRecordsBeforeClock=bluetoothHistoryDownload?[]:incomingRecords.filter(record=>record?.factoryTest===true);
 const operationalRecords=bluetoothHistoryDownload?incomingRecords:incomingRecords.filter(record=>record?.factoryTest!==true);
 const future=operationalRecords.filter(record=>Number.isFinite(record.t)&&record.t>maxTimestamp);
 if(future.length)log(label+' : dates futures reçues ('+future.map(record=>record.rk+' · +'+Math.round((record.t-maxTimestamp)/1000)+' s').join(' ; ')+')');
 const excludedRecords=new Set(Array.isArray(options.excludedRecords)?options.excludedRecords:[]);
 const {fixed,kept,futureDetails,counterReset,counterResetDetails,referenceCount,concordantCount,concordanceRate}=fixClock(operationalRecords,filterRawDateHistory(hist,MIN_VALID,maxTimestamp),MIN_VALID,maxTimestamp,options);
 if(counterReset)log(label+' : discontinuité du compteur d détectée ('+counterResetDetails.current+' après '+counterResetDetails.previousMax+') ; ancien historique exclu des repères. '+(referenceCount?'Nouveau recalage établi avec '+referenceCount+' repère(s) entrant(s).':'Aucun nouveau repère fiable : les anciennes dates ne sont pas corrigées.'));
 else if(referenceCount)log(label+' : repères date/compteur '+concordantCount+'/'+referenceCount+' concordants ('+concordanceRate+' %).');
 if(futureDetails.length)log(label+' : dates futures après correction ('+futureDetails.map(({record,correctedTimestamp})=>record.rk+' · d='+record.d+' · '+new Date(correctedTimestamp).toLocaleString('fr-FR')).join(' ; ')+')');
 const taggedKept=markFactoryTestRecords(kept,installDate);
 let selectedKept=taggedKept;
 let windowExcluded=[];
 if(options.timestampWindow){
  const selection=selectHistoryBackfillWindow(taggedKept,options.timestampWindow);
  selectedKept=selection.inRange;
  windowExcluded=selection.outsideRange.concat(selection.undated);
  if(windowExcluded.length)log(label+' : '+windowExcluded.length+' relevé(s) hors de la fenêtre corrigée demandée, non importés.');
 }
 const keptSet=new Set(kept);
 const discarded=operationalRecords.filter(record=>!keptSet.has(record));
 const factoryTestRecords=[...factoryTestRecordsBeforeClock,...selectedKept.filter(record=>record?.factoryTest===true)];
 const operationalKept=selectedKept.filter(record=>record?.factoryTest!==true);
 const { conflictingEligibleRecords: conflictingKept, importableRecords: importable } =
  partitionEligibleImportRecords(operationalKept,excludedRecords);
 const backfillCandidateDiagnostics=Array.isArray(options.backfillCandidates)
  ? buildHistoryBackfillCandidateDiagnostics(options.backfillCandidates,{
   discardedRecords:discarded,
   windowExcludedRecords:windowExcluded,
   selectedRecords:selectedKept,
   importableRecords:importable,
   conflictingRecords:conflictingKept,
   factoryTestRecords
  })
  : undefined;
 if(discarded.length)log(label+' : lignes écartées par contrôle des dates ('+discarded.map(record=>record.rk+' · d='+record.d+' · brut='+new Date(record.t).toLocaleString('fr-FR')).join(' ; ')+')');
 if(conflictingKept.length)log(label+' : '+conflictingKept.length+' relevé(s) admissible(s) par date exclus de l’historique car leur horodatage est contradictoire ; les lignes sources restent dans l’archive.');
 const metadataToCommit=options.metadataToCommit??(options.installDate&&options.installDate!==meta.vmiInstallDate?{...meta,vmiInstallDate:options.installDate}:undefined);
 const committed=await commitHistorySync({
  currentRecords:hist,
  importedRecords:[...importable,...factoryTestRecords],
  maxTimestamp,
  futureToleranceMs:options.futureToleranceMs,
  maxRecords:HIST_MAX,
  metadata:metadataToCommit,
  persistMany:entries=>persistMany(entries,'Sauvegarde de l’historique')
 });
 hist=committed.history;
 if(metadataToCommit!==undefined)meta=metadataToCommit;
 if(committed.removed)log('Historique limité à '+HIST_MAX+' relevés (les plus anciens supprimés).');
 // Conserver le jour choisi : une synchronisation en arrière-plan ne doit pas réinitialiser les graphiques.
 const lost=discarded.length;
 $('importInfo').textContent=label+' : '+recs.length+' relevés lus'+(factoryTestRecords.length?', dont '+factoryTestRecords.length+' essai(s) d’usine conservé(s) hors analyses':'')+(fixed?', dont '+fixed+' dont la date a été corrigée (horloge de la VMI fausse)':'')+(lost?', '+lost+' écartés (date invalide ou postérieure à la synchronisation)':'')+'.';
 log($('importInfo').textContent);
 render();
 return {counterReset,counterResetDetails,referenceCount,concordantCount,concordanceRate,fixedCount:fixed,keptCount:operationalKept.length,discardedCount:discarded.length,windowExcludedCount:windowExcluded.length,importableCount:importable.length,conflictingEligibleRecordCount:conflictingKept.length,factoryTestCount:factoryTestRecords.length,backfillCandidateDiagnostics};
}

/* Téléchargement de l’historique : on s'arrête au premier relevé déjà connu, puis on coupe la connexion
   pour interrompre le flux de la VMI (elle ne sait pas s'arrêter seule). */

function parseDownloadLine(line){
 processHistoryDownloadLine(line,download,{
  validateRow:validateBluetoothHistoryRow,
  parseDate:parseCell,
  counter:num,
  parseRecord:recFrom,
  onCollected:({record,rawDate,counter})=>{
   if(download.mode==='backfill')download.candidateDiagnostics.push({record,rawDate,counter});
  },
  classifyIncremental:signature=>classifyHistoryDownloadRow(signature,{
   baselineSignatures:download.sigs,knownSignatures:download.knownSigs,
   partialSignatures:download.partialSigs,seenSignatures:download.seenSigs,bootstrap:download.bootstrap
  }),
  classifyBackfill:record=>{
   const decision=download.backfillSession.classify(record,Date.now());
   return {decision,stopReason:download.backfillSession.snapshot().stopReason};
  },
  getBackfillStopReason:()=>download.backfillSession.snapshot().stopReason,
  onRejected:(reason,rawLine)=>log('Ligne historique Bluetooth rejetée ('+reason+') · date brute : '+String(rawLine).split(';',1)[0]),
  onStop:()=>{
   download.stopReason=download.stopReason||download.backfillSession.snapshot().stopReason;
   void finishDownload(false,false,false);
  }
 });
}
function armTimer(){armDownloadTimeout(download,finishDownload)}
function renderBackfillCandidateDiagnostics(candidates){
 const panel=$('backfillCandidateDiagnostics'),content=$('backfillCandidateDiagnosticsContent');
 if(!panel||!content)return;
 if(!Array.isArray(candidates)||!candidates.length){
  panel.hidden=true;content.textContent='';return;
 }
 const outcomes={
  eligible:'admissible à la fusion',
  'outside-window':'hors fenêtre corrigée',
  undated:'date non exploitable',
  discarded:'écarté par contrôle des dates',
  conflict:'conflit d’horodatage',
  'factory-test':'essai d’usine',
  retained:'retenu hors fusion',
  unclassified:'non classé — à examiner'
 };
 content.textContent=candidates.map((candidate,index)=>{
  const corrected=Number.isFinite(candidate.correctedTimestamp)
   ?new Date(candidate.correctedTimestamp).toLocaleString('fr-FR')
   :'indisponible';
  return `${index+1}. Date brute : ${candidate.rawDate||'indisponible'} · d=${candidate.counter??'indisponible'} · date après correction : ${corrected} · recalée : ${candidate.fixed?'oui':'non'} · résultat : ${outcomes[candidate.outcome]||outcomes.unclassified}`;
 }).join('\n');
 panel.hidden=false;
}
async function finishDownload(completeBoundary,timeout=false,interrupted=false){
 if(!download.on)return;
 download.stopReason=download.stopReason||(completeBoundary&&!timeout&&!interrupted&&!download.integrityGap?'complete':timeout?'timeout':interrupted?'interrupted':download.integrityGap?'integrity-gap':'incomplete');
 download.finishedAt=Date.now();
 download.on=false;clearTimeout(download.timeout);clearTimeout(download.backfillDeadlineTimer);
 const count=download.rows.length;
 const complete=!timeout&&!interrupted&&!download.integrityGap&&!(download.invalidRows>0)&&completeBoundary;
 const syncObservedAt=Date.now();
 let ingestResult=null,persistenceError=null,counterAssessment=null;
 try{
  const newestCounterRecord=findNewestCounterRecord(download.rows);
  counterAssessment=complete&&newestCounterRecord
   ? evaluateCounterBaseline({
    baseline:/** @type {{d:number,observedAt:number}|undefined} */ (meta.counterBaseline),
    candidate:/** @type {{d:number,observedAt:number}|null|undefined} */ (meta.counterCandidate),
    currentDays:newestCounterRecord.d,observedAt:syncObservedAt
   })
   : null;
  const nextMeta=complete?{
   ...meta,
   lastSync:syncObservedAt,
   ...(counterAssessment?{
    counterBaseline:counterAssessment.baseline,
    counterCandidate:counterAssessment.candidate
   }:{})
  }:undefined;
  const incomingRows=markHistoryRows(download.rows,complete);
  const backfillCandidates=download.mode==='backfill'
   ? bindHistoryBackfillCandidateRecords(download.candidateDiagnostics,incomingRows)
   : undefined;
  if(count)ingestResult=await ingest(incomingRows,'Téléchargement',syncObservedAt,{
   allowPre2020RawDates:true,
   skipCounterResetDetection:download.mode==='backfill',
   forceCounterReset:counterAssessment?.discontinuity===true,
   counterResetReason:counterAssessment?.reason,
   counterPreviousDays:counterAssessment?.previousDays ?? (/** @type {{d?:number}|undefined} */ (meta.counterBaseline))?.d,
   // La VMI peut dater sa dernière ligne de quelques secondes après la fin locale du transfert.
   // La même tolérance est appliquée jusqu'à la fusion, sans modifier les autres imports.
   futureToleranceMs:30_000,
   timestampWindow:download.backfillWindow||undefined,
   backfillCandidates,
   metadataToCommit:nextMeta
  });
  else if(nextMeta){
   await persist('meta',nextMeta,'Sauvegarde des métadonnées de synchronisation');
   meta=nextMeta;
  }
  if(complete)renderFreshness();
 }catch(error){
  persistenceError=error;
  const message='Synchronisation non validée : sauvegarde IndexedDB impossible ('+(error?.message||error)+').';
  showError(message);log(message);recordError(message);
 }
 renderBackfillCandidateDiagnostics(download.mode==='backfill'?ingestResult?.backfillCandidateDiagnostics:null);
 $('dlh').disabled=false;(/** @type {HTMLButtonElement} */ ($('backfillHistory'))).disabled=false;setCommandsDisabled(false);
 const completionMessage=persistenceError
  ? ' · échec de sauvegarde, synchronisation non validée'
  : download.mode==='backfill'
   ? ` · tentative bornée arrêtée (${formatHistoryDownloadStopReason(download.stopReason || (interrupted?'interrupted':timeout?'timeout':download.integrityGap?'integrity-gap':download.invalidRows>0?'invalid-row':'incomplete'))}${download.integrityGap?' · intégrité lacunaire':''}${download.invalidRows>0?' · lignes invalides':''}) ; ${ingestResult?.keptCount||0} relevé(s) dans la fenêtre corrigée ; les nouveaux relevés restent partiels, les complets existants sont préservés ; couverture non certifiée`
  : download.invalidRows>0
   ? ' · lignes rejetées : synchronisation non certifiée, relance nécessaire'
   : download.integrityGap
    ? ' · lacune détectée : synchronisation non certifiée, relance nécessaire'
    : interrupted
     ? (download.got?' · transfert interrompu, données partielles conservées ; relance la synchronisation':' · transfert interrompu avant réception')
     : completeBoundary
      ? ' · historique synchronisé'
      : timeout
       ? (download.got?' · arrêt après une pause de 20 s':' · aucune réponse de la VMI')
       : (download.bootstrap?' · synchronisation initiale non certifiée':download.sigs.size?' · attention : trou possible avant la dernière ligne mémorisée':' · historique complet');
 $('dlp').textContent=`Terminé : ${count} nouvelles lignes${completionMessage} · ${formatHistoryDownloadDiagnostics(download.diagnostics)}`;
 if(ingestResult) $('dlp').textContent+=` · après correction : ${ingestResult.keptCount} retenues, ${ingestResult.windowExcludedCount} hors fenêtre, ${ingestResult.discardedCount} écartées, ${ingestResult.importableCount} à fusionner, ${ingestResult.conflictingEligibleRecordCount} conflits`;
 if(Number.isSafeInteger(download.announcedTotalRows)) $('dlp').textContent+=` · total annoncé par la VMI : ${download.announcedTotalRows} lignes`;
 if(download.bootstrap&&!complete) $('dlp').textContent+=' · lignes déjà enregistrées ignorées, relance possible pour rechercher les suivantes';
 if(ingestResult?.counterReset){
  $('dlp').textContent+=' · ⚠ discontinuité du compteur détectée';
  $('dlp').textContent+=ingestResult.referenceCount>=2
   ? ` · dates recalées avec ${ingestResult.referenceCount} repères indépendants : vérification conseillée`
   : ' · pas assez de nouveaux repères fiables : dates anciennes laissées non corrigées';
 }
 if((completeBoundary||download.mode==='backfill')&&connected()){
  setStatus(download.mode==='backfill'
   ? 'Tentative de rattrapage arrêtée. Les nouveaux relevés restent partiels ; les relevés complets existants sont préservés. Couverture non certifiée. Déconnexion Bluetooth…'
   : complete?'Synchronisation terminée. Déconnexion Bluetooth…':'Erreur de synchronisation : données non certifiées. Déconnexion Bluetooth…',true);
  bluetoothService.disconnectIntentional();
 }else if(connected()&&(persistenceError||interrupted||timeout||!complete)){
  setStatus('Synchronisation incomplète. Vérifie le journal Bluetooth.',true);
 }else if(connected()){
  setStatus('Synchronisation terminée. Connexion conservée.',true);
 }
}
async function startDownload(auto=false,backfillOptions=null){
 if(!connected()){if(!auto)showError('Connecte-toi d’abord à la VMI.');return}
 if(download.on)return;
 const sessionToken=bluetoothService.getSessionToken();
 const abortDownload=()=>{
  if(download.on)void finishDownload(false,true,true);
 };
 showError('');dlFrames=0;
 const eligibleHistory=filterRawDateHistory(hist,MIN_VALID);
 const syncContext=createHistoryDownloadContext(eligibleHistory);
 const isBackfill=!!backfillOptions;
 const startedAt=Date.now();
 download={on:true,mode:isBackfill?'backfill':'incremental',startedAt,finishedAt:null,stopReason:null,rows:[],buf:'',...syncContext,got:false,lastPacket:startedAt,lastAcceptedHistoryFragment:null,timeout:null,backfillDeadlineTimer:null,
  backfillSession:isBackfill?createHistoryBackfillSession({records:hist,fromTimestamp:backfillOptions.fromTimestamp,toTimestamp:backfillOptions.toTimestamp,maxRows:backfillOptions.maxRows,maxDurationMs:backfillOptions.maxDurationMs,startedAt}):null,
  backfillWindow:isBackfill?{fromTimestamp:backfillOptions.fromTimestamp,toTimestamp:backfillOptions.toTimestamp}:null,
  historyStream:createHistoryStreamState(),integrityGap:false,dataStarted:false,announcedTotalRows:null,diagnostics:createHistoryDownloadDiagnostics(),candidateDiagnostics:[]};
 if(isBackfill)renderBackfillCandidateDiagnostics(null);
 $('dlh').disabled=true;(/** @type {HTMLButtonElement} */ ($('backfillHistory'))).disabled=true;setCommandsDisabled(true);
 $('dlp').textContent=isBackfill?'Tentative de rattrapage manuel en cours…':auto?'Téléchargement automatique de l’historique…':'Démarrage du téléchargement…';
 setStatus('Synchronisation de l’historique VMI en cours…',true);
 // Terminer la requête de lecture déjà en cours avant d'envoyer les registres du flux historique.
 while(bluetoothService.isPolling(sessionToken)&&connected())await sleep(50);
 if(!download.on||sessionToken!==bluetoothService.getSessionToken()){abortDownload();return}
 const sequenceOk=await bluetoothService.startHistoryTransfer({
  beforeCommands:()=>setClock(true),
  isActive:()=>download.on&&connected()
 });
 if(!sequenceOk){abortDownload();return}
 if(isBackfill){
  const remaining=Math.max(0,download.backfillSession.snapshot().deadline-Date.now());
  download.backfillDeadlineTimer=setTimeout(()=>{
   if(!download.on)return;
   download.backfillSession.classify(null,Date.now());
   download.stopReason=download.backfillSession.snapshot().stopReason||'time-limit';
   void finishDownload(false,false,false);
  },remaining);
 }
 armTimer();
}
$('dlh').onclick=()=>startDownload(false);
$('backfillHistory').onclick=()=>{
 if(download.on){showError('Une synchronisation est déjà en cours. Attends sa fin avant de lancer un rattrapage.');return}
 const parseLocalDate=(value,nextDay=false)=>{
  const match=String(value||'').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if(!match)return NaN;
  const year=Number(match[1]),month=Number(match[2]),day=Number(match[3]);
  const date=new Date(year,month-1,day+(nextDay?1:0));
  return date.getTime()-(nextDay?1:0);
 };
 const fromTimestamp=parseLocalDate((/** @type {HTMLInputElement} */ ($('backfillFrom'))).value);
 const toTimestamp=parseLocalDate((/** @type {HTMLInputElement} */ ($('backfillTo'))).value,true);
 const maxRows=Number((/** @type {HTMLInputElement} */ ($('backfillMaxRows'))).value);
 const maxDurationMinutes=Number((/** @type {HTMLInputElement} */ ($('backfillMaxMinutes'))).value);
 if(!Number.isFinite(fromTimestamp)||!Number.isFinite(toTimestamp)||fromTimestamp>toTimestamp||
    !Number.isSafeInteger(maxRows)||maxRows<1||!Number.isSafeInteger(maxDurationMinutes)||maxDurationMinutes<1||maxDurationMinutes>1440){
  showError('Renseigne une fenêtre de dates valide, un plafond entier de relevés et une durée de 1 à 1 440 minutes.');return;
 }
 showError('');
 const options={fromTimestamp,toTimestamp,maxRows,maxDurationMs:maxDurationMinutes*60_000};
 if(connected()){
  startDownload(false,options).catch(error=>{const message='Rattrapage impossible : '+(error.message||error);showError(message);log(message)});
 }else{
  pendingBackfillOptions={...options,expiresAt:Date.now()+120_000};
  $('dlp').textContent='Rattrapage demandé : sélectionne la VMI dans la fenêtre Bluetooth. La demande expire dans 2 minutes.';
  bluetoothService.connectBLE();
 }
};
function autoHistory(){
 if(download.on||!connected())return;
 if(pendingBackfillOptions){
  const pending=pendingBackfillOptions;pendingBackfillOptions=null;
  if(pending.expiresAt>Date.now()){
   const {expiresAt,...options}=pending;
   startDownload(false,options).catch(e=>{const message='Rattrapage impossible : '+(e.message||e);log(message);recordError(message)});
   return;
  }
 }
 startDownload(true).catch(e=>{const message='Téléchargement automatique impossible : '+(e.message||e);log(message);recordError(message)});
}

/* Import tableur */
const XLSX_SOURCES=[{url:'./vendor/xlsx.full.min.js',integrity:'sha384-EnyY0/GSHQGSxSgMwaIPzSESbqoOLSexfnSMN2AP+39Ckmn92stwABZynq1JyzdT'}];
function loadScript(url,integrity,ms=15000){
 return new Promise((res,rej)=>{
  const sc=document.createElement('script');
  const t=setTimeout(()=>{sc.remove();rej(new Error('délai dépassé'))},ms);
  sc.src=url;sc.integrity=integrity;sc.crossOrigin='anonymous';sc.onload=()=>{clearTimeout(t);res()};sc.onerror=()=>{clearTimeout(t);sc.remove();rej(new Error('échec du chargement ou vérification SRI refusée'))};
  document.head.appendChild(sc);
 });
}
let xlsxPromise=null;
function loadXLSX(){
 if(window.XLSX)return Promise.resolve();
 if(!xlsxPromise)xlsxPromise=(async()=>{
  for(const source of XLSX_SOURCES){try{await loadScript(source.url,source.integrity);if(window.XLSX)return}catch(e){log('SheetJS : '+e.message+' ('+source.url+')')}}
  throw new Error('Impossible de charger la bibliothèque Excel locale. Mets à jour le cache de l’application ; l’import CSV reste disponible.');
 })().catch(e=>{xlsxPromise=null;throw e});
 return xlsxPromise;
}
$('fx').onchange=async e=>{
 const input=e.currentTarget instanceof HTMLInputElement?e.currentTarget:null;
 if(!input)return;
 const file=input.files&&input.files[0];if(!file)return;showError('');
 try{
  assertImportFileSize(file,'source');
  $('importInfo').textContent='Archivage du fichier source original…';
  const {archive,result:imported}=await archiveAndImportSource(file,dbStore,async (sourceFile,sourceArchive)=>{
   let rows,spreadsheet=null;
   if(isCsvFile(sourceFile.name)){
    $('importInfo').textContent='Source archivée. Lecture du CSV…';
    rows=parseCsvRows(await sourceFile.text());
   }else{
    $('importInfo').textContent='Source archivée. Vérification du classeur Excel…';
    const xlsxBuffer=await sourceFile.arrayBuffer();
    assertXlsxArchiveBudget(xlsxBuffer);
    $('importInfo').textContent='Classeur valide. Chargement de la bibliothèque Excel…';
    await loadXLSX();spreadsheet=XLSX;
    const wb=XLSX.read(xlsxBuffer,{type:'array',cellDates:false});
    const sheet=wb.Sheets[wb.SheetNames[0]];
    if(!sheet)throw new Error('Aucune feuille trouvée.');
    rows=XLSX.utils.sheet_to_json(sheet,{header:1,raw:true,defval:''});
   }
   const headerIndex=findVmiHeaderRowIndex(rows);
   if(headerIndex<0)throw new Error('En-tête VMI+ introuvable : les colonnes Date, mode et Debit doivent être présentes dans les 20 premières lignes. Aucun relevé n’a été importé.');
   const columnMapping=getColumnMapping(rows[headerIndex],rows[headerIndex-1]);
   const dateOrder=isCsvFile(sourceFile.name)?'day-first':'month-first';
   const parsedInstallDate=parseVmiInstallDate(rows,spreadsheet,{dateOrder});
   const installDate=parsedInstallDate||meta.vmiInstallDate||null;
   const parsed=parseVmiImportRows(rows.slice(headerIndex+1),spreadsheet,columnMapping,{sourceRowOffset:headerIndex+2,dateOrder});
   const records=parsed.records.map(record=>({
    ...record,
    sourceArchiveId:sourceArchive.id,
    sourceFileName:sourceArchive.fileName
   }));
   const dateConflicts=detectCrossArchiveDateConflicts(records,hist);
   if(dateConflicts.length){
    const evidence=dateConflicts.slice(0,4).map(conflict=>
     (conflict.existingFileName||'archive existante')+' ('+conflict.existingDate+') ↔ '+
     sourceArchive.fileName+' ('+conflict.incomingDate+') : '+
     conflict.matchingRecordCount+' relevé(s) strictement identique(s) aux heures '+conflict.matchingTimes.slice(0,6).join(', ')+(conflict.matchingTimes.length>6?'…':'')
    ).join('\n');
    const warning='Conflit de dates probable entre archives :\n'+evidence+
     '\n\nLes mesures et heures correspondent exactement, mais les dates calendaires diffèrent. '+
     'VMI2 ne sait pas déterminer automatiquement quelle date est correcte. Aucune date ne sera corrigée automatiquement. '+
     'Le fichier original vient d’être archivé.\n\nContinuer à intégrer les relevés avec leurs dates d’origine ? '+
     'Choisis Annuler pour conserver uniquement l’archive et ne rien ajouter à l’historique.';
    if(!window.confirm(warning)){
     return {...parsed,records,ingestion:null,installDate,installDateDetected:Boolean(parsedInstallDate),
      conflictingRecordCount:0,dateConflicts,cancelledDueToDateConflict:true};
    }
   }
   const conflictPartition=partitionConflictingImportRecords(records,parsed.conflictingTimestamps);
   const ingestion=await ingest(records,'Import',Date.now(),{installDate,excludedRecords:conflictPartition.conflictingRecords});
   return {...parsed,records,ingestion,installDate,installDateDetected:Boolean(parsedInstallDate),
    conflictingRecordCount:conflictPartition.conflictingRecords.length,dateConflicts,cancelledDueToDateConflict:false};
  });
  if(imported.cancelledDueToDateConflict){
   const details='Import suspendu : conflit de dates entre archives. Aucun relevé n’a été ajouté à l’historique ; le fichier original reste archivé ('+
    archive.metadata.fileName+', SHA-256 '+archive.id.slice(0,12)+'…). Vérifie les dates avant de relancer l’import.';
   $('importInfo').textContent=details;
   log(details);
  }else{
   const installDateLabel=imported.installDate?new Date(imported.installDate+'T00:00:00').toLocaleDateString('fr-FR'):'non renseignée';
   const installDateStatus=imported.installDateDetected?'date d’installation détectée dans le fichier':meta.vmiInstallDate?'date d’installation mémorisée réutilisée':'aucune date d’installation disponible';
   const details=`Source originale archivée : ${archive.metadata.fileName} (${archive.metadata.size} octets, SHA-256 ${archive.id.slice(0,12)}…). Analyse du fichier : ${imported.rowCount} ligne(s) après l’en-tête, ${imported.records.length} relevé(s) parsé(s), ${imported.ingestion.factoryTestCount} essai(s) d’usine conservé(s) hors analyses (${installDateStatus} : ${installDateLabel}), ${imported.ingestion.keptCount} relevé(s) opérationnel(s) admissible(s), ${imported.ingestion.importableCount} transmis à l’historique, ${imported.ingestion.discardedCount} écarté(s) pour date invalide, ancienne ou future, ${imported.blankRows} ligne(s) vide(s), ${imported.invalidDateRows} date(s) invalide(s), ${imported.nonexistentLocalTimeRows} heure(s) locale(s) inexistante(s) (lignes ${imported.nonexistentLocalTimeSourceRows.slice(0,8).join(", ")}), ${imported.unresolvedAmbiguousDateRows} heure(s) répétée(s) non résolue(s) (lignes ${imported.unresolvedAmbiguousSourceRows.slice(0,8).join(", ")}), ${imported.dstAdjustedRows} seconde(s) occurrence(s) DST reconstituée(s), ${imported.noMeasurementRows} ligne(s) sans mesure, ${imported.duplicateTimestampCount} groupe(s) d’horodatage répété(s) dont ${imported.conflictingTimestampCount} contradictoire(s) (${imported.conflictingRecordCount} ligne(s) concernée(s), ${imported.ingestion.conflictingEligibleRecordCount} admissible(s) mais bloquée(s), ${imported.dateConflicts.length} séquence(s) de dates inter-archives détectée(s) et acceptée(s) explicitement).`;
   $('importInfo').textContent=details;
   log(details);
  }
  void updateBackupSourceEstimate();
 }catch(err){
  if(err instanceof SourceImportError){
   showError('Import impossible : '+err.message+' Le fichier original a bien été archivé (SHA-256 '+err.archive.id.slice(0,12)+'…).');
  }else{
   showError('Import impossible : '+err.message+' L’archivage source a échoué ; aucun relevé n’a été importé.');
  }
 }
 await refreshSourceArchiveLibrary();
 input.value='';
};
$('clearImport').onclick=async()=>{if(!confirm('Effacer tout l’historique importé ?'))return;try{await persist('hist',[],'Effacement de l’historique');hist=[];$('importInfo').textContent='';render()}catch(error){showError('Effacement de l’historique impossible : '+(error?.message||error))} };
$('dayPicker').onchange=e=>{if(!(e.currentTarget instanceof HTMLInputElement))return;selectedDate=e.currentTarget.value||null;resetChartViews();render()};
$('clearDay').onclick=()=>{selectedDate=null;$('dayPicker').value='';resetChartViews();render()};
$('prev').onclick=()=>{selectedDate=shiftDay(selectedDate,-1);$('dayPicker').value=selectedDate;resetChartViews();render()};
$('next').onclick=()=>{selectedDate=shiftDay(selectedDate,1);$('dayPicker').value=selectedDate;resetChartViews();render()};
document.querySelectorAll('[data-days]').forEach(b=>b.onclick=()=>{daysSetting=Number(b.dataset.days);selectedDate=null;$('dayPicker').value='';resetChartViews();render()});
$('historySourceFilter').onchange=()=>{
 const value=(/** @type {HTMLSelectElement} */ ($('historySourceFilter'))).value;
 if(value==='all'||value==='imports'||value==='history'||value==='live'||value==='telemetry')historySourceFilter=value;
 render();
};
$('historyCharts').addEventListener('toggle',event=>{
 if((/** @type {HTMLDetailsElement} */ (event.currentTarget)).open)render();
});
Array.from(document.getElementsByTagName('button'))
 .filter(button=>button.hasAttribute('data-analysis-period'))
 .forEach(button=>button.onclick=()=>{
  const period=button.dataset.analysisPeriod;
  if(period==='24h'||period==='7d'||period==='30d'||period==='season')analysisPeriod=period;
  render();
 });
$('applyAnalysisCustomPeriod').onclick=()=>{
 analysisCustomStart=(/** @type {HTMLInputElement} */ ($('analysisCustomStart'))).value;
 analysisCustomEnd=(/** @type {HTMLInputElement} */ ($('analysisCustomEnd'))).value;
 analysisPeriod='custom';
 render();
};
function downloadText(content,name,type,bom=true){
 const blob=new Blob(bom?['\ufeff',content]:[content],{type}),url=URL.createObjectURL(blob),a=document.createElement('a');
 a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function formatArchiveSize(bytes){
 if(!Number.isFinite(bytes)||bytes<0)return 'Taille inconnue';
 return bytes<1024?bytes+' o':bytes<1048576?(bytes/1024).toFixed(1)+' Ko':(bytes/1048576).toFixed(2)+' Mo';
}
function formatArchiveDate(value){
 const date=new Date(value);
 return Number.isFinite(date.getTime())?date.toLocaleString('fr-FR'):'Date inconnue';
}
function setArchiveStatus(node,message,state=''){
 node.textContent=message;
 node.dataset.state=state;
}
async function inspectSourceArchive(id,statusNode){
 try{
  const record=await getSourceArchive(dbStore,id);
  if(!record)throw new Error('Fichier source absent du stockage IndexedDB.');
  const result=await verifySourceArchive(record);
  if(result.valid)setArchiveStatus(statusNode,'Intégrité vérifiée : SHA-256 conforme.','valid');
  else setArchiveStatus(statusNode,'Échec d’intégrité : l’empreinte du fichier ne correspond pas.','error');
  return result.valid?record:null;
 }catch(error){
  setArchiveStatus(statusNode,'Vérification impossible : '+(error?.message||error),'error');
  return null;
 }
}
async function downloadSourceArchive(id,fileName,statusNode,button){
 button.disabled=true;
 try{
  const record=await inspectSourceArchive(id,statusNode);
  if(!record)return;
  const url=URL.createObjectURL(record.blob);
  const anchor=document.createElement('a');
  anchor.href=url;
  anchor.download=fileName||record.fileName||'source-vmi';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1500);
  setArchiveStatus(statusNode,'Intégrité vérifiée ; téléchargement du fichier original lancé.','valid');
 }finally{
  button.disabled=false;
 }
}
async function refreshSourceArchiveLibrary(){
 const list=$('sourceArchiveList'),summary=$('sourceArchiveSummary');
 if(!list||!summary)return;
 const refreshButton=$('refreshSourceArchives');
 const button=refreshButton instanceof HTMLButtonElement?refreshButton:null;
 if(button)button.disabled=true;
 summary.textContent='Lecture des archives sources dans IndexedDB…';
 list.replaceChildren();
 try{
  const archives=await listSourceArchives(dbStore);
  sourceArchives=archives;
  sourceArchivesLoaded=true;
  summary.textContent=archives.length
   ? archives.length+' fichier(s) source original(aux) archivé(s) localement. Les fichiers ne quittent pas cet appareil.'
   : 'Aucun fichier source archivé pour le moment. Les prochains imports CSV/XLS/XLSX seront conservés ici.';
  for(const entry of archives){
   const card=document.createElement('article');
   card.className='source-archive-item';
   const title=document.createElement('h4');
   title.textContent=entry.fileName||'Fichier source sans nom';
   const metaLine=document.createElement('div');
   metaLine.className='source-archive-meta';
   metaLine.textContent=[
    'Format : '+String(entry.format||'inconnu').toUpperCase(),
    'Dernier import : '+formatArchiveDate(entry.lastImportedAt||entry.importedAt),
    'Taille : '+formatArchiveSize(entry.size),
    'Importations : '+(Number.isSafeInteger(entry.importCount)?entry.importCount:1)
   ].join(' · ');
   const hash=document.createElement('div');
   hash.className='source-archive-hash';
   hash.textContent='SHA-256 : '+String(entry.sha256||entry.id||'empreinte indisponible');
   const actions=document.createElement('div');
   actions.className='source-archive-actions';
   const verifyButton=document.createElement('button');
   verifyButton.type='button';
   verifyButton.className='outline';
   verifyButton.textContent='Vérifier l’intégrité';
   const downloadButton=document.createElement('button');
   downloadButton.type='button';
   downloadButton.className='outline';
   downloadButton.textContent='Télécharger l’original';
   const status=document.createElement('p');
   status.className='source-archive-status';
   setArchiveStatus(status,'Intégrité non vérifiée dans cette session.');
   verifyButton.addEventListener('click',async()=>{
    verifyButton.disabled=true;
    try{await inspectSourceArchive(entry.id,status)}
    finally{verifyButton.disabled=false}
   });
   downloadButton.addEventListener('click',()=>downloadSourceArchive(entry.id,entry.fileName,status,downloadButton));
   actions.append(verifyButton,downloadButton);
   card.append(title,metaLine,hash,actions,status);
   list.append(card);
  }
  render();
 }catch(error){
  sourceArchives=[];
  sourceArchivesLoaded=false;
  summary.textContent='Lecture des archives impossible : '+(error?.message||error);
  render();
 }finally{
  if(button)button.disabled=false;
 }
}

/* ---------- Export, sauvegarde et fraîcheur de l’historique ---------- */
const fmtLocal=t=>{const d=new Date(t);return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`};
const fmtShort=t=>{const d=new Date(t);return `${pad(d.getDate())}/${pad(d.getMonth()+1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`};
const decFr=v=>(v==null||!Number.isFinite(v))?'':String(Math.round(v*100)/100).replace('.',',');
function histToCsv(rows){
 return historyToCsv(rows,{formatTime:fmtLocal,formatNumber:decFr,calculatePsychrometry:psychro});
}

/** @param {UnknownRecord} obj Sauvegarde JSON validée comme objet. */
async function restoreBackup(obj){
 return enqueueSourceImportOperation(dbStore, async () => {
  validateBackupPayload(obj);
  await stateTelemetryWrite;
  await liveSampleWrite;
  const result=mergeBackupData({backup:obj,currentHist:hist,currentStateTelemetry:stateTelemetry,currentLiveSamples:liveSamples,currentMeta:meta,minValid:MIN_VALID});
  const prunedHistory=pruneHistory(markFactoryTestRecords(result.hist,result.meta.vmiInstallDate),HIST_MAX);
  if(prunedHistory.records.length!==result.hist.length){
   const rejected=result.hist.length-prunedHistory.records.length;
   throw new Error('Restauration annulée : '+rejected+' relevé(s) seraient écartés par les règles de conservation ou dépasseraient la capacité existante de '+HIST_MAX+'. Aucune donnée n’a été écrite et aucun historique n’a été tronqué.');
  }
  const nextHist=prunedHistory.records;
  const nextStateTelemetry=Array.isArray(result.stateTelemetry)?result.stateTelemetry:stateTelemetry;
  const nextLiveSamples=Array.isArray(result.liveSamples)?result.liveSamples:liveSamples;
  const entries=/** @type {Array<[IDBValidKey, unknown]>} */ ([['hist',nextHist],['live',[]],['stateTelemetry',nextStateTelemetry]]);
  if((obj.version??1)===3)entries.push(['liveSamples',nextLiveSamples]);
  if(JSON.stringify(result.meta)!==JSON.stringify(meta))entries.push(['meta',result.meta]);
  const hasSourceArchives=(obj.version??1)===2||(obj.version??1)===3&&Array.isArray(obj.sourceArchives);
  const sourceRestore=hasSourceArchives
   ? await prepareSourceArchiveRestoreEntries(obj.sourceArchives,dbStore)
   : {entries:[],archiveCount:0};
  // Toutes les archives sont décodées et vérifiées avant cette transaction unique.
  // Une archive invalide empêche donc aussi la fusion de l'historique et des captures.
  await dbSetMany([...entries,...sourceRestore.entries]);
  hist=nextHist;meta=result.meta;stateTelemetry=nextStateTelemetry;liveSamples=nextLiveSamples;
  refreshLiveCaptureControls();
  return {add:result.addedHistory,enriched:result.enrichedHistory,sourceArchivesRestored:sourceRestore.archiveCount,liveSamplesRestored:(obj.version??1)===3?nextLiveSamples.length:0};
 });
}
$('expHist').onclick=()=>{
 const eligibleRows=filterRawDateHistory(hist,MIN_VALID);
 const rows=filterAnalyticallyEligibleRecords(eligibleRows);
 if(!rows.length){$('backupInfo').textContent='Aucun relevé analytique admissible à exporter.';return}
 downloadText(histToCsv(rows),`vmi-historique-${localDay()}.csv`,'text/csv;charset=utf-8');
 const excludedCount=eligibleRows.length-rows.length;
 $('backupInfo').textContent=`${rows.length} relevés analytiques exportés${excludedCount?` · ${excludedCount} relevé(s) en quarantaine exclus`:''} (séparateur « ; », virgule décimale, prêt pour Excel).`;
};
async function exportBackup(){
 try{
  await stateTelemetryWrite;
  await liveSampleWrite;
  const nextMeta={...meta,lastBackupAt:Date.now()};
  const includeInput=$('includeSourceArchives');
  const includeSources=includeInput instanceof HTMLInputElement && includeInput.checked;
  const includeLiveElement=$('includeLiveSamples');
  const includeLive=includeLiveElement instanceof HTMLInputElement&&includeLiveElement.checked;
  let sourceRecords;
  if(includeSources){
   const sourceMetadata=await listSourceArchives(dbStore);
   sourceRecords=await Promise.all(sourceMetadata.map(async entry=>{
    const record=await getSourceArchive(dbStore,entry.id);
    if(!record)throw new Error(`Archive source absente du stockage : ${entry.fileName}`);
    return record;
   }));
  }
  let backup;
  if(includeLive){
   backup=await createBackupSnapshotV3({
    hist,live:[],meta:nextMeta,stateTelemetry,liveSamples,
    ...(includeSources?{sourceArchives:sourceRecords}:{})
   });
  }else if(includeSources){
   backup=await createBackupSnapshotV2({hist,live:[],meta:nextMeta,stateTelemetry,sourceArchives:sourceRecords});
  }else{
   backup=createBackupSnapshot({hist,live:[],meta:nextMeta,stateTelemetry});
  }
  downloadText(JSON.stringify(backup),`vmi-sauvegarde-${localDay()}.json`,'application/json',false);
  await dbSet('meta',nextMeta);
  meta=nextMeta;
  const sourceCount=Array.isArray(backup.sourceArchives)?backup.sourceArchives.length:0;
  const sampleCount=Array.isArray(backup.liveSamples)?backup.liveSamples.length:0;
  $('backupInfo').textContent=`Sauvegarde JSON v${backup.version} générée pour ${hist.length} relevés${includeSources?` et ${sourceCount} fichier(s) source original(aux)`:''}${includeLive?` et ${sampleCount} capture(s) Bluetooth`:''}. Vérifie le téléchargement et conserve ce fichier hors de ce navigateur.`;
  renderBackupReminder();
 }catch(error){
  $('backupInfo').textContent='Sauvegarde impossible : '+(error?.message||error);
  recordError('Mise à jour de la date de sauvegarde impossible : '+(error?.message||error));
 }
}
async function updateBackupSourceEstimate(){
 const box=$('backupSourceEstimate');
 const sourceElement=$('includeSourceArchives'),liveElement=$('includeLiveSamples');
 const includeSources=sourceElement instanceof HTMLInputElement&&sourceElement.checked;
 const includeLive=liveElement instanceof HTMLInputElement&&liveElement.checked;
 if(!box)return;
 if(!includeSources&&!includeLive){box.textContent='Sauvegarde standard : format v1, sans sources originales ni captures Bluetooth.';return;}
 try{
  const archives=includeSources?await listSourceArchives(dbStore):[];
  const sourceBytes=archives.reduce((total,entry)=>total+entry.size,0);
  const base=createBackupSnapshot({hist,live:[],meta,stateTelemetry});
  const baseBytes=new TextEncoder().encode(JSON.stringify(base)).byteLength;
  const archiveHeaders=archives.map(entry=>({...entry,schemaVersion:1,contentBase64:''}));
  const metadataBytes=new TextEncoder().encode(JSON.stringify(archiveHeaders)).byteLength;
  const base64Bytes=Math.ceil(sourceBytes/3)*4;
  const samplesBytes=includeLive?new TextEncoder().encode(JSON.stringify(liveSamples)).byteLength:0;
  const estimate=baseBytes+metadataBytes+base64Bytes+samplesBytes;
  const formatBytes=value=>value<1024?`${value} o`:value<1024*1024?`${(value/1024).toFixed(1)} Ko`:`${(value/1048576).toFixed(2)} Mo`;
  const version=includeLive?3:2;
  box.textContent=`Format v${version} : ${includeLive?liveSamples.length+' capture(s) Bluetooth, ':''}${includeSources?archives.length+' fichier(s) source, '+formatBytes(sourceBytes)+' originaux, ':''}taille JSON estimée : environ ${formatBytes(estimate)}.`;
 }catch(error){
  box.textContent='Estimation indisponible : '+(error?.message||error);
 }
}
$('includeSourceArchives').onchange=()=>{void updateBackupSourceEstimate()};
$('includeLiveSamples').onchange=()=>{void updateBackupSourceEstimate()};
$('refreshSourceArchives').onclick=()=>{void refreshSourceArchiveLibrary()};
void refreshSourceArchiveLibrary();
$('backupReminderExport').onclick=exportBackup;
$('expBackup').onclick=exportBackup;
void updateBackupSourceEstimate();
$('restoreFile').onchange=async e=>{
 const input=e.currentTarget instanceof HTMLInputElement?e.currentTarget:null;
 if(!input)return;
 const file=input.files&&input.files[0];if(!file)return;
 try{
  assertImportFileSize(file,'backup');
  const parsed=JSON.parse(await file.text());
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error('Fichier de sauvegarde invalide : objet attendu.');
  const obj=/** @type {UnknownRecord} */ (parsed);
  const {add,enriched,sourceArchivesRestored,liveSamplesRestored}=await restoreBackup(obj);
  $('backupInfo').textContent='Sauvegarde restaurée : '+add+' relevés d’historique ajoutés et '+enriched+' complétés.'+(sourceArchivesRestored?` ${sourceArchivesRestored} fichier(s) source vérifié(s) (restauré(s) ou déjà présent(s)).`:'')+(liveSamplesRestored?` ${liveSamplesRestored} capture(s) Bluetooth restaurée(s).`:'');
  void updateBackupSourceEstimate();
  await refreshSourceArchiveLibrary();
  render();
 }catch(err){$('backupInfo').textContent='Restauration impossible : '+err.message}
 input.value='';
};
/* La VMI ne garde que ~800 relevés : on estime sa capacité en jours d'après le rythme réel des relevés
   et on prévient avant que des relevés non téléchargés soient écrasés. */
function renderFreshness(){
 renderHistoryFreshness({container:$('fresh'),history:filterRawDateHistory(hist,MIN_VALID),metadata:meta,dayMs:DAY,minValid:MIN_VALID,formatShort:fmtShort});
}
setInterval(renderFreshness,60000);

/* ---------- Diagnostic ---------- */
function buildDiagnostic(){
 const L=[];
 const ago=t=>t?Math.round((Date.now()-t)/1000)+' s':'jamais';
 L.push(`VMI Purevent – diagnostic – version ${APP_VERSION} – ${new Date().toLocaleString('fr-FR')}`);
 L.push('Navigateur : '+navigator.userAgent);
 L.push(`Bluetooth : ${bluetoothService?.isAvailable()?'disponible':'indisponible'} · connecté : ${connected()?'oui':'non'} · service worker : ${'serviceWorker' in navigator?(navigator.serviceWorker.controller?'actif':'non actif'):'absent'} · SheetJS : ${window.XLSX?'chargé':'non chargé'}`);
 const valid=filterRawDateHistory(hist,MIN_VALID);
 L.push(`Historique : ${hist.length} relevés dont ${valid.length} valides`);
 if(valid.length){
  const ts=valid.map(r=>r.t);
  L.push(`  période : ${fmtLocal(ts[0])} → ${fmtLocal(ts[ts.length-1])}`);
  const gaps=[];for(let i=1;i<ts.length;i++)if(ts[i]-ts[i-1]>2*3600e3)gaps.push(`${fmtShort(ts[i-1])} → ${fmtShort(ts[i])} (${((ts[i]-ts[i-1])/3600e3).toFixed(1)} h)`);
  L.push(`  trous > 2 h : ${gaps.length}${gaps.length?' : '+gaps.slice(0,8).join(' ; '):''}`);
  const miss=k=>valid.filter(r=>r[k]==null).length;
  L.push(`  valeurs manquantes : salon T ${miss('st')}, ext. VMI+ T ${miss('tExt')}, salon HR ${miss('sh')}, sonde 1 T ${miss('t1')}, air entrant T ${miss('te')}, air entrant HR ${miss('he')}, régime ${miss('rpm')}`);
  for(const [key,label] of [['st','Salon'],['t1','Sonde résistances'],['te','Air entrant']]){
   const extreme=valid.filter(r=>typeof r[key]==='number'&&Number.isFinite(r[key])&&r[key]>40);
   L.push(`  Température >40°C – ${label} : ${extreme.length} relevé(s)`);
  }
  for(const [tk,hk,label] of [['st','sh','Salon'],['t1','h1','Sonde résistances'],['te','he','Air entrant']]){
   const extreme=valid.map(r=>{const t=r[tk],h=r[hk];return {r,v:typeof t==='number'&&typeof h==='number'&&Number.isFinite(t)&&Number.isFinite(h)?absoluteHumidity(t,h):null}}).filter(x=>Number.isFinite(x.v)&&x.v>35);
   L.push(`  Humidité absolue calculée >35 g/m³ – ${label} : ${extreme.length} relevé(s)`);
  }
  L.push(`  relevés avec compteur de jours : ${valid.filter(r=>Number.isFinite(r.d)).length} · avec date brute : ${valid.filter(r=>r.rk).length}`);
 }
  L.push(`Synchro : dernière ${meta.lastSync?fmtLocal(meta.lastSync):'jamais'} · mesures reçues : salon ${ago(lastSeen.salon)}, sondes ${ago(lastSeen.probes)}, état ${ago(lastSeen.state)}`);
 L.push(`Renouvellement Bluetooth : ${stateTelemetry.length} transition(s) enregistrée(s) ; valeurs de capteurs omises du diagnostic copié`);
 L.push(`Affichage : jour ${selectedDate||'aucun'}, période ${daysSetting?daysSetting+' j':'tout'}`);
 L.push('Graphiques : '+['chartRH','chartHA','chartTemp','chartRPM'].map(id=>`${id} ${(($(id).innerHTML.match(/<path/g))||[]).length} courbe(s)`).join(' · '));
 const lastHistoryFragment=download.lastAcceptedHistoryFragment;
 const lastHistoryFragmentLabel=lastHistoryFragment
  ? `${new Date(lastHistoryFragment.at).toLocaleString('fr-FR')} · séquence ${lastHistoryFragment.sequence} · fragment ${lastHistoryFragment.chunkIndex}`
  : 'aucun';
 L.push('Téléchargement : '+(download.on?'en cours':'inactif')+` · mode ${download.mode||'non renseigné'} · compteur annoncé ${download.announcedTotalRows??'non annoncé'} · trames valides reçues ${dlFrames} · ${formatHistoryDownloadDiagnostics(download.diagnostics)} · lignes collectées ${download.rows?.length??0} · dernier fragment accepté ${lastHistoryFragmentLabel} · intégrité ${download.integrityGap?'incomplète':'sans lacune détectée'} · fin ${download.stopReason||'non renseignée'} · durée ${download.startedAt?Math.round(((download.finishedAt||Date.now())-download.startedAt)/1000)+' s':'non disponible'} · ${$('dlp').textContent||'—'}`);
 L.push(formatBleDiagnosticSnapshot(bleDiagnosticTracker.snapshot()));
 L.push('Commandes : '+($('cmdResult').textContent||'—'));
 L.push('Erreurs : '+(errors.length?'\n  '+errors.join('\n  '):'aucune'));
 L.push('Journal (25 dernières lignes non hexadécimales) :');
 logLines.slice(-25).filter(line=>!/(?:^|\\s)[<>]\\s*(?:[0-9A-F]{2}\\s+){2,}[0-9A-F]{2}$/i.test(line)).forEach(x=>L.push('  '+x));
 return L.join('\n');
}
$('diagBtn').onclick=()=>{$('diagOut').textContent=buildDiagnostic()};
$('diagCopy').onclick=async()=>{
 const txt=buildDiagnostic();$('diagOut').textContent=txt;
 try{await navigator.clipboard.writeText(txt);showError('Diagnostic copié : colle-le dans la conversation.')}
 catch(e){showError('Copie impossible : sélectionne le texte du diagnostic puis copie-le à la main.')}
};

async function exportAiDiagnostic(){
 const button=/** @type {HTMLButtonElement} */ ($('exportAiDiagnostic'));
 const status=$('aiDiagnosticExportStatus');
 const diagnosticType=/** @type {'full'|'technical'|'reliability'|'scientific'} */ (
  (/** @type {HTMLSelectElement|null} */ ($('aiDiagnosticType')))?.value||'full'
 );
 const includeSourcesRequested=/** @type {HTMLInputElement} */ ($('includeAiDiagnosticSources')).checked;
 const includeSources=includeSourcesRequested&&['full','reliability'].includes(diagnosticType);
 button.disabled=true;
 status.textContent='Préparation du diagnostic sélectionné…';
 status.dataset.state='pending';
 const now=Date.now(),sourceArchiveContents=[],sourceArchiveFailures=[];
 let exportSourceArchives=[],exportSourceArchivesLoaded=false;
 const connectedDeviceName=bluetoothService?.getDevice?.()?.name;
 const sanitizeDeviceText=value=>{
  const text=String(value??'');
  return typeof connectedDeviceName==='string'&&connectedDeviceName.length>1
   ? text.split(connectedDeviceName).join('[nom appareil masqué]')
   : text;
 };
 try{
  try{
   exportSourceArchives=await listSourceArchives(dbStore);
   exportSourceArchivesLoaded=true;
  }catch(error){
   exportSourceArchivesLoaded=false;
   exportSourceArchives=[];
   sourceArchiveFailures.push({fileName:'Index des archives',error:error?.message||String(error)});
  }
  if(includeSources){
   if(!exportSourceArchivesLoaded){
    sourceArchiveFailures.push({fileName:'Archives sources',error:'Index des archives indisponible ; aucun fichier original inclus.'});
   }else{
    for(const entry of exportSourceArchives){
     try{
      const archive=await getSourceArchive(dbStore,entry.id);
      if(!archive)throw new Error('Archive absente du stockage local.');
      sourceArchiveContents.push(await serializeSourceArchiveForBackup(archive));
     }catch(error){
      sourceArchiveFailures.push({fileName:entry.fileName,error:error?.message||String(error)});
     }
    }
   }
  }
  const analysisHistory=filterRawDateHistory(hist,MIN_VALID,now);
  const dataOverview=buildDataOverview({
   history:hist,analysisHistory,sourceArchives:exportSourceArchives,sourceArchivesLoaded:exportSourceArchivesLoaded,liveSamples,stateTelemetry,
   now,formatNumber:fmt,formatTimestamp:fmtLocal
  });
  const dataQualitySnapshot={...dataOverview,knownAnalysisExclusions:summarizeKnownAnalysisExclusions(hist)};
  const analysisIds=[
   'diagnosisPeriod','coverageDescription','diagnosisStatus','diagnosisEvidence',
   'diagnosisAdditionalRecommendations','diagnosisLimits','hygroAdvice','hygroPeriods',
   'seasonalAdvice','rapidChanges','recommendation','speedAnalysis','fanEnergyEstimate',
   'fanEnergyByMode','dailyEnergyClimateContext','weeklyDiagnostic','energyReadiness','dataQuality'
  ];
  const analysis=Object.fromEntries(analysisIds.map(id=>[id,$(id)?.textContent?.trim()||null]));
  const measurementFreshness=timestamp=>({
   receivedAt:Number.isFinite(timestamp)?timestamp:null,
   ageMs:Number.isFinite(timestamp)?Math.max(0,now-timestamp):null,
   fresh:Number.isFinite(timestamp)&&timestamp<=now&&now-timestamp<=LIVE_SENSOR_MAX_AGE_MS,
   freshnessLimitMs:LIVE_SENSOR_MAX_AGE_MS
  });
  const livePsychrometry=psychro({st:cur.sal_t,sh:cur.sal_h,te:cur.s2_t,he:cur.s2_h});
  const currentMeasurements={
   source:'Dernières notifications Bluetooth reçues ; ces valeurs ne sont pas nécessairement persistées.',
   salon:{
    temperature:cur.sal_t??null,relativeHumidity:cur.sal_h??null,
    temperatureRaw:cur.sal_t_raw??null,humidityRaw:cur.sal_h_raw??null,
    temperatureValid:Number.isFinite(cur.sal_t)&&isPlausibleTemperature(cur.sal_t),
    humidityValid:Number.isFinite(cur.sal_h)&&isPlausibleHumidity(cur.sal_h),
    ...measurementFreshness(lastSeen.salon)
   },
   resistanceProbe:{
    temperature:cur.s1_t??null,relativeHumidity:cur.s1_h??null,
    temperatureRaw:cur.s1_t_raw??null,humidityRaw:cur.s1_h_raw??null,
    temperatureValid:Number.isFinite(cur.s1_t)&&isPlausibleTemperature(cur.s1_t),
    humidityValid:Number.isFinite(cur.s1_h)&&isPlausibleHumidity(cur.s1_h),
    ...measurementFreshness(lastSeen.probes)
   },
   incomingAir:{
    temperature:cur.s2_t??null,relativeHumidity:cur.s2_h??null,
    temperatureRaw:cur.s2_t_raw??null,humidityRaw:cur.s2_h_raw??null,
    temperatureValid:Number.isFinite(cur.s2_t)&&isPlausibleTemperature(cur.s2_t),
    humidityValid:Number.isFinite(cur.s2_h)&&isPlausibleHumidity(cur.s2_h),
    ...measurementFreshness(lastSeen.probes)
   },
   psychrometric:{
    ...livePsychrometry,
    deltaHA:calculateDiagnosticDeltaHA(livePsychrometry.haIn,livePsychrometry.haOut)
   }
  };
  const bleSnapshot=bleDiagnosticTracker.snapshot();
  const fullPayload=buildAiDiagnosticSnapshot({
   generatedAt:new Date(now).toISOString(),
   app:{name:'VMI Purevent',version:APP_VERSION,mode:'supervision consultative'},
   environment:{
    userAgent:navigator.userAgent||null,language:navigator.language||null,
    online:typeof navigator.onLine==='boolean'?navigator.onLine:null,
    serviceWorkerAvailable:'serviceWorker' in navigator,
    serviceWorkerControlled:'serviceWorker' in navigator?Boolean(navigator.serviceWorker.controller):false,
    serviceWorkerControllerUrl:'serviceWorker' in navigator?(navigator.serviceWorker.controller?.scriptURL||null):null,
    sheetJsLoaded:Boolean(window.XLSX)
   },
   connection:{
    available:Boolean(bluetoothService?.isAvailable?.()),connected:connected(),
    status:connected()?'connected':'disconnected',bleState:$('bleState')?.dataset?.state||null,
    lastSeen:{salon:lastSeen.salon??null,probes:lastSeen.probes??null,state:lastSeen.state??null}
   },
   history:hist,liveSamples,stateTelemetry,sourceArchives:exportSourceArchives,
   sourceArchiveContents,sourceArchiveFailures,
   dataQuality:dataQualitySnapshot,
   diagnostic:{
    currentMeasurements,
    technicalState:buildTechnicalDiagnosticSnapshot({cur,lastSeen,connected:connected(),now}),
    ble:bleSnapshot,
    gatt:{
     protocol:'Services et caractéristiques attendus du protocole Purevent ; état de notifications observé dans les événements BLE.',
     frame:{header:[0xA5,0xB6],commandType:0x10,timeType:0x1A},
     crc:{implementation:'crc(data) dans js/modules/bluetooth-protocol.js',initialValue:0,feedbackXor:0x01,finalXor:0x13},
     services:[
      {name:'Canal commande',uuid:SVC_C,characteristic:{name:'Caractéristique commande',uuid:CH_C,role:'écriture des requêtes et canal de réponse/notification facultatif'}},
      {name:'Canal télémétrie',uuid:SVC_T,characteristic:{name:'Caractéristique télémétrie',uuid:CH_T,role:'notifications de mesures et états'}}
     ],
     notificationEvents:bleSnapshot.events.filter(event=>String(event.category).startsWith('gatt_notifications_')),
     writeQueue:{
      manualCommandPending:Boolean(manualCommandPending),
      policy:'File FIFO ; writeValueWithResponse si la propriété write est disponible, sinon writeValueWithoutResponse si writeWithoutResponse est disponible, puis repli historique writeValue.',
      defaultDelayMs:350,
      defaultTimeoutMs:5000
     }
    },
    registerObservations:{
     register24:{rawValue:Number.isFinite(cur.vit)?cur.vit-1:null,displaySpeed:cur.vit??null,rawRange:[0,2],label:'Code vitesse brut distinct du niveau affiché et du champ Mode VMI+.'},
     register25:{boost:typeof cur.boost==='boolean'?cur.boost:null},
     register26:{vacationActive:typeof cur.hol==='boolean'?cur.hol:null,remainingDays:cur.holidayDays??null}
    },
    liveCapture:{active:Boolean(liveCaptureState.active),startedAt:liveCaptureState.startedAt??null,nextSampleAt:liveCaptureState.nextSampleAt??null,pending:Boolean(liveCaptureState.pending)},
    storage:{indexedDbAvailable:typeof indexedDB!=='undefined',databaseName:DB,storeName:STORE,persistentStorageStatus:$('storageProtection')?.textContent||null,sourceArchiveIndexLoaded:exportSourceArchivesLoaded},
    backfill:{outcome:$('backfillOutcomeNote')?.textContent||null,candidateDetails:$('backfillCandidateDiagnosticsContent')?.textContent||null},
    historySync:{
     active:download.on,mode:download.mode||null,announcedTotalRows:download.announcedTotalRows??null,
     framesReceived:dlFrames,diagnostics:download.diagnostics||{},collectedRows:download.rows?.length??0,
     pendingRows:download.on?download.rows:[],candidateDiagnostics:download.candidateDiagnostics||[],
     lastAcceptedHistoryFragment:download.lastAcceptedHistoryFragment||null,
     integrityGap:Boolean(download.integrityGap),stopReason:download.stopReason||null,
     startedAt:download.startedAt??null,finishedAt:download.finishedAt??null,status:$('dlp')?.textContent||null
    },
    metadata:{lastSync:meta.lastSync??null,lastBackupAt:meta.lastBackupAt??null},
    display:{selectedDate:selectedDate||null,daysSetting,analysisPeriod,analysisCustomStart,analysisCustomEnd},
    analysis,errors:errors.slice(-100).map(sanitizeDeviceText),logs:logLines.slice(-300).map(sanitizeDeviceText),
    commandStatus:$('cmdResult')?.textContent||null,
    sourceArchiveIndexError:sourceArchiveFailures.find(item=>item.fileName==='Index des archives')?.error||null
   },
   scientific:{
    period:latestAnalysisMetadata,
    analysisContext:latestAnalysisContext,
    assistantSummary:latestAssistantSummary
   }
  });
  const payload=buildAiDiagnosticExport(fullPayload,diagnosticType);
  const markdownSummary=formatAiDiagnosticMarkdown(payload);
  payload.markdownSummary=markdownSummary;
  const stamp=new Date(now).toISOString().replace(/[:.]/g,'-');
  const exportNames={full:'complet',technical:'technique',reliability:'fiabilite-donnees',scientific:'scientifique'};
  downloadText(JSON.stringify(payload,null,2),'vmi2-diagnostic-'+exportNames[diagnosticType]+'-'+stamp+'.json','application/json;charset=utf-8',false);
  const failed=sourceArchiveFailures.length;
  status.textContent='Export terminé ('+({full:'complet',technical:'technique',reliability:'fiabilité des données',scientific:'scientifique et analytique'}[diagnosticType])+') : JSON avec résumé Markdown intégré. '+payload.inventory.history.count+' relevé(s), '+payload.inventory.liveSamples.count+' capture(s), '+payload.inventory.stateTelemetry.count+' transition(s).'+
   (includeSources?' Archives originales incluses : '+sourceArchiveContents.length+'.':' Fichiers originaux non inclus.')+
   (failed?' '+failed+' élément(s) source non exporté(s), détaillés dans le JSON.':'');
  status.dataset.state=failed?'warning':'success';
 }catch(error){
  status.textContent='Export impossible : '+(error?.message||String(error));
  status.dataset.state='error';
 }finally{
  button.disabled=false;
 }
}
const aiDiagnosticType=/** @type {HTMLSelectElement|null} */ ($('aiDiagnosticType'));
const includeAiDiagnosticSources=/** @type {HTMLInputElement|null} */ ($('includeAiDiagnosticSources'));
function refreshAiDiagnosticExportControls(){
 const type=aiDiagnosticType?.value||'full';
 const sourcesAllowed=['full','reliability'].includes(type);
 if(includeAiDiagnosticSources){
  includeAiDiagnosticSources.disabled=!sourcesAllowed;
  if(!sourcesAllowed)includeAiDiagnosticSources.checked=false;
 }
 const button=$('exportAiDiagnostic');
 if(button)button.textContent='Exporter le diagnostic '+({full:'complet',technical:'technique',reliability:'de fiabilité des données',scientific:'scientifique et analytique'}[type]||'complet')+' (JSON)';
}
aiDiagnosticType?.addEventListener('change',refreshAiDiagnosticExportControls);
refreshAiDiagnosticExportControls();
$('exportAiDiagnostic').addEventListener('click',()=>void exportAiDiagnostic());

/* ---------- Graphiques SVG ---------- */
/* Le direct reste une vue facultative ; toutes les analyses utilisent l’historique importé/téléchargé. */
function selectedData(){return selectDataRange(hist,{selectedDate,daysSetting})}
function selectedHistoryPeriodBounds(data){
 if(selectedDate){
  const start=dayStart(selectedDate),end=dayStart(shiftDay(selectedDate,1));
  return {periodStart:start,periodEnd:end-1};
 }
 const timestamps=data.map(row=>row.t).filter(Number.isFinite);
 const timestampBounds=minMax(timestamps);
 const latest=timestampBounds?.max??Date.now();
 return {periodStart:daysSetting?latest-daysSetting*DAY:MIN_VALID,periodEnd:latest};
}
let analysisSelectionCache={history:null,period:null,customStart:null,customEnd:null,data:null};
let latestAnalysisContext=null,latestAssistantSummary=null,latestAnalysisMetadata=null;
function selectedHistoricalData(){
 if(analysisSelectionCache.history===hist&&analysisSelectionCache.period===analysisPeriod&&
    analysisSelectionCache.customStart===analysisCustomStart&&analysisSelectionCache.customEnd===analysisCustomEnd){
  return analysisSelectionCache.data;
 }
 const data=selectAnalysisRange(hist,{
  period:analysisPeriod,
  customStart:analysisCustomStart,
  customEnd:analysisCustomEnd
 });
 analysisSelectionCache={history:hist,period:analysisPeriod,customStart:analysisCustomStart,customEnd:analysisCustomEnd,data};
 return data;
}

function renderTemporalAnalysis(analysisContext){
 const dailyBox=$('dailyTrends'), hourlyBox=$('hourlyPatterns'), anomalyBox=$('rapidChanges');
 const daily=analysisContext.dailyTrends;
 if(!daily.days.length){
  dailyBox.textContent='Pas assez de températures et d’humidités valides pour établir une tendance journalière.';
 }else{
  const rows=daily.days.slice(-7).map(d=>{
   const parts=d.date.split('-').map(Number),date=new Date(parts[0],parts[1]-1,parts[2]);
   return date.toLocaleDateString('fr-FR',{weekday:'short',day:'2-digit',month:'2-digit'})+
    ' : '+fmt(d.medianRH)+' % HR · '+fmt(d.medianAbsoluteHumidity)+' g/m³ HA · '+d.sampleCount+' relevés';
  });
  let message='Médianes journalières du salon (7 derniers jours disponibles) : '+rows.join(' | ')+'. ';
  if(daily.changeRH!=null){
   const direction=daily.changeRH>0?'hausse':daily.changeRH<0?'baisse':'stabilité';
   message+='Entre les deux derniers jours suffisamment documentés : '+direction+' de '+fmt(Math.abs(daily.changeRH))+' points d’humidité relative et variation de '+fmt(daily.changeAbsoluteHumidity)+' g/m³ d’humidité absolue.';
  }else message+='Il faut au moins 3 relevés par jour et deux jours suffisamment documentés pour calculer une évolution.';
  dailyBox.textContent=message;
 }
 const hourly=analysisContext.hourlyPatterns;
 hourlyBox.textContent='Profils par tranche de 6 h (médiane salon ; minimum 3 relevés) : '+hourly.buckets.map(b=>
  b.label+' : '+(b.medianRH==null?'données insuffisantes':fmt(b.medianRH)+' % HR · '+fmt(b.medianDelta)+' g/m³ écart HA · '+b.sampleCount+' relevés')
 ).join(' | ')+'.';
 const events=analysisContext.rapidChanges;
 if(!events.length){
  anomalyBox.className='advice';
  anomalyBox.textContent='Aucune variation rapide dépassant les seuils de surveillance n’a été détectée dans les données valides de cette période.';
 }else{
  anomalyBox.className='advice warn';
  anomalyBox.textContent='Variations rapides à examiner (ce ne sont pas des diagnostics de panne) : '+events.slice(-5).reverse().map(e=>{
   const start=new Date(e.start).toLocaleString('fr-FR'),end=new Date(e.end).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'});
   return start+' → '+end+' : '+(e.deltaRH>0?'+':'')+fmt(e.deltaRH)+' points HR, '+(e.deltaAbsoluteHumidity>0?'+':'')+fmt(e.deltaAbsoluteHumidity)+' g/m³ HA';
  }).join(' | ')+(events.length>5?' | '+(events.length-5)+' autre(s) événement(s).':'.');
 }
}


function renderIntelligentDiagnosis(result, data = [], assistantSummary = null){
 const period=$('diagnosisPeriod');
 const timestamps=filterRawDateHistory(Array.isArray(data)?data:[],MIN_VALID)
  .map(row=>row.t).filter(timestamp=>Number.isFinite(timestamp)&&Number.isFinite(new Date(timestamp).getTime()));
 const timestampBounds=minMax(timestamps);
 if(period){
  period.textContent=timestampBounds
   ? 'Périmètre du diagnostic (sélection Analyses) : '+fmtLocal(timestampBounds.min)+' → '+fmtLocal(timestampBounds.max)+' · '+timestamps.length+' relevé(s) transmis au diagnostic.'
   : 'Périmètre du diagnostic : aucune date exploitable dans la sélection.';
 }

 const box=$('diagnosisStatus'), evidence=$('diagnosisEvidence'), limits=$('diagnosisLimits');
 const additionalRecommendations=$('diagnosisAdditionalRecommendations');
 const coverageValue=$('coverageValue'), coverageDescription=$('coverageDescription'), coverageMethod=$('coverageMethod');
 const available=result.status==='analysis-available';
 if(result.observedCoveragePercent!=null){
  coverageValue.textContent=fmt(result.observedCoveragePercent)+' %';
  coverageDescription.textContent='Part de la période entre le premier et le dernier relevé couverte par des intervalles exploitables.';
  coverageMethod.textContent='Durée exploitable : '+fmt(result.observedHours)+' h sur '+fmt(result.coverageSpanHours)+' h. Les intervalles de plus de '+result.maxGapHours+' h sont exclus. Cette estimation dépend de la fréquence des relevés et ne représente pas une mesure continue.';
 }else{
  coverageValue.textContent='–';
  coverageDescription.textContent='Pas assez de relevés datés pour calculer une couverture temporelle.';
  coverageMethod.textContent='Il faut au moins deux horodatages valides distincts. Les intervalles de plus de '+result.maxGapHours+' h sont exclus.';
 }
 const confidence=formatDiagnosisConfidence(result,fmt);
 const quality=result.inputQuality;
 const inputSummary='Entrée : '+quality.inputSampleCount+' lignes · '+quality.acceptedSampleCount+' retenues après contrôle et dédoublonnage · '+quality.excludedSampleCount+' écartées ou regroupées ('+quality.missingTimestampCount+' sans horodatage, '+quality.incompleteSensorRecordCount+' incomplètes, '+quality.implausibleSensorRecordCount+' avec valeurs hors plage, '+quality.placeholderSensorRecordCount+' relevés de remplacement, '+quality.transientSpikeRecordCount+' pics isolés, '+quality.duplicateTimestampCount+' doublons). Les catégories peuvent se chevaucher.';
 box.className=available?'advice good':'advice warn';
 box.textContent=(available?'Analyse possible avec les données disponibles. ':'Diagnostic non concluant pour le moment. ')+confidence+' '+inputSummary;
 if(result.medianSampleIntervalMinutes!=null){
  box.textContent+=' Intervalle médian entre relevés : '+fmt(result.medianSampleIntervalMinutes)+' min.';
 }
 if(result.excludedGapCount){
  box.textContent+=' '+result.excludedGapCount+' interruption(s) de plus de '+result.maxGapHours+' h exclue(s)';
  if(result.largestExcludedGapHours>0)box.textContent+=' ; plus longue : '+fmt(result.largestExcludedGapHours)+' h';
  box.textContent+='.';
 }
 evidence.replaceChildren();
 if(!result.observations.length){
  const empty=document.createElement('p');
  empty.className='muted';
  empty.textContent='Aucun constat ne peut être établi avec les mesures disponibles.';
  evidence.append(empty);
 }else{
  result.observations.forEach((item,index)=>{
   const article=document.createElement('article');
   const heading=document.createElement('h4');
   const detail=document.createElement('p');
   const action=document.createElement('p');
   const tag=document.createElement('span');
   const level=item.level==='positive'?'favorable':item.level==='caution'?'à surveiller':'information';
   article.className='diagnosis-item diagnosis-'+(item.level==='positive'?'positive':item.level==='caution'?'caution':'info');
   tag.className='diagnosis-tag';
   tag.textContent=level;
   heading.textContent=(index+1)+'. '+item.title;
   detail.textContent=item.detail;
   action.className='diagnosis-action';
   action.textContent='À faire : '+item.recommendation;
   article.append(tag,heading,detail,action);
   if(item.basis&&Object.keys(item.basis).length){
    const proof=document.createElement('details');
    proof.className='diagnosis-proof';
    const proofTitle=document.createElement('summary');
    proofTitle.textContent='Voir les mesures et les critères';
    const list=document.createElement('dl');
    const labels={
     candidateWindowCount:'Tranches horaires exploitables',
     candidatePairCount:'Paires de tranches examinées',
     pairsWithTwoCommonDays:'Paires avec au moins deux jours communs',
     pairsMeetingDailyMinimum:'Paires respectant le minimum quotidien',
     minimumSamplesPerWindow:'Minimum de relevés par tranche',
     minimumDistinctDaysPerWindow:'Minimum de jours par tranche',
     minimumSharedDays:'Minimum de jours communs',
     minimumSamplesPerWindowAndDay:'Minimum de relevés par tranche et par jour',
     validSamples:'Relevés valides',requiredSamples:'Minimum de relevés requis',
     distinctDays:'Jours distincts',requiredDays:'Minimum de jours requis',
     observedHours:'Durée exploitable',requiredObservedHours:'Durée minimale requise',
     medianIndoorMinusIncomingHA:'Écart médian salon − air entrant',
     threshold:'Seuil appliqué',durationShare:'Part des durées observées',
     requiredDurationShare:'Part minimale requise',dryDurationShare:'Air entrant plus sec',
     humidDurationShare:'Air entrant plus humide',dominanceThreshold:'Seuil de dominance',
     firstDate:'Première date comparée',lastDate:'Dernière date comparée',
     baselineWindowStartDate:'Début de la fenêtre initiale',baselineWindowEndDate:'Fin de la fenêtre initiale',
     baselineDailyValues:'Relevés journaliers — fenêtre initiale',recentDailyValues:'Relevés journaliers — fenêtre récente',
     recentWindowStartDate:'Début de la fenêtre récente',recentWindowEndDate:'Fin de la fenêtre récente',
     baselineWindowSpanDays:'Étendue de la fenêtre initiale (jours)',recentWindowSpanDays:'Étendue de la fenêtre récente (jours)',totalComparisonSpanDays:'Étendue totale comparée (jours)',
     firstMedianAbsoluteHumidity:'Humidité absolue médiane au départ',
     lastMedianAbsoluteHumidity:'Humidité absolue médiane à la fin',
     baselineMedianAbsoluteHumidity:'Médiane de la première fenêtre',
     recentMedianAbsoluteHumidity:'Médiane de la dernière fenêtre',
     baselineMedianRelativeHumidity:'Humidité relative médiane — fenêtre initiale',recentMedianRelativeHumidity:'Humidité relative médiane — fenêtre récente',
     baselineMedianTemperature:'Température intérieure médiane — fenêtre initiale',recentMedianTemperature:'Température intérieure médiane — fenêtre récente',
     baselineIncomingMedianAbsoluteHumidity:'Humidité absolue médiane de l’air entrant — fenêtre initiale',
     recentIncomingMedianAbsoluteHumidity:'Humidité absolue médiane de l’air entrant — fenêtre récente',
     incomingAbsoluteHumidityChange:'Évolution de l’humidité absolue entrante',indoorMinusIncomingChange:'Évolution de l’écart salon − air entrant',
     baselineIndoorMinusIncomingMedian:'Écart salon − air entrant — fenêtre initiale',
     recentIndoorMinusIncomingMedian:'Écart salon − air entrant — fenêtre récente',
     eligibleDays:'Jours suffisamment échantillonnés',
     minimumDailySamples:'Relevés minimum par jour',daysPerWindow:'Jours par fenêtre',
     risingDays:'Jours orientés à la hausse',fallingDays:'Jours orientés à la baisse',minimumDirectionalDays:'Jours directionnels minimum',
     change:'Évolution mesurée',timeWindow:'Tranche horaire retenue',
     aggregationMethod:'Méthode d’agrégation',
     medianDelta:'Écart médian observé',sampleCount:'Nombre de relevés',
     dayCount:'Nombre de jours'
    };
    const percentKeys=new Set(['durationShare','requiredDurationShare','dryDurationShare','humidDurationShare','dominanceThreshold']);
    const hourKeys=new Set(['observedHours','requiredObservedHours']);
    const humidityKeys=new Set(['medianIndoorMinusIncomingHA','firstMedianAbsoluteHumidity','lastMedianAbsoluteHumidity','baselineMedianAbsoluteHumidity','recentMedianAbsoluteHumidity','baselineIncomingMedianAbsoluteHumidity','recentIncomingMedianAbsoluteHumidity','incomingAbsoluteHumidityChange','baselineIndoorMinusIncomingMedian','recentIndoorMinusIncomingMedian','indoorMinusIncomingChange','change','medianDelta','threshold']);
    const relativeHumidityKeys=new Set(['baselineMedianRelativeHumidity','recentMedianRelativeHumidity']);
    const temperatureKeys=new Set(['baselineMedianTemperature','recentMedianTemperature']);
    Object.entries(item.basis).forEach(([key,value])=>{
     if(key==='unit'||value==null||!labels[key])return;
     const term=document.createElement('dt');
     const description=document.createElement('dd');
     term.textContent=labels[key];
     let shown;
     if(typeof value==='number'){
      if(percentKeys.has(key))shown=(value*100).toLocaleString('fr-FR',{maximumFractionDigits:1})+' %';
      else if(hourKeys.has(key))shown=value.toLocaleString('fr-FR',{maximumFractionDigits:1})+' h';
      else if(relativeHumidityKeys.has(key))shown=value.toLocaleString('fr-FR',{maximumFractionDigits:1})+' %';
      else if(temperatureKeys.has(key))shown=value.toLocaleString('fr-FR',{maximumFractionDigits:1})+' °C';
      else if(humidityKeys.has(key))shown=value.toLocaleString('fr-FR',{maximumFractionDigits:2})+' g/m³';
      else shown=value.toLocaleString('fr-FR',{maximumFractionDigits:1});
     }else shown=String(value);
     description.textContent=shown;
     list.append(term,description);
    });
    proof.append(proofTitle,list);
    article.append(proof);
   }
   renderVmiContextualAssistant(article,item,assistantSummary,{
    documentRef:document,relatedFindings:result.observations
   });
   evidence.append(article);
  });
 }
 if(additionalRecommendations){
  const complementary=getVmiComplementaryRecommendations(
   assistantSummary?.recommendations||[],
   result.observations||[]
  );
  if(complementary.length){
   renderVmiRecommendationList(additionalRecommendations,complementary,{documentRef:document});
  }else{
   additionalRecommendations.replaceChildren();
   const empty=document.createElement('p');
   empty.className='muted';
   empty.textContent='Aucun conseil général complémentaire pour cette période.';
   additionalRecommendations.append(empty);
  }
 }
 const method=document.createElement('details');
 method.className='diagnosis-method';
 const methodTitle=document.createElement('summary');
 methodTitle.textContent='Méthode et seuils utilisés';
 const methodText=document.createElement('p');
 methodText.textContent='Version '+result.methodology.version+' · écart hygrométrique : '+fmt(result.methodology.dryDeltaThreshold)+' g/m³ · évolution intérieure : '+fmt(result.methodology.trendDeltaThreshold)+' g/m³ · tendance durable : 6 jours exploitables minimum, répartis en deux fenêtres de 3 jours ; chaque fenêtre tient en 4 jours calendaires maximum et les deux fenêtres couvrent 14 jours maximum · minimum '+result.methodology.minimumSamples+' relevés sur '+result.methodology.minimumDistinctDays+' jours et '+result.methodology.minimumObservedHours+' h exploitables · interruptions de plus de '+fmt(result.methodology.maximumGapHours)+' h exclues · dominance requise : '+Math.round(result.methodology.dominantDurationShare*100)+' % · tranches horaires de '+result.methodology.hourlyBucketHours+' h (au moins '+result.methodology.hourlyMinimumSamples+' relevés au total et '+result.methodology.hourlyMinimumDailySamples+' relevés par jour sur au moins '+result.methodology.hourlyMinimumSharedDays+' jours communs). Le niveau de robustesse tient aussi compte de la couverture temporelle (20 % pour modérée, 50 % pour élevée), de la part de lignes retenues (70 % / 90 %) et d’au moins 3 relevés sur chaque jour compté.';
 method.append(methodTitle,methodText);
 evidence.append(method);
 limits.textContent='À garder en tête : '+result.limits.join(' ');
}

/* Affichage de la comparaison calculée par le module d'analyse. */
function analyzeSpeeds(data,analysisContext){
 const min=Number($('minSamples').value);
 const result=analysisContext.speedLevels;
 const groups=result.groups;
 let html='<table><thead><tr><th>Niveau manuel</th><th>Relevés</th><th>Jours mesurés</th><th>Maximum de jours communs avec un autre niveau</th><th>HR médiane</th><th>HA salon</th><th>Écart HA</th><th>Temps couvert</th><th>RPM médian</th><th>Part avec air entrant plus sec</th></tr></thead><tbody>';
 for(const g of groups){
  const span=g.spanHours>=24?fmt(g.spanHours/24)+' j':g.spanHours>0?fmt(g.spanHours)+' h':'–';
  html+='<tr><td>'+g.v+'</td><td>'+g.n+'</td><td>'+g.daysCovered+'</td><td>'+g.sharedDays+'</td><td>'+(g.rh==null?'–':fmt(g.rh)+' %')+'</td><td>'+(g.ha==null?'–':fmt(g.ha)+' g/m³')+'</td><td>'+(g.delta==null?'–':fmt(g.delta)+' g/m³')+'</td><td>'+span+'</td><td>'+(g.rpm==null?'–':fmt(g.rpm)+' ('+g.rpmSamples+')')+'</td><td>'+(g.dryingShare==null?'–':fmt(g.dryingShare*100)+' % ('+g.deltaSamples+')')+'</td></tr>';
 }
 html+='</tbody></table>';
 const usable=groups.filter(g=>g.n>=min);
 let advice='';
 if(result.status==='no-speed-data')advice='Aucun relevé ne contient un niveau manuel identifié. Les codes bruts VMI+ ne sont volontairement pas assimilés aux niveaux 1/2/3. L’analyse reste donc indisponible avec cet import seul.';
 else if(result.status==='insufficient')advice='Données insuffisantes : il faut au moins '+min+' relevés identifiés par niveau pour établir une comparaison. Les résultats partiels restent visibles mais ne permettent pas de conclure.';
 else advice='Comparaison descriptive disponible pour '+usable.map(g=>'niveau '+g.v).join(', ')+'. Le nombre de jours communs affiché correspond au meilleur recoupement avec un seul autre niveau, et non à l’addition de dates provenant de plusieurs comparaisons. Les statistiques générales restent descriptives : les heures, la météo et l’occupation peuvent différer. Aucun niveau n’est désigné comme optimal.';
 const context=analysisContext.speedTimePanel;
 let contextHtml='<h4>Comparaison par tranche horaire et dates communes</h4><p class="muted">Chaque paire de niveaux est comparée séparément, dans la même tranche de 6 h et uniquement sur les mêmes dates calendaires. Il faut au moins 2 dates communes qualifiées, avec au moins 3 relevés par niveau et par date, et 5 relevés par niveau au total sur ces dates. Les relevés sont d’abord résumés par jour, puis chaque jour reçoit le même poids dans la médiane finale.</p>';
 const readyComparisons=context.comparisons.filter(item=>item.ready);
 if(!readyComparisons.length){
  const overlaps=context.comparisons.filter(item=>item.sharedDayCount>0);
  if(!overlaps.length){
   contextHtml+='<div class="advice">Aucune date commune n’a été trouvée entre deux niveaux manuels dans une même tranche horaire. Il n’est donc pas possible de neutraliser suffisamment les différences de dates. Les codes bruts Vitesse ne sont pas utilisés.</div>';
  }else{
   contextHtml+='<table><thead><tr><th>Horaire</th><th>Paire de niveaux</th><th>Dates qualifiées (brutes)</th><th>Relevés sur les dates qualifiées</th><th>État</th></tr></thead><tbody>';
   for(const item of overlaps){
    contextHtml+='<tr><td>'+item.label+'</td><td>'+item.speeds[0]+' / '+item.speeds[1]+'</td><td>'+item.qualifiedDayCount+' / '+context.minDays+' ('+item.sharedDayCount+' brutes)</td><td>'+item.sampleCountFirst+' / '+item.sampleCountSecond+'</td><td>'+item.reason+'</td></tr>';
   }
   contextHtml+='</tbody></table><div class="advice">Les recoupements actuels ne satisfont pas les critères minimaux. Aucune médiane comparative n’est affichée : c’est préférable à une comparaison trompeuse.</div>';
  }
 }else{
  contextHtml+='<table><thead><tr><th>Horaire</th><th>Paire</th><th>Jours qualifiés</th><th>Relevés A / B</th><th>HA air entrant A / B</th><th>Écart HA A / B</th><th>Écart météo B − A</th><th>Différence d’écart B − A</th></tr></thead><tbody>';
  for(const item of readyComparisons){
   const first=item.first,second=item.second;
   const incoming=first.medianIncomingHA==null||second.medianIncomingHA==null?'–':fmt(first.medianIncomingHA)+' / '+fmt(second.medianIncomingHA)+' g/m³';
   const delta=first.medianDeltaHA==null||second.medianDeltaHA==null?'–':fmt(first.medianDeltaHA)+' / '+fmt(second.medianDeltaHA)+' g/m³';
   const weatherDifference=item.medianIncomingHADifference==null?'–':(item.medianIncomingHADifference>0?'+':'')+fmt(item.medianIncomingHADifference)+' g/m³';
   const deltaDifference=item.medianDeltaHADifference==null?'–':(item.medianDeltaHADifference>0?'+':'')+fmt(item.medianDeltaHADifference)+' g/m³';
   contextHtml+='<tr><td>'+item.label+'</td><td>'+item.speeds[0]+' / '+item.speeds[1]+'</td><td>'+item.qualifiedDayCount+'</td><td>'+item.sampleCountFirst+' / '+item.sampleCountSecond+'</td><td>'+incoming+'</td><td>'+delta+'</td><td>'+weatherDifference+'</td><td>'+deltaDifference+'</td></tr>';
  }
  contextHtml+='</tbody></table><div class="advice">HA air entrant = contexte hygrométrique de l’air extérieur introduit. « Écart météo B − A » mesure la différence d’humidité absolue entrante entre les deux modes. L’écart HA = humidité absolue intérieure moins air entrant ; « Différence d’écart » est calculée date par date avant agrégation. Les deux niveaux sont mesurés les mêmes jours et dans la même tranche, mais pas nécessairement aux mêmes minutes. Cette comparaison ne contrôle pas l’occupation, les apports d’humidité ni tous les écarts météo ; elle ne prouve pas un effet causal et ne désigne pas une vitesse optimale.</div>';
 }

 const periods=compareOperatingPeriods(data,{periodDays:7,minSamples:12,minDays:3});
 let periodHtml='<h4>Évolution entre deux périodes successives</h4><p class="muted">Comparaison sur 7 jours consécutifs, à Mode et tranche horaire identiques. Minimum : 12 relevés et 3 jours distincts dans chacune des deux périodes.</p>';
 if(periods.status!=='comparison-available'){
  periodHtml+='<div class="advice">Pas encore assez de données Mode réparties sur deux périodes successives comparables. Il faut au moins 12 relevés sur 3 jours dans chaque période, pour un même Mode et une même tranche horaire. Les codes Vitesse bruts ne sont pas utilisés.</div>';
 }else{
  periodHtml+='<p class="muted">Période précédente : '+periods.periods[0].start+' au '+periods.periods[0].end+' · Période récente : '+periods.periods[1].start+' au '+periods.periods[1].end+'.</p>';
  periodHtml+='<table><thead><tr><th>Mode / horaire</th><th>Relevés / jours<br>précédent → récent</th><th>Débit (m³/h)<br>médiane · Δ</th><th>RPM<br>médiane · Δ</th><th>PWM brut<br>médiane · Δ</th><th>Pression moteur brute<br>médiane · Δ</th></tr></thead><tbody>';
  for(const item of periods.comparisons.filter(entry=>entry.comparable)){
   const show=key=>{
    const value=item.deltas[key];
    if(!value)return '–';
    const percent=value.relativePercent==null?'': ' ('+(value.relativePercent>0?'+':'')+fmt(value.relativePercent)+' %)';
    return fmt(value.previous)+' → '+fmt(value.current)+' · '+(value.absolute>0?'+':'')+fmt(value.absolute)+percent;
   };
   periodHtml+='<tr><td>'+item.mode+' · '+item.label+'</td><td>'+item.previous.sampleCount+'/'+item.previous.dayCount+' → '+item.current.sampleCount+'/'+item.current.dayCount+'</td><td>'+show('debit')+'</td><td>'+show('rpm')+'</td><td>'+show('vmiPwmRaw')+'</td><td>'+show('motorPressureRaw')+'</td></tr>';
  }
  periodHtml+='</tbody></table><div class="advice">Les écarts sont descriptifs, sans seuil automatique d’alerte. Une évolution du débit, du régime ou des signaux bruts ne prouve pas un filtre encrassé ni une panne. Les changements de météo, d’installation, de réglage, d’entretien et les conditions d’utilisation peuvent expliquer une partie des différences.</div>';
 }
 $('speedAnalysis').innerHTML=html+'<div class="advice">'+advice+'</div>'+contextHtml+periodHtml;
}










function formatDataAge(timestamp){
 const age=Date.now()-timestamp;
 if(age<0)return 'horodatage futur à vérifier';
 const minutes=Math.floor(age/60000);
 if(minutes<1)return 'à l’instant';
 if(minutes<60)return 'il y a '+minutes+' min';
 const hours=Math.floor(minutes/60);
 if(hours<24)return 'il y a '+hours+' h';
 return 'il y a '+Math.floor(hours/24)+' j';
}
function renderDataOverview(){
 const now=Date.now();
 const overview=buildDataOverview({
  history:hist,
  analysisHistory:filterRawDateHistory(hist,MIN_VALID,now),
  sourceArchives,
  sourceArchivesLoaded,
  liveSamples,
  stateTelemetry,
  now,
  formatNumber:fmt,
  formatTimestamp:fmtLocal
 });
 $('dataAvailabilityStatus').textContent=overview.storedCount
  ? overview.eligibleCount+' relevé(s) admissible(s) à l’analyse sur '+overview.storedCount+' stocké(s).'+
    (overview.excludedCount?' '+overview.excludedCount+' relevé(s) conservé(s) mais non retenu(s) par le filtre d’éligibilité.':'')
  : 'Aucun relevé historique local disponible.';
 $('dataStoredCount').textContent=String(overview.storedCount);
 $('dataStoredDetail').textContent=overview.eligibleCount+' admissible(s) à l’analyse · '+overview.excludedCount+' non retenu(s)';
 const reasons=overview.exclusionReasons;
 const reasonParts=[];
 if(reasons.factoryTestCount)reasonParts.push(reasons.factoryTestCount+' essai(s) d’usine');
 if(reasons.knownAnalysisExclusionCount)reasonParts.push(reasons.knownAnalysisExclusionCount+' doublon(s) inter-archives en quarantaine analytique réversible');
 if(reasons.rawDateIneligibleCount)reasonParts.push(reasons.rawDateIneligibleCount+' date(s) brute(s) non admissible(s)');
 if(reasons.invalidTimestampCount)reasonParts.push(reasons.invalidTimestampCount+' horodatage(s) invalide(s) ou hors période');
 if(reasons.otherCount)reasonParts.push(reasons.otherCount+' autre(s) exclusion(s)');
 $('dataExclusionDetail').textContent=overview.excludedCount
  ? 'Non retenus : '+(reasonParts.join(' · ')||'motif non classé')+'. Les relevés restent conservés.'
  : 'Aucune exclusion temporelle ou métier dans cet historique.';
 $('dataPeriod').textContent=overview.periodStart==null?'–':fmtLocal(overview.periodStart)+' → '+fmtLocal(overview.periodEnd);
 $('dataLatest').textContent=overview.latestTimestamp==null?'–':fmtLocal(overview.latestTimestamp);
 $('dataLatest').parentElement.querySelector('small').textContent=overview.latestTimestamp==null
  ? 'Aucun horodatage admissible.'
  : 'Mis à jour '+formatDataAge(overview.latestTimestamp)+'.';
 const quality=$('dataQualityOverview');
 quality.className=overview.qualityMessage.hasWarnings?'note warn':'note';
 quality.textContent=overview.qualityMessage.text;
 $('dataSourceArchiveCount').textContent=overview.sourceArchiveCount==null?'–':String(overview.sourceArchiveCount);
 $('dataArchiveLinkedCount').textContent=overview.recordsWithAvailableArchiveCount==null?'–':String(overview.recordsWithAvailableArchiveCount);
 $('dataArchiveMissingCount').textContent=overview.recordsWithMissingArchiveCount==null?'–':String(overview.recordsWithMissingArchiveCount);
 $('dataNoArchiveLinkCount').textContent=String(overview.recordsWithoutArchiveReferenceCount);
 $('dataSourceRowCount').textContent=String(overview.recordsWithSourceRowCount);
 $('dataLiveCounts').textContent=overview.liveSampleCount+' capture(s) · '+overview.stateTelemetryCount+' transition(s)';
}

function render(){
 const data=selectedData();
 const historyBounds=selectedHistoryPeriodBounds(data);
 const chronology=buildHistoryChronology({
  history:data,sourceArchives,liveSamples,stateTelemetry,metadata:meta,
  sourceFilter:historySourceFilter,...historyBounds
 });
 renderHistoryChronologyView(chronology,{formatDate:fmtLocal,formatNumber:fmt});
 renderDataOverview();
 const analysisData=selectedHistoricalData();
 const analysisPeriodLabels={'24h':'Dernières 24 heures','7d':'7 derniers jours','30d':'30 derniers jours',season:'Toutes les saisons disponibles',custom:'Période personnalisée'};
 Array.from(document.getElementsByTagName('button'))
  .filter(button=>button.hasAttribute('data-analysis-period'))
  .forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.analysisPeriod===analysisPeriod)));
 const analysisTimestamps=analysisData.map(row=>row.t).filter(timestamp=>Number.isFinite(timestamp)&&Number.isFinite(new Date(timestamp).getTime()));
 const analysisTimestampBounds=minMax(analysisTimestamps);
 const analysisPeriodStatus=$('analysisPeriodStatus');
 if(analysisTimestampBounds){
  analysisPeriodStatus.textContent=analysisPeriodLabels[analysisPeriod]+' · '+fmtLocal(analysisTimestampBounds.min)+' → '+fmtLocal(analysisTimestampBounds.max)+' · '+analysisData.length+' relevé(s).';
 }else{
  analysisPeriodStatus.textContent=analysisPeriod==='custom'
   ? 'Aucun relevé dans cette plage personnalisée. Vérifie les dates et la disponibilité de l’historique.'
   : analysisPeriodLabels[analysisPeriod]+' : aucun relevé historique exploitable dans cette période.';
 }
 const analysisOptions={targetRH:Number($('targetRH').value),minSamples:Number($('minSamples').value)};
  const analysisContext=buildVmiAnalysisContext(analysisData,analysisOptions);
  const dashboardDiagnosis=analysisContext.hygrometricDiagnosis;
  const assistantSummary=buildVmiAssistantSummary(analysisData,analysisOptions,analysisContext);
  latestAnalysisContext=analysisContext;
  latestAssistantSummary=assistantSummary;
  latestAnalysisMetadata={period:analysisPeriod,customStart:analysisCustomStart||null,customEnd:analysisCustomEnd||null,options:analysisOptions,periodLabel:analysisPeriodStatus.textContent||null};
  const dashboardSummary=buildDashboardDecisionSummary({
   history:filterRawDateHistory(hist,MIN_VALID),
   analysisData,
   analysisContext,
   analysisOptions,
   assistantSummary,
   metadata:meta,
   live:{connected:connected(),current:cur,lastSeen}
  });
  renderDashboardDecisionSummary(dashboardSummary);
  const rangeLabel=selectedDate?'jour '+selectedDate:(daysSetting?daysSetting+' derniers jours':'toute la période');
 document.querySelectorAll('[data-days]').forEach(button=>
  button.setAttribute('aria-pressed',String(!selectedDate&&Number(button.dataset.days)===daysSetting))
 );
 $('historyStatus').textContent=`Graphiques : ${data.length} relevés · historique importé / VMI · ${rangeLabel}.`;
 const lastRpm=filterRawDateHistory(hist,MIN_VALID).reverse().find(r=>Number.isFinite(r.rpm));
 $('rpm').textContent=lastRpm?String(lastRpm.rpm):'–';
 const quality=analysisContext.dataQuality;

 const qualityBox=$('dataQuality');
 const qualityMessage=buildDataQualityMessage(quality,{
  formatNumber:fmt,
  formatTimestamp:timestamp=>new Date(timestamp).toLocaleString('fr-FR')
 });
 const analysisExclusions=summarizeKnownAnalysisExclusions(hist);
 const qualitySummary=document.createElement('p');
 qualitySummary.className='note';
 qualitySummary.textContent=quality.total
  ? quality.total+' relevé(s) contrôlé(s) · '+quality.completeHygrometricRecords+'/'+quality.total+
    ' paires hygrométriques exploitables ('+fmt(quality.hygrometricCoveragePercent)+' %).'
  : qualityMessage.text;
 const qualityAlerts=[];
 if(quality.incompleteHygrometricRecords>0)qualityAlerts.push(quality.incompleteHygrometricRecords+' relevé(s) avec mesures cœur absentes');
 if(quality.placeholderRecords>0)qualityAlerts.push(quality.placeholderRecords+' trame(s) de remplacement exclue(s)');
 if(quality.invalidValueRecords>0)qualityAlerts.push(quality.invalidValueRecords+' relevé(s) avec valeur(s) hors plage');
 if(quality.transientSpikes?.count>0)qualityAlerts.push(quality.transientSpikes.count+' pic(s) isolé(s) à vérifier');
 if(analysisExclusions.count)qualityAlerts.push(analysisExclusions.count+' relevé(s) mis en quarantaine analytique réversible');
 const qualityAlertLine=document.createElement('p');
 qualityAlertLine.className='note';
 qualityAlertLine.textContent=!quality.total
  ? 'Aucune donnée à contrôler sur la période sélectionnée.'
  : qualityAlerts.length
   ? 'À prendre en compte : '+qualityAlerts.join(' · ')+'.'
   : 'Aucune alerte qualité détectée sur les mesures contrôlées.';
 qualityBox.className=qualityMessage.hasWarnings||qualityAlerts.length?'advice warn':'advice';
 const qualityDetails=document.createElement('details');
 qualityDetails.className='explanation-details';
 const qualitySummaryLabel=document.createElement('summary');
 qualitySummaryLabel.textContent='Détail des contrôles';
 const qualityList=document.createElement('ul');
 for(const detail of (qualityMessage.details||[qualityMessage.text])){
  const item=document.createElement('li');
  item.textContent=detail;
  qualityList.append(item);
 }
 if(analysisExclusions.count){
  const archive=analysisExclusions.archives[0];
  const item=document.createElement('li');
  item.textContent='Quarantaine analytique réversible sur l’historique complet : '+archive.count+
   ' relevé(s) du fichier '+archive.fileName+' (lignes source '+archive.firstSourceRow+' à '+archive.lastSourceRow+
   ') exclus des analyses, graphiques, exports analytiques et indicateurs globaux d’éligibilité/qualité, car une séquence strictement identique a été retrouvée dans une archive CSV à une date différente. Les relevés, les dates et les archives originales restent inchangés et consultables dans l’historique brut.';
  qualityList.append(item);
 }
 qualityDetails.append(qualitySummaryLabel,qualityList);
 qualityBox.replaceChildren(qualitySummary,qualityAlertLine,qualityDetails);
 renderCharts(filterAnalyticallyEligibleRecords(data),selectedDate,$);
 renderStateTelemetryPanel();
 renderRecommendation(analysisData,{container:$('recommendation'),targetRH:Number($('targetRH').value),median,absoluteHumidity,isPlausibleTemperature,isPlausibleHumidity,format:fmt});renderSeasonalAdvice(analysisData,{container:$('seasonalAdvice'),analysisContext,format:fmt,formatShort:fmtShort});renderHygrometricPeriodsView(analysisContext.hygrometricPeriods,{container:$('hygroPeriods'),formatDuration,formatNumber:fmt});renderIntelligentDiagnosis(dashboardDiagnosis,analysisData,assistantSummary);
 renderTemporalAnalysis(analysisContext);renderTemporalAnalysisDetails(analysisContext,{format:fmt});analyzeSpeeds(analysisData,analysisContext);renderEnergyReadiness(analysisData,{analysisContext});renderFanEnergyEstimate(analysisData,{fanEnergyEstimate:$('fanEnergyEstimate'),fanEnergyByMode:$('fanEnergyByMode'),analysisContext,format:fmt,formatShort:fmtShort});renderDailyEnergyClimateContext(analysisData,{dailyEnergyClimateContext:$('dailyEnergyClimateContext'),analysisContext,format:fmt});renderWeeklyDiagnostic(analysisData,{weeklyDiagnostic:$('weeklyDiagnostic'),analysisContext,format:fmt});renderVmiAnalysisExplanations(assistantSummary,{documentRef:document,targets:{speeds:$('speedAnalysis'),airflow:$('speedAnalysis'),seasonal:$('seasonalAdvice'),energy:$('energyEstimateCard')}});renderFreshness();
}
$('targetRH').onchange=render;$('minSamples').onchange=render;

setInterval(()=>{if(cur.sal_t!==undefined)updateLiveMetrics();else $('sampleAge').textContent=buildLiveFreshnessText(lastSeen);refreshTechnicalDiagnostic();void tickLiveSensorCapture(Date.now())},5000);
refreshTechnicalDiagnostic();
$('copyLog').onclick=()=>navigator.clipboard.writeText(logLines.join('\n')).then(()=>showError('Journal copié.'),showError);
$('clearLog').onclick=()=>{logLines=[];$('log').textContent=''};
$('themeBtn').onclick=()=>{
 const root=document.documentElement;
 const dark=root.dataset.theme?root.dataset.theme==='dark':matchMedia('(prefers-color-scheme: dark)').matches;
 root.dataset.theme=dark?'light':'dark';
 try{localStorage.setItem('vmi_modulaire_theme',root.dataset.theme)}catch(error){log('Préférence de thème non enregistrée : '+(error?.message||error))}
};
try{const theme=localStorage.getItem('vmi_modulaire_theme');if(theme)document.documentElement.dataset.theme=theme}catch(error){log('Préférence de thème non récupérée : '+(error?.message||error))}
if(!bluetoothService.isAvailable())showError('Web Bluetooth indisponible : ouvre cette page en HTTPS dans Chrome sur Android.');
init().catch(e=>recordError('Initialisation impossible : '+(e.message||e)));
