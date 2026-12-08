import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Analyses présente les cinq rubriques dans l’ordre validé', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const start = html.indexOf('<nav class="analysis-subnav"');
  const end = html.indexOf('</nav>', start);
  assert.ok(start > -1 && end > start);
  const nav = html.slice(start, end);
  const links = [...nav.matchAll(/href="#([^"]+)">([^<]+)<\/a>/g)].map(match => ({
    id: match[1], label: match[2]
  }));
  assert.deepEqual(links, [
    { id: 'analysis-hygrometry', label: 'Hygrométrie' },
    { id: 'analysis-temporal', label: 'Temporalité' },
    { id: 'analysis-speeds', label: 'Vitesses' },
    { id: 'analysis-energy', label: 'Énergie' },
    { id: 'analysis-quality', label: 'Qualité et données' }
  ]);
});

test('la période des analyses est indépendante de la période de l’Historique', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.match(html, /data-analysis-period="24h"/);
  assert.match(html, /data-analysis-period="7d" aria-pressed="true"/);
  assert.match(html, /data-analysis-period="30d"/);
  assert.match(html, /data-analysis-period="season"/);
  assert.match(html, /id="analysisCustomStart"/);
  assert.match(html, /id="analysisCustomEnd"/);
  assert.match(html, /id="applyAnalysisCustomPeriod"/);
  assert.match(app, /let analysisPeriod='7d'/);
  assert.match(app, /selectAnalysisRange\(hist/);
  assert.match(app, /daysSetting=30/);
});

test('les éléments rendus par les moteurs existants sont présents une seule fois', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /id="assistantVmi"/, 'L’assistant ne doit plus former un panneau indépendant');
  assert.match(html, /id="diagnosisEvidence"/);
  for (const id of [
    'hygroAdvice','hygroPeriods','dailyTrends','hourlyPatterns',
    'rapidChanges','hourlyProfile24h','dailyPairedHygrometry','seasonalPairedHygrometry',
    'recommendation','speedAnalysis','seasonalAdvice',
    'energyEstimateCard','fanEnergyEstimate','fanEnergyByMode','dailyEnergyClimateContext',
    'weeklyDiagnostic','energyReadiness','dataQuality'
  ]) {
    assert.equal((html.match(new RegExp('id="' + id + '"', 'g')) || []).length, 1, id + ' doit exister une seule fois');
  }
});
