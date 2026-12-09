import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('les graphiques de débit affichent l’unité m³/h', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('Débit VMI+ (m³/h)'));
  assert.ok(html.includes('Estimation du ventilateur PUREVENT à partir du débit exporté en m³/h'));
  const chart = await readFile(new URL('../js/modules/chart-renderer.js', import.meta.url), 'utf8');
  assert.ok(chart.includes('Débit VMI+ (m³/h)'));
});

test('le code identifie l’unité Debit en m³/h', async () => {
  const operating = await readFile(new URL('../js/modules/operating-analysis.js', import.meta.url), 'utf8');
  assert.ok(operating.includes("unit: 'm³/h', verified: true"));
});

test('la référence Vision’R et les limites constructeur sont documentées', async () => {
  const doc = await readFile(new URL('../docs/reference-materiel-purevent-vision-r.md', import.meta.url), 'utf8');
  assert.ok(doc.includes("Purevent Vision'R"));
  assert.ok(doc.includes('350 m³/h'));
  assert.ok(doc.includes('169 W'));
  assert.ok(doc.includes('1 800 W'));
  assert.ok(doc.includes('99 W'));
  assert.ok(doc.includes("débit d'air exprimé en m³/h"));
});


test('le module de conseils saisonniers est inclus dans le cache hors ligne', async () => {
  const sw = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(sw.includes("'./js/modules/seasonal-advice.js'"));
  assert.ok(sw.includes("'./js/modules/history-selection.js'"));
  assert.match(sw, /const CACHE_NAME = 'vmi-(?:modulaire|test)-v\d+-cache-\d+';/);
});


test('l’assistant est contextuel au Diagnostic et ses données restent disponibles hors ligne', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(!html.includes('id="assistantVmi"'));
  assert.ok(!html.includes('Assistant intelligent VMI'));
  assert.ok(html.includes('id="diagnosisEvidence"'));
  const sw = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(sw.includes("'./js/modules/assistant-summary.js'"));
  assert.ok(sw.includes("'./js/modules/assistant-view.js'"));
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.ok(app.includes("from './modules/assistant-view.js'"));
  assert.ok(app.includes('renderVmiContextualAssistant(article,item,assistantSummary,'));
  const view = await readFile(new URL('../js/modules/assistant-view.js', import.meta.url), 'utf8');
  assert.ok(view.includes('Comprendre ce constat'));
  assert.ok(view.includes('renderVmiAnalysisExplanations'));
  assert.ok(app.includes('diagnosisAdditionalRecommendations'));
});

test('l’assistant reste local, consomme le contexte partagé et ne modifie aucune commande Bluetooth', async () => {
  const assistant = await readFile(new URL('../js/modules/assistant-summary.js', import.meta.url), 'utf8');
  const context = await readFile(new URL('../js/modules/analysis-context.js', import.meta.url), 'utf8');
  assert.ok(assistant.includes('buildVmiAnalysisContext'));
  assert.ok(context.includes('buildHygrometricAnalysisContext'));
  assert.ok(context.includes('buildOperatingAnalysisContext'));
  assert.ok(context.includes('buildEnergyAnalysisContext'));
  assert.ok(assistant.includes('Aucune commande de vitesse'));
  assert.ok(!assistant.includes('fetch('));
});

test('la sauvegarde v2 restaure les archives source dans la même transaction que l’historique', async () => {
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const sw = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(app.includes('createBackupSnapshotV2'));
  assert.ok(app.includes('prepareSourceArchiveRestoreEntries'));
  assert.ok(app.includes('await dbSetMany([...entries,...sourceRestore.entries])'));
  assert.ok(app.includes('const includeSources=includeInput instanceof HTMLInputElement && includeInput.checked'));
  assert.ok(html.includes('id="includeSourceArchives"'));
  assert.ok(html.includes('id="backupSourceEstimate"'));
  assert.ok(sw.includes("'./js/modules/source-archive.js'"));
});


test('les textes explicatifs sont accessibles en info-bulles sans masquer les mesures et états', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok((html.match(/data-info-tooltip/g) || []).length >= 6);
  for (const phrase of [
    'Constats fondés',
    '« À jour » signifie',
    'La période du diagnostic suit',
    'Les médianes quotidiennes et saisonnières',
    'Le moteur de conseil existant distingue',
    'Les modes manuels 1, 2 et 3',
    'Les graphiques, les fichiers sources archivés',
    'Les lignes sans identifiant d’archive',
    'Les séries sont comparables uniquement',
    'Les fichiers sources originaux, les exports',
    'Un relevé sans lien d’archive enregistré'
  ]) {
    assert.ok(html.includes(phrase), `L’explication méthodologique « ${phrase} » reste dans l’interface.`);
    assert.ok(!html.includes(`data-info-tooltip>${phrase}`), `L’explication méthodologique « ${phrase} » reste visible, hors info-bulle.`);
  }
  assert.ok(html.includes('Toute modification de réglage reste manuelle.'), 'La règle de commande manuelle reste dans le HTML visible.');
  assert.ok(html.includes('class="note">La VMI transmet son flux historique'));
  assert.ok(html.includes('class="note">Importer un export VMI+ CSV ou Excel.'));
  assert.ok(!html.includes('data-info-tooltip>La VMI transmet son flux historique'));
  assert.ok(!html.includes('data-info-tooltip>Importer un export VMI+ CSV ou Excel.'));
  assert.ok(html.includes('id="dashboardLiveMeasurementStatus" class="note dashboard-measurement-status"'));
  assert.ok(html.includes('id="liveCaptureStatus" role="status" aria-live="polite"'));
  assert.ok(html.includes('id="unverifiedAdvancedCommands"'));

  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.ok(app.includes("from './modules/info-tooltips.js'"));
  assert.ok(app.includes('enhanceInfoTooltips(document)'));

  const tooltips = await readFile(new URL('../js/modules/info-tooltips.js', import.meta.url), 'utf8');
  assert.ok(tooltips.includes("aria-label', 'Afficher l’explication'"));
  assert.ok(tooltips.includes("event.key !== 'Escape'"));
  assert.ok(tooltips.includes("details.info-tooltip[open]"));

  const energy = await readFile(new URL('../js/modules/energy-readiness-renderer.js', import.meta.url), 'utf8');
  const telemetry = await readFile(new URL('../js/modules/bluetooth-telemetry-chart.js', import.meta.url), 'utf8');
  assert.ok(!energy.includes("help.setAttribute('data-info-tooltip', 'true')"));
  assert.ok(!energy.includes("source.setAttribute('data-info-tooltip', 'true')"));
  assert.ok(energy.includes("if (description) parent.append(element(documentRef, 'p', description, 'muted'));"));
  assert.ok(!telemetry.includes("note.dataset.infoTooltip = 'true'"));
  assert.ok(telemetry.includes('note.textContent = `Source : historique VMI+'));
  assert.ok(telemetry.includes('container.append(note)'));

  const sw = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(sw.includes("'./js/modules/info-tooltips.js'"));
  assert.ok(sw.includes("vmi-test-v24-cache-43"));
});
