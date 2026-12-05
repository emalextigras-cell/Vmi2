import test from 'node:test';
import assert from 'node:assert/strict';
import { createBluetoothService } from '../js/modules/bluetooth-service.js';

function makeService({ server, disconnectError = null, writeTimeoutMs = 10000, downloadActive = false, setTimeoutFn = () => 1 } = {}) {
  const listeners = new Map();
  const statuses = [];
  const errors = [];
  const logs = [];
  const diagnostics = [];
  let cleanupCalls = 0;
  let disconnectCalls = 0;
  let disconnectedWhileListenerAttached = false;
  const scheduledDelays = [];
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
    isDownloadActive: () => downloadActive,
    isCommandPending: () => false,
    onAutoHistory: () => {},
    onDiagnostic: (category, metadata) => diagnostics.push({ category, metadata }),
    setTimeoutFn: (callback, delay) => { scheduledDelays.push(delay); return setTimeoutFn(callback, delay); },
    clearTimeoutFn: () => {},
    writeTimeoutMs,
    setIntervalFn: () => 2,
    clearIntervalFn: () => {}
  });
  return {
    service, device, listeners, statuses, errors, logs, diagnostics, scheduledDelays,
    get cleanupCalls() { return cleanupCalls; },
    get disconnectCalls() { return disconnectCalls; },
    get disconnectedWhileListenerAttached() { return disconnectedWhileListenerAttached; }
  };
}

test('compte une déconnexion GATT inattendue', async () => {
  const characteristic = {
    properties: { write: true },
    addEventListener() {},
    removeEventListener() {},
    async startNotifications() {},
    async writeValueWithResponse() {}
  };
  const server = {
    async getPrimaryService() {
      return { getCharacteristic: async () => characteristic };
    }
  };
  const h = makeService({ server });

  await h.service.connectBLE();
  assert.equal(h.device.gatt.connected, true);
  h.device.gatt.connected = false;
  h.listeners.get('gattserverdisconnected')?.();

  assert.ok(h.diagnostics.some(event => event.category === 'gatt_disconnect_unexpected'));
  assert.equal(h.listeners.has('gattserverdisconnected'), false);
});

test('compte un échec de déconnexion GATT demandé manuellement', async () => {
  const characteristic = {
    properties: { write: true },
    addEventListener() {},
    removeEventListener() {},
    async startNotifications() {},
    async writeValueWithResponse() {}
  };
  const server = {
    async getPrimaryService() {
      return { getCharacteristic: async () => characteristic };
    }
  };
  const h = makeService({ server, disconnectError: new Error('déconnexion refusée') });

  await h.service.connectBLE();
  assert.throws(() => h.service.disconnect(), /déconnexion refusée/);
  assert.ok(h.diagnostics.some(event => event.category === 'gatt_disconnect_error'));
});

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
  assert.deepEqual(h.diagnostics[0], {
    category: 'gatt_connect_error', metadata: { errorName: 'Error' }
  });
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
  assert.ok(h.diagnostics.some(event => event.category === 'gatt_disconnect_error'));
  assert.equal(h.listeners.has('gattserverdisconnected'), false);
});


test('un timeout d’écriture ferme la session et impose une reconnexion manuelle', async () => {
  const characteristic = {
    properties: { write: true },
    addEventListener() {},
    removeEventListener() {},
    async startNotifications() {},
    writeValueWithResponse() { return new Promise(() => {}); }
  };
  const server = {
    async getPrimaryService() {
      return { getCharacteristic: async () => characteristic };
    }
  };
  const h = makeService({
    server,
    downloadActive: true,
    writeTimeoutMs: 5,
    setTimeoutFn: (callback, delay) => {
      if (delay === 5) queueMicrotask(callback);
      return 1;
    }
  });

  await h.service.connectBLE();
  assert.equal(await h.service.send(0x24, 1), false);
  assert.equal(h.service.connected(), false);
  assert.ok(h.diagnostics.some(event => event.category === 'gatt_write_timeout'));
  assert.ok(h.statuses.some(status => status.includes('état de commande indéterminé')));
  assert.ok(h.errors.some(error => String(error).includes('Aucun renvoi automatique')));
  assert.equal(h.scheduledDelays.includes(4000), false);
  await h.service.autoConnectAuthorizedDevice();
  assert.equal(h.service.connected(), false);
});

test('une réponse tardive après timeout de corrélation ne déclenche pas de reconnexion automatique', async () => {
  const characteristic = {
    properties: { write: true },
    addEventListener() {},
    removeEventListener() {},
    async startNotifications() {},
    async writeValueWithResponse() {}
  };
  const server = {
    async getPrimaryService() {
      return { getCharacteristic: async () => characteristic };
    }
  };
  const h = makeService({
    server,
    downloadActive: true,
    setTimeoutFn: (callback, delay) => {
      if (delay === 5) setTimeout(callback, 0);
      return 1;
    }
  });

  await h.service.connectBLE();
  const result = await h.service.sendAndWait(0x03, 0, 'state', 5);
  assert.deepEqual(result, { written: true, responded: false, response: null });
  assert.equal(h.service.connected(), false);
  assert.equal(h.scheduledDelays.includes(4000), false);
  await h.service.autoConnectAuthorizedDevice();
  assert.equal(h.service.connected(), false);
  await h.service.connectBLE();
  assert.equal(h.service.connected(), true);
});

test('une déconnexion pendant une écriture annule immédiatement la file sans renvoi', async () => {
  let releaseWrite;
  let writeStarted;
  let writes = 0;
  const started = new Promise(resolve => { writeStarted = resolve; });
  const characteristic = {
    properties: { write: true },
    addEventListener() {},
    removeEventListener() {},
    async startNotifications() {},
    writeValueWithResponse() {
      writes++;
      if (writes === 1) {
        writeStarted();
        return new Promise(resolve => { releaseWrite = resolve; });
      }
      return Promise.resolve();
    }
  };
  const server = {
    async getPrimaryService() {
      return { getCharacteristic: async () => characteristic };
    }
  };
  const h = makeService({ server, downloadActive: true });

  await h.service.connectBLE();
  const first = h.service.send(0x24, 1);
  const second = h.service.send(0x25, 1);
  await started;
  h.device.gatt.connected = false;
  h.listeners.get('gattserverdisconnected')?.();

  assert.equal(await first, false);
  assert.equal(await second, false);
  assert.equal(writes, 1);
  assert.ok(h.diagnostics.some(event => event.category === 'gatt_write_interrupted'));
  assert.ok(h.statuses.some(status => status.includes('Reconnexion manuelle requise')));
  assert.equal(h.scheduledDelays.includes(4000), false);
  releaseWrite();
  await Promise.resolve();
  assert.equal(writes, 1);
});


test('un timeout de réponse ferme immédiatement une écriture GATT toujours bloquée', async () => {
  let writeStarted;
  const started = new Promise(resolve => { writeStarted = resolve; });
  const characteristic = {
    properties: { write: true },
    addEventListener() {},
    removeEventListener() {},
    async startNotifications() {},
    writeValueWithResponse() {
      writeStarted();
      return new Promise(() => {});
    }
  };
  const server = {
    async getPrimaryService() {
      return { getCharacteristic: async () => characteristic };
    }
  };
  const h = makeService({
    server,
    downloadActive: true,
    setTimeoutFn: (callback, delay) => {
      if (delay === 5) setTimeout(callback, 0);
      return 1;
    }
  });

  await h.service.connectBLE();
  const pending = h.service.sendAndWait(0x03, 0, 'state', 5);
  await started;
  const result = await pending;

  assert.deepEqual(result, { written: false, responded: false });
  assert.equal(h.service.connected(), false);
  assert.ok(h.diagnostics.some(event => event.category === 'response_timeout'));
  assert.ok(h.diagnostics.some(event => event.category === 'gatt_write_interrupted'));
  assert.ok(h.statuses.some(status => status.includes('Reconnexion manuelle requise')));
  assert.equal(h.scheduledDelays.includes(4000), false);
});
