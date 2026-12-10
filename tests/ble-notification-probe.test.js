import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';

test('la page de reproduction BLE contient un script JavaScript syntaxiquement valide', () => {
  const html = readFileSync(new URL('../docs/ble-notification-probe.html', import.meta.url), 'utf8');
  const match = html.match(/<script>([\s\S]*?)<\/script>/i);

  assert.ok(match, 'Le script inline de la page doit être présent.');
  assert.doesNotThrow(() => new Script(match[1], { filename: 'ble-notification-probe.inline.js' }));
});
