import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { renderWeeklyDiagnostic } from '../js/modules/energy-analysis-renderer.js';
import { buildDataQualityMessage } from '../js/modules/data-quality.js';

test('les explications longues sont accessibles dans des sections repliées', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const css = await readFile(new URL('../css/style.css', import.meta.url), 'utf8');

  assert.doesNotMatch(html, /data-info-tooltip/, 'Les paragraphes explicatifs ne sont plus convertis en bulles isolées.');
  assert.doesNotMatch(html, /Comprendre simplement le fonctionnement de ta VMI|Les dernières mesures, l’état de la VMI et les graphiques, sans avoir à les chercher/,
    'Les sous-titres génériques sans information opérationnelle sont retirés.');

  assert.equal((html.match(/<details class="explanation-details">/g) || []).length, 14,
    'Les 14 sections explicatives statiques doivent être présentes.');
  assert.ok(html.includes('<details class="explanation-details dashboard-method-details">'),
    'La méthode ΔHA de l’Accueil est comptée séparément.');
  assert.ok(html.includes('<summary>Conservation et provenance des données</summary>'));
  assert.ok(html.includes('<summary>Chronologie et relevés détaillés</summary>'));

  assert.equal((html.match(/<details class="explanation-details">/g) || []).length, 14,
    'Les 14 explications progressives doivent toutes être présentes.');

  assert.match(css, /\.explanation-details\s*\{/);
  assert.match(css, /\.explanation-details>summary/);
  assert.match(css, /\.explanation-details>p/);

  for (const id of [
    'diagnosisEvidence','diagnosisAdditionalRecommendations','conn','disc','clk','dlh',
    'analysis-hygrometry','analysis-temporal','analysis-speeds','analysis-energy','analysis-quality',
    'historyCharts','historyChronology','dataImport','dataBackup','manualCommandsPanel'
  ]) {
    assert.ok(html.includes('id="' + id + '"'), 'Fonctionnalité existante conservée : ' + id);
  }

  assert.match(html, /Les causes proposées restent des pistes à vérifier, pas des pannes confirmées\./);
  assert.match(html, /La fenêtre est appliquée après correction des dates/);
  assert.match(html, /Les modes manuels 1, 2 et 3 sont comparés séparément du boost/);
  assert.match(html, /Comparaison observationnelle : association, pas preuve de causalité/);
  assert.ok((html.match(/ΔHA positif : air entrant plus sec/g) || []).length >= 3);
  const hygroResult = html.indexOf('id="hygroPeriods"');
  const hygroMethod = html.indexOf('<details class="explanation-details"><summary>Méthode et limites</summary>', hygroResult);
  assert.ok(hygroResult >= 0 && hygroMethod > hygroResult, 'Le résultat de durée reste avant le bloc méthodologique replié.');
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.match(app, /qualitySummary\.textContent/);
  assert.match(app, /qualityDetails\.className='explanation-details'/);
  assert.match(app, /qualitySummaryLabel\.textContent='Détail des contrôles'/);
  assert.match(app, /renderHygrometricPeriodsView\(analysisContext\.hygrometricPeriods/);
  assert.match(app, /Ce n’est pas une mesure continue/);
  const quality = await readFile(new URL('../js/modules/data-quality.js', import.meta.url), 'utf8');
  assert.match(quality, /details: parts/);
  const energy = await readFile(new URL('../js/modules/energy-analysis-renderer.js', import.meta.url), 'utf8');
  assert.match(energy, /period\.dayCount\+'\/'\+result\.windowDays/);
  assert.match(energy, /Couverture réelle/);
  assert.match(html, /Estimation du ventilateur uniquement : ce n’est pas une mesure électrique directe/);
  assert.match(html, /Ces courbes montrent les transitions d’état reçues par Bluetooth, pas une mesure continue/);
  assert.match(html, /Le fichier est traité dès sa sélection/);
  assert.match(html, /id="backfillOutcomeNote"/);
  assert.match(html, /id="operatingProfileSpeedCodeNote"/);
  assert.match(html, /id="diagnosticSharingNote"/);
  assert.match(html, /Toute modification de réglage reste manuelle\./);
  assert.match(html, /Aucun réglage de vitesse, boost ou vacances n’est envoyé automatiquement\./);
  assert.match(html, /id="dashboardLiveMeasurementStatus"/);
  assert.match(html, /id="dashboardHistoricalMeasurementStatus"/);
});


test('la couverture hebdomadaire réelle reste visible quand une fenêtre est incomplète', () => {
  const box = { className: '', innerHTML: '' };
  renderWeeklyDiagnostic([], {
    weeklyDiagnostic: box,
    format: value => String(value),
    analysisContext: {
      weeklyDiagnostic: {
        status: 'available',
        windowDays: 7,
        periods: [
          { id: 'previous', start: '2026-11-23', end: '2026-11-29', dayCount: 4, sampleCount: 18 },
          { id: 'recent', start: '2026-11-30', end: '2026-12-06', dayCount: 7, sampleCount: 31 }
        ],
        findings: [],
        comparison: { indoorHA: null, incomingHA: null, deltaHA: null },
        duplicateTimestampCount: 0,
        conflictingTimestampCount: 0,
        limits: ['Les périodes doivent disposer d’une couverture minimale.']
      }
    }
  });
  assert.match(box.innerHTML, /4\/7 jours exploitables/);
  assert.match(box.innerHTML, /7\/7 jours exploitables/);
  assert.match(box.innerHTML, /Méthode et limites/);
});

test('le contrôle qualité conserve les détails ligne par ligne pour le bloc replié', () => {
  const message = buildDataQualityMessage({
    total: 2,
    fieldCoverage: [],
    coreSensorKeys: [],
    incompleteHygrometricRecords: 0,
    placeholderRecords: 0,
    completeHygrometricRecords: 2,
    hygrometricCoveragePercent: 100,
    invalidValueRecords: 0,
    fields: [],
    transientSpikes: { count: 0, recordCount: 0, candidates: [] },
    fixedRecords: 0
  });
  assert.ok(Array.isArray(message.details));
  assert.ok(message.details.length > 0);
  assert.equal(message.text, message.details.join(' '));
});
