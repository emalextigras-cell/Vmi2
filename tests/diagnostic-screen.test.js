import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('le diagnostic possède une rubrique dédiée, une période et ses preuves avant Analyses', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  const diagnosticStart = html.indexOf('id="diagnostic"');
  const analysesStart = html.indexOf('id="analyses"');
  const diagnosticEnd = html.indexOf('</section>', diagnosticStart);
  const status = html.indexOf('id="diagnosisStatus"');
  const evidence = html.indexOf('id="diagnosisEvidence"');
  const recommendations = html.indexOf('id="diagnosisRecommendations"');
  const period = html.indexOf('id="diagnosisPeriod"');
  const coverage = html.indexOf('id="coverageCard"');

  assert.ok(diagnosticStart > -1 && analysesStart > diagnosticStart);
  assert.ok(status > diagnosticStart && status < analysesStart);
  assert.ok(evidence > status && evidence < recommendations);
  assert.ok(recommendations > evidence && recommendations < analysesStart);
  assert.ok(period > diagnosticStart && period < analysesStart);
  assert.ok(coverage > diagnosticStart && coverage < analysesStart);
  assert.ok(diagnosticEnd > diagnosticStart && diagnosticEnd < analysesStart);
  assert.doesNotMatch(html.slice(diagnosticStart, diagnosticEnd), /data-r=|data-v=|data-advanced=/);
  assert.ok(app.includes('function renderIntelligentDiagnosis(result, data = [], assistantSummary = null)'));
  assert.ok(app.includes('renderIntelligentDiagnosis(dashboardDiagnosis,analysisData,assistantSummary)'));
  assert.ok(app.includes('renderVmiRecommendationList($(\'diagnosisRecommendations\'), assistantSummary?.recommendations || [], { documentRef: document })'));
  assert.ok(app.includes("Périmètre du diagnostic (sélection Analyses) : '+fmtLocal(timestampBounds.min)"));
  assert.ok(app.includes("→ '+fmtLocal(timestampBounds.max)"));
});

test('la rubrique Analyses ne contient plus une seconde copie du diagnostic', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const analysesStart = html.indexOf('id="analyses"');
  const historyStart = html.indexOf('id="historique"');
  const analyses = html.slice(analysesStart, historyStart);
  assert.doesNotMatch(analyses, /id="diagnosisStatus"|id="diagnosisEvidence"|id="coverageCard"/);
});
