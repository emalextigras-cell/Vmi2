import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('le diagnostic IA est relié à l’interface et au cache hors ligne', async () => {
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const sw = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(app, /buildAiDiagnosticExport/);
  assert.match(app, /renderAiDiagnosticMarkdown/);
  assert.match(app, /\$\('diagExport'\)/);
  assert.match(html, /id="diagExport"/);
  assert.match(html, /Exporter le diagnostic IA/);
  assert.match(sw, /vmi-test-v24-cache-48/);
  assert.match(sw, /\.\/js\/modules\/ai-diagnostic-export\.js/);
});
