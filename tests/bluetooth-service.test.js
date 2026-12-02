import test from 'node:test';
import assert from 'node:assert/strict';
import { createBluetoothService } from '../js/modules/bluetooth-service.js';

function makeService({ server, disconnectError = null } = {}) {
  const listeners = new Map();
  const statuses = [];
  const errors = [];
  const logs = [];
  let cleanupCalls = 0;
  let disconnectCalls = 0;
  let disconnectedWhileListenerAttached = false;
  const device = {
    id: 'purevent',
    name: 'Purevent',
    addEventListener(type, handler) { listeners.set(type, handler); },
    removeEventListener(type, handler) {
      if (listeners.get(type) === handler) listeners.delete(type);
    },
    gatt: {
      connected: false,
      async connect() {
        this.connected = true;
        return server;
      },
      disconnect() {
        disconnectCalls++;
        disconnectedWhileListenerAttached ||= listeners.has('gattserverdisconnected');
        if (disconnectError) throw disconnectError;
        this.connected = false;
        listeners.get('gattserverdisconnected')?.();
      }
    }
  };
  const service = createBluetoothService({
    navigatorRef: { bluetooth: { requestDevice: async () => device } },
    storageRef: { getItem: () => null, setItem: () => {} },
    sleep: async () => {},
    setStatus: status => statuses.push(status),
    log: message => logs.push(message),
    showError: error => errors.push(error),
    onNotification: () => {},
    onSessionCleanup: () => { cleanupCalls++; },
    onConnected: () => {},
    onManualConnectRequested: () => {},
    onManualConnectSettled: () => {},
    getLastStateAt: () => 0,
    isDownloadActive: () => false,
    isCommandPending: () => false,
    onAutoHistory: () => {},
    setTimeoutFn: () => 1,
    clearTimeoutFn: () => {},
    setIntervalFn: () => 2,
    clearIntervalFn: () => {}
  });
  return {
    service, device, listeners, statuses, errors, logs,
    get cleanupCalls() { return cleanupCalls; },
    get disconnectCalls() { return disconnectCalls; },
    get disconnectedWhileListenerAttached() { return disconnectedWhileListenerAttached; }
  };
}

test('ferme le GATT et retire les écouteurs si la découverte du service échoue', async () => {
  const failure = new Error('service indisponible');
  const h = makeService({
    server: { getPrimaryService: async () => { throw failure; } }
  });

  await h.service.connectBLE();

  assert.equal(h.disconnectCalls, 1);
  assert.equal(h.device.gatt.connected, false);
  assert.equal(h.listeners.has('gattserverdisconnected'), false);
  assert.equal(h.disconnectedWhileListenerAttached, false);
  assert.equal(h.cleanupCalls, 1);
  assert.equal(h.errors.find(error => error instanceof Error), failure);
  assert.ok(h.statuses.includes('Connexion impossible.'));
});

test('préserve l’erreur de connexion si la fermeture GATT échoue aussi', async () => {
  const failure = new Error('service indisponible');
  const closeFailure = new Error('déconnexion refusée');
  const h = makeService({
    server: { getPrimaryService: async () => { throw failure; } },
    disconnectError: closeFailure
  });

  await h.service.connectBLE();

  assert.equal(h.disconnectCalls, 1);
  assert.equal(h.errors.find(error => error instanceof Error), failure);
  assert.ok(h.logs.some(message => message.includes(closeFailure.message)));
  assert.equal(h.listeners.has('gattserverdisconnected'), false);
});
