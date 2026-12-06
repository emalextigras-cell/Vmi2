import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('la navigation principale expose les six rubriques UX validées dans l’ordre décidé', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const navStart = html.indexOf('<nav class="main-nav"');
  const navEnd = html.indexOf('</nav>', navStart);
  assert.notEqual(navStart, -1, 'navigation principale présente');
  assert.notEqual(navEnd, -1, 'navigation principale fermée');
  const nav = html.slice(navStart, navEnd);

  const links = Array.from(nav.matchAll(/<a href="#([^"]+)">([^<]+)<\/a>/g), match => ({
    id: match[1],
    label: match[2]
  }));

  assert.deepEqual(links, [
    { id: 'reglages', label: 'Connexion' },
    { id: 'donnees', label: 'Données' },
    { id: 'graphiques', label: 'Graphiques' },
    { id: 'accueil', label: 'Accueil' },
    { id: 'diagnostic', label: 'Diagnostic' },
    { id: 'historique', label: 'Historique' }
  ]);

  for (const { id } of links) {
    assert.match(html, new RegExp('id="' + id + '"'), 'cible #' + id + ' présente');
  }
  const graphStart = html.indexOf('id="graphiques"');
  const historyStart = html.indexOf('<section class="card" id="historique">');
  assert.ok(graphStart > -1 && historyStart > graphStart, 'Graphiques précède la chronologie Historique');
});