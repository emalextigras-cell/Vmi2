import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('les quatre chapitres principaux des analyses sont repliés par défaut', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const chapters = [
    ['analysis-hygrometry', '1. Hygrométrie'],
    ['analysis-temporal', '2. Temporalité'],
    ['analysis-speeds', '3. Comparaison des vitesses'],
    ['analysis-energy', '4. Énergie estimée']
  ];

  for (const [id, title] of chapters) {
    const match = html.match(new RegExp('<details\\b(?=[^>]*\\bid="' + id + '")[^>]*>([\\s\\S]*?)</details>'));
    assert.ok(match, 'chapitre repliable manquant : ' + id);
    const openingTag = match[0].slice(0, match[0].indexOf('>'));
    assert.doesNotMatch(openingTag, /\\sopen(?:\\s|=|$)/i, id + ' doit être fermé au chargement');
    assert.ok(match[1].includes(title), 'titre manquant : ' + title);
  }
});
