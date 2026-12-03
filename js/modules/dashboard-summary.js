/**
 * Contrat de synthèse décisionnelle de l'accueil.
 * Assemble des résultats existants sans modifier les règles métier ni piloter la VMI.
 */
import { buildVmiAnalysisContext } from './analysis-context.js';
import { buildVmiAssistantSummary } from './assistant-summary.js';
import { psychro } from './psychrometry.js';

const finiteOrNull = value => Number.isFinite(value) ? value : null;
const validTimestamp = value =>
  Number.isFinite(value) && Number.isFinite(new Date(value).getTime());

/**
 * Construit le modèle de données de l'accueil à partir de l'historique, du contexte
 * analytique existant et de l'état Bluetooth observé. L'historique complet sert à
 * dater les données ; analysisData définit la période utilisée par les analyses.
 *
 * @param {{
 *   history?:Array<Object>,
 *   analysisData?:Array<Object>,
 *   analysisContext?:Object|null,
 *   assistantSummary?:Object|null,
 *   analysisOptions?:{targetRH?:number,minSamples?:number},
 *   metadata?:Object,
 *   live?:{connected?:boolean,current?:Object,lastSeen?:Object}
 * }} [input]
 * @param {number} [now] Horodatage courant en millisecondes, injectable pour les tests.
 * @returns {import('../types/vmi-types.js').DashboardDecisionSummary} Modèle stable destiné au rendu de l'accueil.
 */
export function buildDashboardDecisionSummary(input = {}, now = Date.now()) {
  const history = Array.isArray(input.history) ? input.history : [];
  const analysisData = Array.isArray(input.analysisData) ? input.analysisData : history;
  const analysisOptions = input.analysisOptions || {};
  const analysisContext = input.analysisContext ||
    buildVmiAnalysisContext(analysisData, analysisOptions);
  const assistantSummary = input.assistantSummary ||
    buildVmiAssistantSummary(analysisData, analysisOptions, analysisContext);

  const historyTimestamps = history
    .map(row => row?.t)
    .filter(validTimestamp)
    .sort((a, b) => a - b);
  const analysisTimestamps = analysisData
    .map(row => row?.t)
    .filter(validTimestamp)
    .sort((a, b) => a - b);

  const latestHistoryAt = historyTimestamps.length
    ? historyTimestamps[historyTimestamps.length - 1] : null;
  const latestMeasurementRow = history
    .filter(row => validTimestamp(row?.t) &&
      ['st', 'sh', 'te', 'he'].some(key => Number.isFinite(row?.[key])))
    .reduce((latest, row) => !latest || row.t > latest.t ? row : latest, null);
  const latestMeasurementPsychro = latestMeasurementRow ? psychro(latestMeasurementRow) : {};
  const latestMeasurementSource = latestMeasurementRow?.sourceArchiveId || latestMeasurementRow?.sourceFileName
    ? 'Import VMI+' + (latestMeasurementRow.sourceFileName ? ' · ' + latestMeasurementRow.sourceFileName : ' · archive source')
    : 'Origine non documentée';
  const diagnosis = analysisContext.hygrometricDiagnosis || {};
  const quality = analysisContext.dataQuality || {};
  const periods = analysisContext.hygrometricPeriods || {};
  const daily = analysisContext.dailyTrends || {};
  const observations = Array.isArray(diagnosis.observations) ? diagnosis.observations : [];

  // Ces états ne font que présenter les sorties du moteur actuel.
  // Aucun moteur existant ne qualifie une panne comme « anomalie probable ».
  const insufficient = diagnosis.status !== 'analysis-available';
  const needsMonitoring = diagnosis.coverageLevel === 'faible' ||
    observations.some(item => item?.level === 'caution');
  const status = insufficient ? 'insufficient-data'
    : needsMonitoring ? 'to-monitor' : 'normal';
  const statusLabels = {
    'insufficient-data': 'Données insuffisantes',
    'to-monitor': 'À surveiller',
    normal: 'Aucun signal de vigilance prioritaire'
  };
  const statusExplanations = {
    'insufficient-data': 'Les règles existantes ne disposent pas des données suffisantes pour établir une conclusion.',
    'to-monitor': 'Au moins un constat de vigilance ou une couverture faible est présent dans les résultats existants.',
    normal: 'Aucun constat de vigilance prioritaire n’est ressorti des règles appliquées sur cette période. Cela ne certifie pas l’état physique de la VMI.'
  };

  const latestDay = daily.latest || null;
  const previousDay = daily.previous || null;
  const deltaHA = finiteOrNull(periods.medianDelta);
  const live = input.live || {};
  const current = live.current || {};
  const lastSeen = live.lastSeen || {};
  const observedValue = value =>
    typeof value === 'boolean' || Number.isFinite(value) ? value : null;
  const seenAt = {
    salon: finiteOrNull(lastSeen.salon),
    probes: finiteOrNull(lastSeen.probes),
    state: finiteOrNull(lastSeen.state)
  };
  const ageOf = timestamp =>
    validTimestamp(timestamp) && timestamp <= now ? now - timestamp : null;

  return {
    status,
    statusLabel: statusLabels[status],
    statusExplanation: statusExplanations[status],
    probableAnomalySupported: false,
    history: {
      recordCount: history.length,
      firstAt: historyTimestamps.length ? historyTimestamps[0] : null,
      latestAt: latestHistoryAt,
      ageMs: latestHistoryAt === null ? null : Math.max(0, now - latestHistoryAt),
      lastSyncAt: finiteOrNull(input.metadata?.lastSync),
      source: 'historique-normalise-local'
    },
    latestMeasurement: {
      timestamp: latestMeasurementRow ? latestMeasurementRow.t : null,
      sourceLabel: latestMeasurementRow ? latestMeasurementSource : 'Aucune mesure historique disponible',
      indoorTemperature: finiteOrNull(latestMeasurementRow?.st),
      indoorRelativeHumidity: finiteOrNull(latestMeasurementRow?.sh),
      incomingTemperature: finiteOrNull(latestMeasurementRow?.te),
      incomingRelativeHumidity: finiteOrNull(latestMeasurementRow?.he),
      indoorAbsoluteHumidity: finiteOrNull(latestMeasurementPsychro.haIn),
      incomingAbsoluteHumidity: finiteOrNull(latestMeasurementPsychro.haOut),
      deltaAbsoluteHumidity: Number.isFinite(latestMeasurementPsychro.haIn) &&
        Number.isFinite(latestMeasurementPsychro.haOut)
        ? latestMeasurementPsychro.haIn - latestMeasurementPsychro.haOut : null
    },
    analysisPeriod: {
      firstAt: analysisTimestamps.length ? analysisTimestamps[0] : null,
      latestAt: analysisTimestamps.length ? analysisTimestamps[analysisTimestamps.length - 1] : null,
      recordCount: analysisData.length
    },
    coverage: {
      level: diagnosis.coverageLevel || 'indéterminée',
      acceptedSampleCount: finiteOrNull(diagnosis.sampleCount) ?? 0,
      inputSampleCount: finiteOrNull(diagnosis.inputQuality?.inputSampleCount) ?? analysisData.length,
      acceptedSampleShare: finiteOrNull(diagnosis.confidenceBasis?.acceptedSampleShare),
      observedCoveragePercent: finiteOrNull(diagnosis.observedCoveragePercent),
      hygrometricRecordCoveragePercent: finiteOrNull(quality.hygrometricCoveragePercent)
    },
    confidence: assistantSummary.confidence || 'Robustesse des données indéterminée.',
    indicators: {
      indoorHumidity: {
        relativeHumidity: finiteOrNull(latestDay?.medianRH),
        absoluteHumidity: finiteOrNull(latestDay?.medianAbsoluteHumidity),
        unitRelative: '%',
        unitAbsolute: 'g/m³',
        period: latestDay?.date || null,
        sampleCount: finiteOrNull(latestDay?.sampleCount) ?? 0,
        method: 'médiane journalière des relevés valides'
      },
      indoorEvolution: {
        relativeHumidityChange: finiteOrNull(daily.changeRH),
        absoluteHumidityChange: finiteOrNull(daily.changeAbsoluteHumidity),
        unitRelative: 'point(s) HR',
        unitAbsolute: 'g/m³',
        from: previousDay?.date || null,
        to: latestDay?.date || null,
        method: 'différence entre les deux dernières médianes journalières admissibles'
      },
      incomingAirEffect: {
        deltaAbsoluteHumidity: deltaHA,
        unit: 'g/m³',
        convention: 'intérieur - air entrant',
        interpretation: deltaHA === null ? 'unavailable'
          : deltaHA > 0 ? 'incoming-drier'
            : deltaHA < 0 ? 'incoming-more-humid' : 'similar',
        sampleCount: finiteOrNull(periods.sampleCount) ?? 0,
        observedDurationMs: finiteOrNull(periods.observedDurationMs) ?? 0
      }
    },
    observedVmi: {
      connection: live.connected === true ? 'connected'
        : live.connected === false ? 'disconnected' : 'unknown',
      source: 'bluetooth-live',
      lastStateAt: seenAt.state,
      lastSeen: seenAt,
      agesMs: {
        salon: ageOf(seenAt.salon),
        probes: ageOf(seenAt.probes),
        state: ageOf(seenAt.state)
      },
      displayedSpeed: finiteOrNull(current.vit),
      boostValue: observedValue(current.boost),
      vacationValue: observedValue(current.hol)
    },
    findings: observations.map(item => ({
      code: item.code,
      level: item.level,
      title: item.title,
      detail: item.detail,
      basis: item.basis || {},
      recommendation: item.recommendation
    })),
    recommendations: Array.isArray(assistantSummary.recommendations)
      ? assistantSummary.recommendations : [],
    limits: [
      ...(Array.isArray(assistantSummary.limits) ? assistantSummary.limits : []),
      'Le statut « normal » signifie uniquement qu’aucun constat de vigilance prioritaire n’a été émis par les règles actuelles.',
      'Le moteur actuel ne produit pas de statut « anomalie probable » ; aucune panne physique n’est déduite.',
      'Les valeurs Bluetooth en direct et les analyses de l’historique sont des sources distinctes.'
    ],
    automaticCommandsEnabled: false
  };
}
