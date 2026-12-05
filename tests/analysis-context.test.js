import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVmiAnalysisContext } from '../js/modules/analysis-context.js';
import { buildHygrometricPanelContext, prepareHygrometricRows } from '../js/modules/hygrometric-analysis.js';
import { buildVmiAssistantSummary } from '../js/modules/assistant-summary.js';
import * as analysis from '../js/modules/analysis.js';
import { summarizeDataQuality } from '../js/modules/data-quality.js';
import { analyzeSeasonalVentilation } from '../js/modules/seasonal-advice.js';
import { summarizeFanEnergyEstimate, summarizeFanEnergyByManualMode } from '../js/modules/energy-estimate.js';
import { summarizeDailyEnergyClimateContext } from '../js/modules/energy-climate.js';
import { summarizeWeeklyDiagnostic } from '../js/modules/weekly-diagnostic.js';

const HOUR = 3600000;
function makeHistory() {
  const start = new Date(2026, 10, 1, 0, 0, 0).getTime();
  const rows = [];
  for (let day = 0; day < 7; day++) {
    for (let hour = 0; hour < 24; hour++) {
      rows.push({
        t: start + day * 24 * HOUR + hour * HOUR,
        st: 20, sh: 60, te: 10, he: 50, tExt: 12,
        debit: 125, rpm: 1200, volumeRaw: 337,
        vmiModeRaw: hour < 8 ? 1 : hour < 16 ? 2 : 3,
        vmiSpeedRaw: 5, consTmaxRaw: 10, seasonRaw: 1
      });
    }
  }
  return rows;
}

test('le contexte partagé conserve les mêmes résultats métier et paramètres que les appels directs', () => {
  const rows = makeHistory();
  const context = buildVmiAnalysisContext(rows, { targetRH: 52, minSamples: 8 });
  assert.deepEqual(context.hygrometricDiagnosis, analysis.buildHygrometricDiagnosis(rows));
  assert.deepEqual(context.dataQuality, summarizeDataQuality(rows));
  assert.deepEqual(context.hygrometricPeriods, analysis.analyzeHygrometricPeriods(rows, { threshold: 1, maxGapHours: 2 }));
  assert.deepEqual(context.dailyTrends, analysis.summarizeDailyTrends(rows));
  assert.deepEqual(context.hourlyPatterns, analysis.analyzeHourlyPatterns(rows, 3));
  assert.deepEqual(context.hourlyProfile24h, analysis.analyzeHourlyProfile24h(rows, 3));
  assert.deepEqual(context.dailyPairedHygrometry, analysis.summarizeDailyPairedHygrometry(rows, 3));
  assert.deepEqual(context.seasonalPairedHygrometry, analysis.summarizeSeasonalPairedHygrometry(rows));
  assert.deepEqual(context.rapidChanges, analysis.detectRapidChanges(rows));
  assert.deepEqual(context.speedLevels, analysis.analyzeSpeedLevels(rows, 8, 52));
  assert.deepEqual(context.speedTimeAssistant, analysis.analyzeSpeedTimeContext(rows, { minSamples: 10, minDays: 5 }));
  assert.deepEqual(context.speedTimePanel, analysis.analyzeSpeedTimeContext(rows, { minSamples: 5, minDays: 2 }));
  assert.deepEqual(context.seasonalVentilation, analyzeSeasonalVentilation(rows));
  assert.deepEqual(context.fanEnergyEstimate, summarizeFanEnergyEstimate(rows));
  assert.deepEqual(context.fanEnergyByMode, summarizeFanEnergyByManualMode(rows));
  assert.deepEqual(context.dailyEnergyClimate, summarizeDailyEnergyClimateContext(rows));
  assert.deepEqual(context.weeklyDiagnostic, summarizeWeeklyDiagnostic(rows));
  assert.deepEqual(context.energyReadiness, analysis.summarizeEnergyReadiness(rows));
  assert.deepEqual(context.operatingReference, analysis.summarizeOperatingReference(rows));
  assert.deepEqual(context.rawVmiMode, analysis.summarizeRawVmiMode(rows));
  assert.deepEqual(context.rawVmiSpeed, analysis.summarizeRawVmiSpeed(rows));
  assert.deepEqual(context.temperatureLimit, analysis.summarizeTemperatureLimit(rows));
});

test('l’assistant produit le même modèle avec ou sans résultats pré-calculés', () => {
  const rows = makeHistory();
  const options = { targetRH: 52, minSamples: 8 };
  const context = buildVmiAnalysisContext(rows, options);
  assert.deepEqual(buildVmiAssistantSummary(rows, options, context), buildVmiAssistantSummary(rows, options));
});

test('le contexte n’altère pas les données historiques fournies', () => {
  const rows = makeHistory();
  const before = structuredClone(rows);
  buildVmiAnalysisContext(rows);
  assert.deepEqual(rows, before);
});

test('le contexte hygrométrique mutualise la préparation sans changer les règles de chaque analyse', () => {
  const t0 = new Date(2026, 10, 10, 8, 0, 0).getTime();
  const rows = [
    { t: t0, st: 20, sh: 55, te: 10, he: 40 },
    { t: t0, st: 20, sh: 70, te: 10, he: 40 },
    { t: t0 + HOUR, st: 20, sh: 60, te: 10, he: 40 },
    { t: t0 + HOUR, st: 20, sh: 150, te: 10, he: 40 },
    { t: t0 + 2 * HOUR, st: 20, sh: 80 },
    { t: t0 + 3 * HOUR, st: 20, sh: 20, te: 10, he: 40 },
    { t: t0 + 4 * HOUR, st: 20, sh: 50, t1: 20, h1: 50, te: 20, he: 50 }
  ];
  const before = structuredClone(rows);
  const context = buildHygrometricPanelContext(rows);
  const diagnosis = analysis.buildHygrometricDiagnosis(rows);
  const fullContext = buildVmiAnalysisContext(rows);
  const pairedPreparation = prepareHygrometricRows(rows);

  assert.deepEqual(analysis.buildHygrometricDiagnosis(rows, {}, pairedPreparation), diagnosis);
  assert.deepEqual(
    analysis.buildHygrometricDiagnosis(rows, { dryDelta: 1.5 }, pairedPreparation),
    analysis.buildHygrometricDiagnosis(rows, { dryDelta: 1.5 })
  );
  assert.deepEqual(analysis.analyzeHourlyProfile24h(rows, 3, pairedPreparation.rows), analysis.analyzeHourlyProfile24h(rows, 3));
  assert.deepEqual(analysis.summarizeDailyPairedHygrometry(rows, 3, pairedPreparation.rows), analysis.summarizeDailyPairedHygrometry(rows, 3));
  assert.deepEqual(analysis.summarizeSeasonalPairedHygrometry(rows, {}, pairedPreparation.rows), analysis.summarizeSeasonalPairedHygrometry(rows));
  assert.deepEqual(
    analysis.summarizeSeasonalPairedHygrometry(rows, { minSamplesPerDay: 2, minDays: 1 }, pairedPreparation.rows),
    analysis.summarizeSeasonalPairedHygrometry(rows, { minSamplesPerDay: 2, minDays: 1 })
  );
  assert.deepEqual(buildHygrometricPanelContext(rows, pairedPreparation.rows), context);
  assert.deepEqual(fullContext.hygrometricDiagnosis, diagnosis);
  assert.deepEqual(fullContext.dataQuality, summarizeDataQuality(rows));
  assert.deepEqual(fullContext.hygrometricPeriods, context.hygrometricPeriods);
  assert.deepEqual(fullContext.dailyTrends, context.dailyTrends);
  assert.deepEqual(fullContext.hourlyPatterns, context.hourlyPatterns);
  assert.deepEqual(fullContext.rapidChanges, context.rapidChanges);
  assert.deepEqual(fullContext.hourlyProfile24h, analysis.analyzeHourlyProfile24h(rows, 3));
  assert.deepEqual(fullContext.dailyPairedHygrometry, analysis.summarizeDailyPairedHygrometry(rows, 3));
  assert.deepEqual(fullContext.seasonalPairedHygrometry, analysis.summarizeSeasonalPairedHygrometry(rows));

  assert.deepEqual(context.hygrometricPeriods, analysis.analyzeHygrometricPeriods(rows, { threshold: 1, maxGapHours: 2 }));
  assert.deepEqual(context.dailyTrends, analysis.summarizeDailyTrends(rows));
  assert.deepEqual(context.hourlyPatterns, analysis.analyzeHourlyPatterns(rows, 3));
  assert.deepEqual(context.rapidChanges, analysis.detectRapidChanges(rows));
  // Les horodatages contradictoires sont exclus ; les relevés intérieurs
  // sans mesures d'air entrant restent disponibles pour les tendances journalières.
  assert.equal(context.hygrometricPeriods.sampleCount, 2);
  assert.equal(context.hourlyPatterns.buckets.reduce((sum, bucket) => sum + bucket.sampleCount, 0), 2);
  assert.equal(context.dailyTrends.days.reduce((sum, day) => sum + day.sampleCount, 0), 3);
  assert.equal(diagnosis.inputQuality.conflictingTimestampCount, 1);
  assert.deepEqual(rows, before);
});
