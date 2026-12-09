import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('les graphiques de débit affichent l’unité m³/h', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('Débit VMI+ (m³/h)'));
  assert.ok(html.includes('Estimation du ventilateur uniquement : ce n’est pas une mesure électrique directe de la VMI complète.'));
  assert.ok(html.includes('<summary>Méthode et limites</summary>'));
  assert.ok(html.includes('Le calcul utilise le débit exporté en m³/h'));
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
  const css = await readFile(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /info-tooltip|data-info-tooltip/,
    'Les anciens styles de bulles ne doivent plus rester dans la feuille de style.');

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


test('les explications longues sont repliables et les informations essentielles restent visibles', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const css = await readFile(new URL('../css/style.css', import.meta.url), 'utf8');

  assert.equal((html.match(/data-info-tooltip/g) || []).length, 0);
  assert.ok(html.includes('<details class="explanation-details dashboard-method-details">'),
    'La méthode ΔHA de l’Accueil est présente.');
  assert.ok(html.includes('<summary>Conservation et provenance des données</summary>'));
  assert.ok(html.includes('<summary>Chronologie et relevés détaillés</summary>'));

  for (const phrase of [
    'Les causes proposées restent des pistes à vérifier, pas des pannes confirmées.',
    'Aucun réglage de vitesse, boost ou vacances n’est envoyé automatiquement.',
    'La fenêtre est appliquée après correction des dates',
    'Les modes manuels 1, 2 et 3 sont comparés séparément du boost.',
    'Comparaison observationnelle : association, pas preuve de causalité.',
    'ΔHA positif : air entrant plus sec',
    'Estimation du ventilateur uniquement : ce n’est pas une mesure électrique directe',
    'Ces courbes montrent les transitions d’état reçues par Bluetooth, pas une mesure continue.',
    'Un relevé sans lien d’archive enregistré n’est pas nécessairement perdu.',
    'Le fichier est traité dès sa sélection'
  ]) {
    assert.ok(html.includes(phrase), 'Information essentielle visible : ' + phrase);
  }

  assert.match(css, /\.explanation-details\s*\{/);
  assert.match(css, /\.explanation-details>summary/);
  assert.match(css, /\.explanation-details>p/);
  assert.match(css, /\.explanation-details>summary\{min-height:44px/);
  assert.match(css, /#analysis-hygrometry \.metric small\{display:block/);
  assert.ok(html.includes('id="operatingProfileSpeedCodeNote"'));
  assert.ok(html.includes('id="backfillOutcomeNote"'));
  assert.ok(html.includes('id="diagnosticSharingNote"'));

  assert.ok(html.includes('Toute modification de réglage reste manuelle.'));
  assert.ok(html.includes('id="dashboardLiveMeasurementStatus" class="note dashboard-measurement-status"'));
  assert.ok(html.includes('id="liveCaptureStatus" role="status" aria-live="polite"'));
  assert.ok(html.includes('id="unverifiedAdvancedCommands"'));

  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /info-tooltips|enhanceInfoTooltips/,
    'Le module de bulles supprimé ne doit plus être importé ni appelé.');
  const assistant = await readFile(new URL('../js/modules/assistant-view.js', import.meta.url), 'utf8');
  assert.ok(assistant.includes('Comprendre ce constat'));
  assert.ok(assistant.includes('renderVmiAnalysisExplanations'));

  const sw = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(sw.includes("vmi-test-v24-cache-49"));
  assert.doesNotMatch(sw, /info-tooltips/, 'Le module supprimé ne doit plus être précaché.');
  assert.ok(sw.includes("./js/modules/hygrometric-periods-renderer.js"));
});



test('l’export de diagnostic IA est accessible, versionné et précaché hors ligne', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  const sw = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  const exporter = await readFile(new URL('../js/modules/ai-diagnostic-export.js', import.meta.url), 'utf8');

  assert.ok(html.includes('id="exportAiDiagnostic"'));
  assert.ok(html.includes('id="aiDiagnosticType"'));
  assert.ok(['full', 'technical', 'reliability', 'scientific'].every(type => html.includes('value="' + type + '"')));
  assert.ok(html.includes('id="includeAiDiagnosticSources"'));
  assert.ok(html.includes('résumé Markdown intégré'));
  assert.ok(app.includes("from './modules/ai-diagnostic-export.js'"));
  assert.ok(app.includes('serializeSourceArchiveForBackup'));
  assert.ok(app.includes('buildTechnicalDiagnosticSnapshot'));
  assert.ok(app.includes('formatAiDiagnosticMarkdown(payload)'));
  assert.ok(app.includes('buildAiDiagnosticExport(fullPayload,diagnosticType)'));
  const exportBlock = app.slice(app.indexOf('async function exportAiDiagnostic(){'), app.indexOf('/* ---------- Graphiques SVG ---------- */'));
  assert.ok(exportBlock.includes('let exportSourceArchives=[],exportSourceArchivesLoaded=false;'));
  assert.ok(!exportBlock.includes('sourceArchives=[];'), 'Un échec d’export ne doit pas vider les archives partagées.');
  assert.ok(!exportBlock.includes('sourceArchivesLoaded=false;'), 'Un échec d’export ne doit pas modifier l’état global des archives.');
  assert.ok(exporter.includes('formulaMetadata'));
  assert.ok(sw.includes("'./js/modules/ai-diagnostic-export.js'"));
  assert.ok(sw.includes('vmi-test-v24-cache-48'));
  assert.ok(exporter.includes('AI_DIAGNOSTIC_SCHEMA_VERSION = 1'));
  assert.ok(exporter.includes('ΔHA = HA intérieure − HA air entrant'));
  assert.ok(exporter.includes('ne constitue pas une sauvegarde restaurable'));
});
