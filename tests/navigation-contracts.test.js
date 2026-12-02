import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('la navigation principale expose les six rubriques UX validées', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const nav = html.match(/<nav class="main-nav"[^>]*>([\\s\\S]*?)<\\/nav>/)?.[1];
  assert.ok(nav, 'navigation principale présente');

  const links = Array.from(nav.matchAll(/<a href="#([^"]+)">([^<]+)<\\/a>/g), match => ({
    id: match[1],
    label: match[2]
  }));

  assert.deepEqual(links, [
    { id: 'accueil', label: 'Accueil' },
    { id: 'diagnosisStatus', label: 'Diagnostic' },
    { id: 'analyses', label: 'Analyses' },
    { id: 'historique', label: 'Historique' },
    { id: 'reglages', label: 'Connexion' },
    { id: 'donnees', label: 'Données' }
  ]);

  for (const { id } of links) {
    assert.match(html, new RegExp('id="' + id + '"'), 'cible #' + id + ' présente');
  }
});
