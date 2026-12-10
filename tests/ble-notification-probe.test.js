import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';

test('la page de test BLE contient un script JavaScript syntaxiquement valide', () => {
  const html = readFileSync(new URL('../docs/ble-notification-probe.html', import.meta.url), 'utf8');
  const match = html.match(/<script>([\\s\\S]*?)<\\/script>/i);
  assert.ok(match, 'Le script inline de la page doit être présent.');
  assert.doesNotThrow(() => new Script(match[1], { filename: 'ble-notification-probe.inline.js' }));
});

test('la page propose les trois délais et n’effectue aucune écriture GATT', () => {
  const html = readFileSync(new URL('../docs/ble-notification-probe.html', import.meta.url), 'utf8');
  assert.match(html, /value="0"/);
  assert.match(html, /value="1000"/);
  assert.match(html, /value="3000"/);
  assert.match(html, /startNotifications\\(\\)/);
  assert.doesNotMatch(html, /writeValue\\s*\\(/);
  assert.doesNotMatch(html, /sendCommand|writeRegister|writeValueWithResponse/);
});
