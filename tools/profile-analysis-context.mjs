/**
 * Profile les coûts des contextes analytiques VMI2.
 *
 * Usage local :
 *   node tools/profile-analysis-context.mjs /chemin/vers/sauvegarde.json
 * Usage CI :
 *   node tools/profile-analysis-context.mjs --synthetic
 *
 * Une sauvegarde fournie en argument reste locale : elle n'est ni modifiée,
 * ni envoyée au dépôt. Le mode --synthetic n'utilise aucune donnée utilisateur.
 */
import { performance } from 'node:perf_hooks';
import { buildVmiAnalysisContext } from '../js/modules/analysis-context.js';
import { buildHygrometricAnalysisContext } from '../js/modules/analysis-context-hygrometric.js';
import { buildOperatingAnalysisContext } from '../js/modules/analysis-context-operating.js';
import { buildEnergyAnalysisContext } from '../js/modules/analysis-context-energy.js';
import { analyzeSeasonalVentilation } from '../js/modules/seasonal-advice.js';
import { selectAnalysisRange } from '../js/modules/analysis-selection.js';

const COLD_ITERATIONS = 3;
const WARM_ITERATIONS = 20;
const SYNTHETIC_SIZES = [1925, 8760, 52000];
const OPTIONS = { targetRH: 50, minSamples: 10 };
const FIVE_MINUTES = 5 * 60 * 1000;

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function timeRuns(label, operation, iterations = COLD_ITERATIONS) {
  operation(); // échauffement JIT hors mesure
  const samples = [];
  for (let index = 0; index < iterations; index += 1) {
    const started = performance.now();
    operation();
    samples.push(performance.now() - started);
  }
  return {
    label,
    iterations,
    medianMs: Number(median(samples).toFixed(3)),
    minMs: Number(Math.min(...samples).toFixed(3)),
    maxMs: Number(Math.max(...samples).toFixed(3))
  };
}

function cloneRows(rows) {
  return rows.map(row => ({ ...row }));
}

function createSyntheticRows(count) {
  const start = new Date(2026, 10, 1, 0, 0, 0).getTime();
  return Array.from({ length: count }, (_, index) => {
    const t = start + index * FIVE_MINUTES;
    const hour = new Date(t).getHours();
    const day = new Date(t).getDate();
    return {
      t,
      st: 19.5 + Math.sin(index / 288) * 1.2,
      sh: 55 + Math.sin(index / 97) * 5,
      te: 8 + Math.sin(index / 576) * 4,
      he: 75 + Math.cos(index / 113) * 8,
      tExt: 7 + Math.sin(index / 720) * 5,
      debit: 125,
      rpm: 1200,
      volumeRaw: 337,
      vmiModeRaw: hour < 8 ? 1 : hour < 16 ? 2 : 3,
      vmiSpeedRaw: 5,
      consTmaxRaw: 10,
      seasonRaw: day % 3
    };
  });
}

function createSyntheticRowsFromSource(sourceRows, count) {
  const validRows = sourceRows.filter(row =>
    Number.isFinite(row?.t) && Number.isFinite(new Date(row.t).getTime())
  );
  if (!validRows.length) {
    throw new Error('Aucun relevé avec horodatage valide dans la sauvegarde.');
  }
  const latest = validRows.reduce((max, row) => Math.max(max, row.t), -Infinity);
  const start = latest - (count - 1) * FIVE_MINUTES;
  return Array.from({ length: count }, (_, index) => ({
    ...validRows[index % validRows.length],
    t: start + index * FIVE_MINUTES
  }));
}

function profileDataset(label, rows) {
  const maxTimestamp = rows.reduce(
    (max, row) => Number.isFinite(row?.t) ? Math.max(max, row.t) : max,
    -Infinity
  );
  // Les grands jeux n'ont qu'une mesure froide : limiter le coût du benchmark
  // tout en conservant une mesure médiane répétée sur l'historique courant.
  const coldIterations = rows.length > 10000 ? 1 : COLD_ITERATIONS;
  const results = [];

  results.push(timeRuns('sélection analytique (période season)', () => {
    selectAnalysisRange(rows, { period: 'season', maxTimestamp });
  }, coldIterations));

  results.push(timeRuns('sous-contexte hygrométrique à froid', () => {
    buildHygrometricAnalysisContext(cloneRows(rows));
  }, coldIterations));

  results.push(timeRuns('sous-contexte fonctionnement à froid', () => {
    buildOperatingAnalysisContext(cloneRows(rows), OPTIONS);
  }, coldIterations));

  results.push(timeRuns('sous-contexte énergie à froid', () => {
    buildEnergyAnalysisContext(cloneRows(rows));
  }, coldIterations));

  results.push(timeRuns('analyse saisonnière à froid', () => {
    analyzeSeasonalVentilation(cloneRows(rows));
  }, coldIterations));

  results.push(timeRuns('contexte complet à froid', () => {
    buildVmiAnalysisContext(cloneRows(rows), OPTIONS);
  }, coldIterations));

  const cachedRows = cloneRows(rows);
  buildVmiAnalysisContext(cachedRows, OPTIONS);
  results.push(timeRuns('contexte complet cache chaud', () => {
    buildVmiAnalysisContext(cachedRows, OPTIONS);
  }, WARM_ITERATIONS));

  return { dataset: label, rows: rows.length, results };
}
const inputPath = process.argv[2];
const syntheticOnly = inputPath === '--synthetic';
if (!inputPath) {
  console.error('Usage : node tools/profile-analysis-context.mjs --synthetic | /chemin/vers/sauvegarde.json');
  process.exitCode = 2;
} else {
  let backup = null;
  let fileReadMs = null;
  let jsonParseMs = null;

  if (!syntheticOnly) {
    const { readFile } = await import('node:fs/promises');
    const readStarted = performance.now();
    const raw = await readFile(inputPath, 'utf8');
    fileReadMs = performance.now() - readStarted;
    const parseStarted = performance.now();
    backup = JSON.parse(raw);
    jsonParseMs = performance.now() - parseStarted;
    if (!Array.isArray(backup?.hist) || !backup.hist.length) {
      throw new Error('La sauvegarde doit contenir un tableau hist non vide.');
    }
  }

  const datasets = [];
  if (backup) {
    datasets.push(profileDataset('sauvegarde réelle', backup.hist));
    for (const size of SYNTHETIC_SIZES) {
      datasets.push(profileDataset(
        'synthétique ' + size.toLocaleString('fr-FR'),
        createSyntheticRowsFromSource(backup.hist, size)
      ));
    }
  } else {
    for (const size of SYNTHETIC_SIZES) {
      datasets.push(profileDataset(
        'synthétique déterministe ' + size.toLocaleString('fr-FR'),
        createSyntheticRows(size)
      ));
    }
  }

  console.log(JSON.stringify({
    environment: {
      node: process.version,
      platform: process.platform,
      architecture: process.arch,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'unknown',
      backupVersion: backup?.version ?? null,
      exportedAt: backup?.exportedAt ?? null,
      fileReadMs: fileReadMs == null ? null : Number(fileReadMs.toFixed(3)),
      jsonParseMs: jsonParseMs == null ? null : Number(jsonParseMs.toFixed(3))
    },
    methodology: {
      coldIterations: COLD_ITERATIONS,
      warmIterations: WARM_ITERATIONS,
      syntheticIntervalMinutes: 5,
      note: syntheticOnly
        ? 'Jeux synthétiques déterministes sans donnée utilisateur ; mesures de performance uniquement, sans conclusion hygrométrique.'
        : 'La sauvegarde réelle est mesurée séparément. Les séries synthétiques ne sont pas des observations physiques.'
    },
    datasets
  }, null, 2));
}
