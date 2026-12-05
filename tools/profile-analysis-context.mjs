/**
 * Profile le coût des contextes d'analyse VMI2 sur une sauvegarde JSON locale.
 *
 * Usage:
 *   node tools/profile-analysis-context.mjs /chemin/vers/vmi-sauvegarde.json
 *
 * Le fichier reste local : ce script ne l'envoie nulle part et ne le modifie pas.
 * Les jeux synthétiques réutilisent les profils de lignes de la sauvegarde, avec
 * des horodatages espacés de cinq minutes. Ils servent à mesurer la montée en
 * charge, pas à produire des conclusions hygrométriques.
 */
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { buildVmiAnalysisContext } from '../js/modules/analysis-context.js';
import { buildHygrometricAnalysisContext } from '../js/modules/analysis-context-hygrometric.js';
import { buildOperatingAnalysisContext } from '../js/modules/analysis-context-operating.js';
import { buildEnergyAnalysisContext } from '../js/modules/analysis-context-energy.js';
import { analyzeSeasonalVentilation } from '../js/modules/seasonal-advice.js';
import { selectAnalysisRange } from '../js/modules/analysis-selection.js';

const ITERATIONS = 5;
const WARM_ITERATIONS = 30;
const SYNTHETIC_SIZES = [1925, 8760, 52000];
const OPTIONS = { targetRH: 50, minSamples: 10 };

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function timeRuns(label, operation, iterations = ITERATIONS) {
  operation(); // échauffement JIT hors mesure
  const samples = [];
  for (let index = 0; index < iterations; index++) {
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

function createSyntheticRows(sourceRows, count) {
  if (!sourceRows.length) throw new Error('Impossible de créer un jeu synthétique sans relevé source.');
  const validRows = sourceRows.filter(row => Number.isFinite(row?.t) && Number.isFinite(new Date(row.t).getTime()));
  if (!validRows.length) throw new Error('Aucun relevé avec horodatage valide dans la sauvegarde.');
  const latest = validRows.reduce((max, row) => Math.max(max, row.t), -Infinity);
  if (!Number.isFinite(latest)) throw new Error('Aucun horodatage numérique exploitable dans la sauvegarde.');
  const start = latest - (count - 1) * 5 * 60 * 1000;
  return Array.from({ length: count }, (_, index) => ({
    ...validRows[index % validRows.length],
    t: start + index * 5 * 60 * 1000
  }));
}

function profileDataset(label, rows) {
  const maxTimestamp = rows.reduce((max, row) => Number.isFinite(row?.t) ? Math.max(max, row.t) : max, -Infinity);
  const results = [];

  results.push(timeRuns('sélection analytique (période season)', () => {
    selectAnalysisRange(rows, { period: 'season', maxTimestamp });
  }));

  results.push(timeRuns('sous-contexte hygrométrique à froid', () => {
    buildHygrometricAnalysisContext(cloneRows(rows));
  }));

  results.push(timeRuns('sous-contexte fonctionnement à froid', () => {
    buildOperatingAnalysisContext(cloneRows(rows), OPTIONS);
  }));

  results.push(timeRuns('sous-contexte énergie à froid', () => {
    buildEnergyAnalysisContext(cloneRows(rows));
  }));

  results.push(timeRuns('analyse saisonnière à froid', () => {
    analyzeSeasonalVentilation(cloneRows(rows));
  }));

  results.push(timeRuns('contexte complet à froid', () => {
    buildVmiAnalysisContext(cloneRows(rows), OPTIONS);
  }));

  const cachedRows = cloneRows(rows);
  buildVmiAnalysisContext(cachedRows, OPTIONS);
  results.push(timeRuns('contexte complet cache chaud', () => {
    buildVmiAnalysisContext(cachedRows, OPTIONS);
  }, WARM_ITERATIONS));

  return {
    dataset: label,
    rows: rows.length,
    results
  };
}

const inputPath = process.argv[2];
if (!inputPath) {
  console.error('Usage : node tools/profile-analysis-context.mjs /chemin/vers/sauvegarde.json');
  process.exitCode = 2;
} else {
  const readStarted = performance.now();
  const raw = await readFile(inputPath, 'utf8');
  const readMs = performance.now() - readStarted;
  const parseStarted = performance.now();
  const backup = JSON.parse(raw);
  const parseMs = performance.now() - parseStarted;
  if (!Array.isArray(backup?.hist) || !backup.hist.length) {
    throw new Error('La sauvegarde doit contenir un tableau hist non vide.');
  }

  const actualRows = backup.hist;
  const datasets = [profileDataset('sauvegarde réelle', actualRows)];
  for (const size of SYNTHETIC_SIZES) {
    datasets.push(profileDataset('synthétique ' + size.toLocaleString('fr-FR'), createSyntheticRows(actualRows, size)));
  }

  console.log(JSON.stringify({
    environment: {
      node: process.version,
      platform: process.platform,
      architecture: process.arch,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'unknown',
      backupVersion: backup.version ?? null,
      exportedAt: backup.exportedAt ?? null,
      fileReadMs: Number(readMs.toFixed(3)),
      jsonParseMs: Number(parseMs.toFixed(3))
    },
    methodology: {
      coldIterations: ITERATIONS,
      warmIterations: WARM_ITERATIONS,
      syntheticIntervalMinutes: 5,
      note: 'Les temps sont des mesures locales du processus Node. Les données synthétiques répliquent les profils de lignes et ne sont pas des observations réelles.'
    },
    datasets
  }, null, 2));
}
