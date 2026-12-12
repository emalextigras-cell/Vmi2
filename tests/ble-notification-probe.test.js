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

test('la sonde ne chevauche pas une opération CCCD en attente et affiche les octets reçus', () => {
  const html = readFileSync(new URL('../docs/ble-notification-probe.html', import.meta.url), 'utf8');

  assert.match(html, /let inspectionTimedOut = false/);
  assert.match(html, /if \(inspectionTimedOut\)/);
  assert.ok(
    html.indexOf('if (inspectionTimedOut)') < html.indexOf('characteristic.startNotifications()'),
    'startNotifications ne doit pas démarrer si une opération GATT précédente a expiré.'
  );
  assert.match(html, /const MAX_RAW_FRAME_LOGS = 20/);
  assert.match(html, /new Uint8Array\(dataView\.buffer, dataView\.byteOffset, dataView\.byteLength\)/);
  assert.match(html, /octets de la valeur caractéristique=/);
  assert.match(html, /XOR=/);
  assert.match(html, /ATT\/HCI de bas niveau restent masqués/);
});
