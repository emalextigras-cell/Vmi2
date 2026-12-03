import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('les cinq chapitres des analyses et le diagnostic technique sont repliés par défaut', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const sections = [
    ['analysis-hygrometry', '1. Hygrométrie'],
    ['analysis-temporal', '2. Temporalité'],
    ['analysis-speeds', '3. Comparaison des vitesses'],
    ['analysis-energy', '4. Énergie estimée'],
    ['analysis-quality', '5. Qualité et données'],
    ['technicalDiagnostic', 'Diagnostic technique VMI']
  ];

  for (const [id, title] of sections) {
    const match = html.match(new RegExp('<details\\b(?=[^>]*\\bid="' + id + '")[^>]*>([\\s\\S]*?)</details>'));
    assert.ok(match, 'section repliable manquante : ' + id);
    const openingTag = match[0].slice(0, match[0].indexOf('>'));
    assert.ok(!openingTag.includes(' open'), id + ' doit être fermée au chargement');
    assert.ok(match[1].includes(title), 'titre manquant : ' + title);
  }
});
