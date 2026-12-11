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

test('le sélecteur BLE accepte les périphériques sans service annoncé', () => {
  const html = readFileSync(new URL('../docs/ble-notification-probe.html', import.meta.url), 'utf8');

  assert.match(html, /acceptAllDevices: true/);
  assert.match(html, /optionalServices: \[SERVICE_TELEMETRY\]/);
  assert.doesNotMatch(html, /filters: \[\s*\{\s*services:/);
});

test('la sonde inspecte le CCCD en lecture seule avant startNotifications', () => {
  const html = readFileSync(new URL('../docs/ble-notification-probe.html', import.meta.url), 'utf8');

  assert.match(html, /const CCCD_UUID = '00002902-0000-1000-8000-00805f9b34fb'/);
  assert.match(html, /characteristic\.getDescriptor\(CCCD_UUID\)/);
  assert.match(html, /descriptor\.readValue\(\)/);
  assert.match(html, /startNotifications\(\)/);
  assert.doesNotMatch(html, /descriptor\.writeValue\(/);
});


test('la sonde partage le verrou BLE multi-onglet de VMI2 avant toute connexion GATT', () => {
  const html = readFileSync(new URL('../docs/ble-notification-probe.html', import.meta.url), 'utf8');

  assert.match(html, /BLE_TAB_LOCK_NAME = 'vmi2-purevent-ble-session'/);
  assert.match(html, /navigator\.locks\.request/);
  assert.match(html, /await acquireBleTabLock\(\)/);
  assert.ok(html.indexOf('await acquireBleTabLock()') < html.indexOf('device.gatt.connect()'));
  assert.match(html, /releaseBleTabLockLease\(\)/);
  assert.match(html, /const setupStillPending = activationPending/);
  assert.match(html, /activationPending = false;\\s*releaseBleTabLockLease\(\)/);
});
