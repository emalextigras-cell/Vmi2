import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('les explications longues sont accessibles dans des sections repliées', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const css = await readFile(new URL('../css/style.css', import.meta.url), 'utf8');

  assert.doesNotMatch(html, /data-info-tooltip/, 'Les paragraphes explicatifs ne sont plus convertis en bulles isolées.');
  assert.doesNotMatch(html, /Comprendre simplement le fonctionnement de ta VMI|Les dernières mesures, l’état de la VMI et les graphiques, sans avoir à les chercher/,
    'Les sous-titres génériques sans information opérationnelle sont retirés.');

  for (const summary of [
    'Comment lire le diagnostic ?',
    'Fonctionnement de la synchronisation',
    'Comprendre les limites du rattrapage',
    'Comment fonctionne la période d’analyse ?',
    'Méthode et limites des comparaisons temporelles',
    'Comment interpréter la comparaison ?',
    'Comment est calculée cette estimation ?',
    'Comment lire les graphiques ?',
    'Comprendre les états et le débit',
    'Interpréter les liens d’archive',
    'Traitement et limites de l’import'
  ]) {
    assert.ok(html.includes('<summary>' + summary + '</summary>'), 'Section explicative présente : ' + summary);
  }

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

  assert.match(html, /Toute modification de réglage reste manuelle\./);
  assert.match(html, /Aucun réglage de vitesse, boost ou vacances n’est envoyé automatiquement\./);
  assert.match(html, /id="dashboardLiveMeasurementStatus"/);
  assert.match(html, /id="dashboardHistoricalMeasurementStatus"/);
});
