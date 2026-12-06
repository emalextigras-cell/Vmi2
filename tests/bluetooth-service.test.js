import test from 'node:test';
import assert from 'node:assert/strict';
import { createBluetoothService } from '../js/modules/bluetooth-service.js';

function makeService({ server, disconnectError = null, writeTimeoutMs = 5000, setTimeoutFn = () => 1, clearTimeoutFn = () => {}, isCommandPending = () => false, sessionStorageRef = { getItem: () => null, setItem: () => {}, removeItem: () => {} } } = {}) {
  const listeners = new Map();
  const statuses = [];
  const errors = [];
  const logs = [];
  const diagnostics = [];
  const manualConnectSettled = [];
  let cleanupCalls = 0;
  let disconnectCalls = 0;
  let connectCalls = 0;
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
        connectCalls++;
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
    onManualConnectSettled: isConnected => manualConnectSettled.push(isConnected),
    getLastStateAt: () => 0,
    isDownloadActive: () => false,
    isCommandPending,
    onAutoHistory: () => {},
    onDiagnostic: (category, metadata) => diagnostics.push({ category, metadata }),
    writeTimeoutMs,
    setTimeoutFn,
    clearTimeoutFn,
    sessionStorageRef,
    setIntervalFn: () => 2,
    clearIntervalFn: () => {}
  });
  return {
    service, device, listeners, statuses, errors, logs, diagnostics, manualConnectSettled,
    get cleanupCalls() { return cleanupCalls; },
    get disconnectCalls() { return disconnectCalls; },
    get connectCalls() { return connectCalls; },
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
    category: 'gatt_connect_error', metadata: { errorName: 'Error', stage: 'service.command' }
  });
  assert.equal(h.errors.find(error => error instanceof Error), failure);
  assert.ok(h.statuses.some(status => status.includes('découverte du service de commande')));
});

test('identifie une erreur NotSupportedError lors de l’activation des notifications de télémesure', async () => {
  const failure = new Error('notifications non prises en charge');
  failure.name = 'NotSupportedError';
  const characteristic = {
    properties: { write: true },
    addEventListener() {},
    removeEventListener() {},
    async startNotifications() { throw failure; }
  };
  const server = {
    async getPrimaryService() {
      return { getCharacteristic: async () => characteristic };
    }
  };
  const h = makeService({ server });

  await h.service.connectBLE();

  assert.deepEqual(h.diagnostics[0], {
    category: 'gatt_connect_error',
    metadata: { errorName: 'NotSupportedError', stage: 'notifications.telemetry' }
  });
  assert.ok(h.statuses.some(status => status.includes('activation des notifications de télémesure')));
  assert.equal(h.device.gatt.connected, false);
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


test('un timeout GATT ferme la session et impose une reconnexion manuelle sans réessai', async () => {
  let releaseWrite;
  let signalWriteStarted;
  const writeStarted = new Promise(resolve => { signalWriteStarted = resolve; });
  const timers = [];
  const storedSessionValues = new Map();
  const sessionStorageRef = {
    getItem: key => storedSessionValues.get(key) ?? null,
    setItem: (key, value) => storedSessionValues.set(key, value),
    removeItem: key => storedSessionValues.delete(key)
  };
  const characteristic = {
    properties: { write: true },
    addEventListener() {},
    removeEventListener() {},
    async startNotifications() {},
    writeValueWithResponse() {
      signalWriteStarted();
      return new Promise(resolve => { releaseWrite = resolve; });
    }
  };
  const server = {
    async getPrimaryService() {
      return { getCharacteristic: async () => characteristic };
    }
  };
  const h = makeService({
    server,
    writeTimeoutMs: 1200,
    sessionStorageRef,
    isCommandPending: () => true,
    setTimeoutFn: (callback, delay) => { timers.push({ callback, delay }); return timers.length; },
    clearTimeoutFn: () => {}
  });

  await h.service.connectBLE();
  const pending = h.service.writeFrame(new Uint8Array([0xA5]));
  await writeStarted;
  const timeout = timers.find(timer => timer.delay === 1200);
  assert.ok(timeout, 'le délai maximal doit être armé au niveau de l’écriture GATT');
  timeout.callback();

  assert.equal(await pending, false);
  assert.equal(h.device.gatt.connected, false);
  assert.equal(h.listeners.has('gattserverdisconnected'), false);
  assert.ok(h.diagnostics.some(event => event.category === 'gatt_write_timeout'));
  assert.equal(h.diagnostics.some(event => event.category === 'gatt_write_error'), false);
  assert.ok(h.statuses.some(status => status.includes('Résultat indéterminé') && status.includes('Ne fais pas de nouvel envoi')));
  assert.ok(h.manualConnectSettled.includes(false), 'le bouton de reconnexion manuelle doit être réactivé');

  assert.equal(storedSessionValues.get('vmi_gatt_write_timeout_requires_manual_connect'), '1');
  const restarted = makeService({ server, sessionStorageRef });
  await restarted.service.autoConnectAuthorizedDevice();
  assert.equal(restarted.connectCalls, 0, 'un rechargement ne doit pas contourner la reconnexion manuelle');
  assert.ok(restarted.statuses.some(status => status.includes('appuie sur « Se connecter »')));

  releaseWrite();
  await Promise.resolve();
  await h.service.connectBLE();
  assert.equal(h.connectCalls, 2, 'une action manuelle explicite peut rétablir la liaison');
  assert.equal(h.device.gatt.connected, true);
  assert.equal(storedSessionValues.has('vmi_gatt_write_timeout_requires_manual_connect'), false);
});


test('un timeout de réponse interrompt une écriture GATT bloquée et impose une reconnexion manuelle', async () => {
  let signalWriteStarted;
  const writeStarted = new Promise(resolve => { signalWriteStarted = resolve; });
  const storedSessionValues = new Map();
  const sessionStorageRef = {
    getItem: key => storedSessionValues.get(key) ?? null,
    setItem: (key, value) => storedSessionValues.set(key, value),
    removeItem: key => storedSessionValues.delete(key)
  };
  const characteristic = {
    properties: { write: true },
    addEventListener() {},
    removeEventListener() {},
    async startNotifications() {},
    writeValueWithResponse() {
      signalWriteStarted();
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
    sessionStorageRef,
    isCommandPending: () => true,
    setTimeoutFn: (callback, delay) => {
      if (delay === 5) setTimeout(callback, 0);
      return 1;
    }
  });

  await h.service.connectBLE();
  const pending = h.service.sendAndWait(0x03, 0, 'state', 5);
  await writeStarted;
  assert.deepEqual(await pending, { written: false, responded: false });
  assert.equal(h.device.gatt.connected, false);
  assert.ok(h.diagnostics.some(event => event.category === 'response_timeout'));
  assert.ok(h.manualConnectSettled.includes(false));
  assert.equal(storedSessionValues.get('vmi_gatt_write_timeout_requires_manual_connect'), '1');

  await h.service.autoConnectAuthorizedDevice();
  assert.equal(h.connectCalls, 1, 'aucune reconnexion automatique après invalidation');
  await h.service.connectBLE();
  assert.equal(h.connectCalls, 2, 'la reconnexion explicite reste possible');
  assert.equal(storedSessionValues.has('vmi_gatt_write_timeout_requires_manual_connect'), false);
});

test('un timeout de réponse après écriture réussie ne déclenche pas de reconnexion automatique', async () => {
  const storedSessionValues = new Map();
  const sessionStorageRef = {
    getItem: key => storedSessionValues.get(key) ?? null,
    setItem: (key, value) => storedSessionValues.set(key, value),
    removeItem: key => storedSessionValues.delete(key)
  };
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
    sessionStorageRef,
    isCommandPending: () => true,
    setTimeoutFn: (callback, delay) => {
      if (delay === 5) setTimeout(callback, 0);
      return 1;
    }
  });

  await h.service.connectBLE();
  const result = await h.service.sendAndWait(0x03, 0, 'state', 5);
  assert.deepEqual(result, { written: true, responded: false, response: null });
  assert.ok(h.statuses.some(status => status.includes('résultat indéterminé') && status.includes('Ne fais pas de nouvel envoi')));
  assert.equal(h.device.gatt.connected, false);
  assert.ok(h.manualConnectSettled.includes(false));
  assert.equal(storedSessionValues.get('vmi_gatt_write_timeout_requires_manual_connect'), '1');
  await h.service.autoConnectAuthorizedDevice();
  assert.equal(h.connectCalls, 1);
});


test('une déconnexion physique pendant une écriture annule la file et interdit la reconnexion automatique', async () => {
  let signalWriteStarted;
  let releaseWrite;
  let writes = 0;
  const writeStarted = new Promise(resolve => { signalWriteStarted = resolve; });
  const storedSessionValues = new Map();
  const sessionStorageRef = {
    getItem: key => storedSessionValues.get(key) ?? null,
    setItem: (key, value) => storedSessionValues.set(key, value),
    removeItem: key => storedSessionValues.delete(key)
  };
  const characteristic = {
    properties: { write: true },
    addEventListener() {},
    removeEventListener() {},
    async startNotifications() {},
    writeValueWithResponse() {
      writes++;
      signalWriteStarted();
      return new Promise(resolve => { releaseWrite = resolve; });
    }
  };
  const server = {
    async getPrimaryService() {
      return { getCharacteristic: async () => characteristic };
    }
  };
  const h = makeService({
    server,
    sessionStorageRef,
    isCommandPending: () => true
  });

  await h.service.connectBLE();
  const pending = h.service.send(0x24, 1);
  await writeStarted;
  h.device.gatt.connected = false;
  h.listeners.get('gattserverdisconnected')?.();

  assert.equal(await pending, false);
  assert.equal(writes, 1);
  assert.ok(h.diagnostics.some(event => event.category === 'gatt_write_interrupted'));
  assert.ok(h.manualConnectSettled.includes(false));
  assert.equal(storedSessionValues.get('vmi_gatt_write_timeout_requires_manual_connect'), '1');
  await h.service.autoConnectAuthorizedDevice();
  assert.equal(h.connectCalls, 1);

  releaseWrite();
  await Promise.resolve();
  assert.equal(writes, 1);
});


test('enregistre une erreur GATT d’écriture avec le registre sans conserver la valeur envoyée', async () => {
  const failure = new Error('GATT operation failed for unknown reason.');
  failure.name = 'NotSupportedError';
  const characteristic = {
    properties: { write: true },
    addEventListener() {},
    removeEventListener() {},
    async startNotifications() {},
    async writeValueWithResponse() { throw failure; }
  };
  const server = {
    async getPrimaryService() {
      return { getCharacteristic: async () => characteristic };
    }
  };
  const h = makeService({ server, isCommandPending: () => true });

  await h.service.connectBLE();
  const result = await h.service.writeFrame(new Uint8Array([0xA5, 0xB6, 0x10, 0x06, 0x05, 0x03, 0, 0, 0, 77, 0]));
  assert.equal(result, false);
  const event = h.diagnostics.find(item => item.category === 'gatt_write_error');
  assert.deepEqual(event, {
    category: 'gatt_write_error',
    metadata: {
      errorName: 'NotSupportedError',
      stage: 'gatt.write',
      operation: 'register-read',
      register: 3
    }
  });
  assert.equal(JSON.stringify(h.diagnostics).includes('77'), false);
});
