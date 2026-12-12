import test from 'node:test';
import assert from 'node:assert/strict';
import { createBluetoothService } from '../js/modules/bluetooth-service.js';

function createFakeLockManager() {
  let held = false;
  return {
    async request(_name, options, callback) {
      if (held && options?.ifAvailable) return callback(null);
      if (held) throw new Error('Verrou déjà détenu.');
      held = true;
      try {
        return await callback({ name: 'vmi2-purevent-ble-session' });
      } finally {
        held = false;
      }
    },
    isHeld: () => held
  };
}

function makeService({ server, disconnectError = null, connectError = null, disconnectEvent = true, disconnectStaysConnected = false, writeTimeoutMs = 5000, connectionTimeoutMs = 30000, disconnectTimeoutMs = 5000, setupStallTimeoutMs = 45000, setTimeoutFn = null, clearTimeoutFn = () => {}, setIntervalFn = null, now = Date.now, getLastStateAt = () => 0, isCommandPending = () => false, lockManager = createFakeLockManager(), sessionStorageRef = { getItem: () => null, setItem: () => {}, removeItem: () => {} } } = {}) {
  const listeners = new Map();
  const scheduledTimeouts = [];
  const intervals = [];
  const scheduleTimeout = setTimeoutFn ?? ((callback, delay) => {
    const timer = { callback, delay };
    scheduledTimeouts.push(timer);
    return timer;
  });
  const scheduleInterval = setIntervalFn ?? ((callback, delay) => {
    const timer = { callback, delay };
    intervals.push(timer);
    return timer;
  });
  const statuses = [];
  const errors = [];
  const logs = [];
  const diagnostics = [];
  const manualConnectSettled = [];
  const setupStalled = [];
  let setupSettledCalls = 0;
  let sessionEndCalls = 0;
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
      connect() {
        connectCalls++;
        if (connectError && connectCalls === 1) throw connectError;
        this.connected = true;
        return Promise.resolve(server);
      },
      disconnect() {
        disconnectCalls++;
        disconnectedWhileListenerAttached ||= listeners.has('gattserverdisconnected');
        if (disconnectError) throw disconnectError;
        if (!disconnectStaysConnected) this.connected = false;
        if (disconnectEvent) listeners.get('gattserverdisconnected')?.();
      }
    }
  };
  const service = createBluetoothService({
    navigatorRef: { bluetooth: { requestDevice: async () => device }, locks: lockManager },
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
    onSessionEnd: () => { sessionEndCalls++; },
    onSetupStalled: details => setupStalled.push(details),
    onSetupSettled: () => { setupSettledCalls++; },
    getLastStateAt,
    isDownloadActive: () => false,
    isCommandPending,
    onAutoHistory: () => {},
    onDiagnostic: (category, metadata) => diagnostics.push({ category, metadata }),
    now,
    writeTimeoutMs,
    connectionTimeoutMs,
    disconnectTimeoutMs,
    setupStallTimeoutMs,
    setTimeoutFn: scheduleTimeout,
    clearTimeoutFn,
    sessionStorageRef,
    setIntervalFn: scheduleInterval,
    clearIntervalFn: () => {}
  });
  return {
    service, device, listeners, statuses, errors, logs, diagnostics, manualConnectSettled,
    scheduledTimeouts, intervals,
    get cleanupCalls() { return cleanupCalls; },
    get disconnectCalls() { return disconnectCalls; },
    get connectCalls() { return connectCalls; },
    get setupStalled() { return setupStalled; },
    get setupSettledCalls() { return setupSettledCalls; },
    get sessionEndCalls() { return sessionEndCalls; },
    get disconnectedWhileListenerAttached() { return disconnectedWhileListenerAttached; }
  };
}

test('diagnostique le début et la confirmation de l’activation des notifications', async () => {
  let now = 1000;
  const command = {
    properties: { write: true, notify: true, indicate: false },
    addEventListener() {},
    removeEventListener() {},
    async startNotifications() {},
    async writeValueWithResponse() {}
  };
  const telemetry = {
    properties: { notify: true, indicate: false },
    addEventListener() {},
    removeEventListener() {},
    async startNotifications() {}
  };
  let serviceCalls = 0;
  const server = {
    async getPrimaryService() {
      serviceCalls++;
      return { getCharacteristic: async () => serviceCalls === 1 ? command : telemetry };
    }
  };
  const h = makeService({ server, now: () => now += 25 });

  await h.service.connectBLE();

  const starts = h.diagnostics.filter(event => event.category === 'gatt_notifications_start');
  const ready = h.diagnostics.filter(event => event.category === 'gatt_notifications_ready');
  assert.equal(starts.length, 2);
  assert.deepEqual(starts[0].metadata, {
    stage: 'notifications.telemetry',
    channel: 'telemetry',
    notify: true,
    indicate: false,
    gattConnected: true,
    listenerAttached: true
  });
  assert.equal(ready.length, 2);
  assert.equal(ready[0].metadata.channel, 'telemetry');
  assert.equal(ready[0].metadata.elapsedMs, 25);
  assert.equal(ready[0].metadata.gattConnected, true);
  assert.equal(ready[1].metadata.channel, 'command');
  assert.equal(h.service.connected(), true);
});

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
  const h = makeService({ server, isCommandPending: () => true });

  await h.service.connectBLE();
  assert.equal(h.device.gatt.connected, true);
  h.device.gatt.connected = false;
  h.listeners.get('gattserverdisconnected')?.();

  assert.ok(h.diagnostics.some(event => event.category === 'gatt_disconnect_unexpected'));
  assert.equal(h.listeners.has('gattserverdisconnected'), false);
  assert.match(h.statuses.at(-1), /Connexion perdue.*Appuie sur/);
  assert.equal(h.connectCalls, 1, 'aucune reconnexion automatique ne doit démarrer');
  assert.equal(h.scheduledTimeouts.some(timer => timer.delay === 4000 || timer.delay === 7000), false);
  assert.equal(h.sessionEndCalls, 1, 'une déconnexion inattendue termine la session');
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
  assert.equal(await h.service.disconnect(), false);
  assert.ok(h.diagnostics.some(event => event.category === 'gatt_disconnect_error'));
  assert.equal(h.listeners.has('gattserverdisconnected'), true, 'l’écouteur reste en place tant que la fermeture n’est pas confirmée');
});

test('aucune liaison autorisée n’est reprise automatiquement au démarrage', async () => {
  const h = makeService({
    server: { getPrimaryService: async () => ({ getCharacteristic: async () => ({}) }) }
  });

  await h.service.autoConnectAuthorizedDevice();

  assert.equal(h.connectCalls, 0);
  assert.match(h.statuses.at(-1), /Connexion automatique désactivée.*Se connecter/);
});

test('une déconnexion manuelle conserve l’écouteur jusqu’à confirmation GATT', async () => {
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
  const h = makeService({ server, isCommandPending: () => true });

  await h.service.connectBLE();
  assert.equal(h.service.connected(), true);
  await h.service.disconnect();

  assert.equal(h.device.gatt.connected, false);
  assert.equal(h.service.connected(), false);
  assert.equal(h.listeners.has('gattserverdisconnected'), false);
  assert.equal(h.disconnectedWhileListenerAttached, true);
  assert.equal(h.statuses.at(-1), 'Déconnecté.');
  assert.equal(h.scheduledTimeouts.some(timer => timer.delay === 4000 || timer.delay === 7000), false);

  await h.service.connectBLE();
  assert.equal(h.service.connected(), true, 'une nouvelle tentative manuelle doit fonctionner');
  assert.equal(h.connectCalls, 2);
  assert.equal(h.sessionEndCalls, 1, 'la fermeture GATT confirmée termine la session une seule fois');
});

test('bloque une nouvelle connexion tant que startNotifications de l’ancienne session reste en attente', async () => {
  let rejectNotifications;
  let signalNotificationsStarted;
  const notificationsStarted = new Promise(resolve => { signalNotificationsStarted = resolve; });
  let notificationsCalls = 0;
  const characteristic = {
    properties: { write: true, notify: true },
    addEventListener() {},
    removeEventListener() {},
    startNotifications() {
      notificationsCalls++;
      if (notificationsCalls > 1) return Promise.resolve();
      signalNotificationsStarted();
      return new Promise((resolve, reject) => { rejectNotifications = reject; });
    },
    async writeValueWithResponse() {}
  };
  const server = {
    async getPrimaryService() {
      return { getCharacteristic: async () => characteristic };
    }
  };
  const h = makeService({ server, isCommandPending: () => true });
  const firstConnection = h.service.connectBLE();
  await notificationsStarted;

  await h.service.disconnect();
  await h.service.connectBLE();
  assert.equal(h.connectCalls, 1, 'la fermeture GATT seule ne suffit pas tant que startNotifications est pendante');
  assert.ok(h.statuses.some(status => status.includes('opération GATT précédente est toujours en attente')));

  rejectNotifications(new Error('opération GATT annulée après déconnexion'));
  await firstConnection;
  await h.service.connectBLE();
  assert.equal(h.connectCalls, 2, 'une nouvelle tentative est permise après résolution de l’ancienne promesse');
  assert.equal(h.service.connected(), true);
  assert.equal(h.device.gatt.connected, true);
  assert.equal(h.disconnectCalls, 1);
});

test('libère le verrou après la résolution tardive de startNotifications', async () => {
  let resolveNotifications;
  let signalNotificationsStarted;
  const notificationsStarted = new Promise(resolve => { signalNotificationsStarted = resolve; });
  let notificationsCalls = 0;
  const characteristic = {
    properties: { write: true, notify: true },
    addEventListener() {},
    removeEventListener() {},
    startNotifications() {
      notificationsCalls++;
      if (notificationsCalls > 1) return Promise.resolve();
      signalNotificationsStarted();
      return new Promise(resolve => { resolveNotifications = resolve; });
    },
    async writeValueWithResponse() {}
  };
  const server = {
    async getPrimaryService() {
      return { getCharacteristic: async () => characteristic };
    }
  };
  const h = makeService({ server, isCommandPending: () => true });
  const firstConnection = h.service.connectBLE();
  await notificationsStarted;

  await h.service.disconnect();
  await h.service.connectBLE();
  assert.equal(h.connectCalls, 1, 'la promesse encore pendante interdit une seconde connexion');
  assert.equal(h.setupSettledCalls, 0);

  resolveNotifications();
  await firstConnection;
  assert.equal(h.setupSettledCalls, 1, 'la résolution réelle libère le verrou');

  await h.service.connectBLE();
  assert.equal(h.connectCalls, 2);
  assert.equal(h.service.connected(), true);
});

test('libère le verrou après une exception synchrone de gatt.connect', async () => {
  const failure = new Error('échec synchrone du navigateur');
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
  const h = makeService({ server, connectError: failure });

  await h.service.connectBLE();
  assert.equal(h.connectCalls, 1);
  assert.equal(h.setupSettledCalls, 1, 'le rejet créé par l’exception synchrone libère le verrou');
  assert.equal(h.device.gatt.connected, false);

  await h.service.connectBLE();
  assert.equal(h.connectCalls, 2);
  assert.equal(h.service.connected(), true);
});

test('signale un setup GATT bloqué après 45 s sans libérer le verrou', async () => {
  let now = 1000;
  let rejectNotifications;
  let signalNotificationsStarted;
  let notificationsCalls = 0;
  const notificationsStarted = new Promise(resolve => { signalNotificationsStarted = resolve; });
  const characteristic = {
    properties: { write: true, notify: true },
    addEventListener() {},
    removeEventListener() {},
    startNotifications() {
      notificationsCalls++;
      if (notificationsCalls > 1) return Promise.resolve();
      signalNotificationsStarted();
      return new Promise((resolve, reject) => { rejectNotifications = reject; });
    },
    async writeValueWithResponse() {}
  };
  const server = {
    async getPrimaryService() {
      return { getCharacteristic: async () => characteristic };
    }
  };
  const h = makeService({ server, now: () => now, isCommandPending: () => true });
  const firstConnection = h.service.connectBLE();
  await notificationsStarted;

  const connectionTimeout = h.scheduledTimeouts.find(timer => timer.delay === 30000);
  const stallTimeout = h.scheduledTimeouts.find(timer => timer.delay === 45000);
  assert.ok(connectionTimeout);
  assert.ok(stallTimeout);
  now = 31000;
  connectionTimeout.callback();
  await firstConnection;

  now = 46000;
  stallTimeout.callback();
  assert.equal(h.setupStalled.length, 1);
  assert.equal(h.setupStalled[0].timeoutMs, 45000);
  assert.equal(h.setupStalled[0].elapsedMs, 45000);
  assert.equal(h.setupStalled[0].stage, 'notifications.telemetry');

  await h.service.connectBLE();
  assert.equal(h.connectCalls, 1, 'l’alerte ne libère jamais le verrou');

  rejectNotifications(new Error('activation finalement rejetée'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.setupSettledCalls, 1);
  await h.service.connectBLE();
  assert.equal(h.connectCalls, 2, 'seule la fin réelle de la promesse autorise la reprise');
});

test('appelle onSessionEnd lorsque la fermeture ne dispose plus de GATT', async () => {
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
  h.device.gatt = null;
  await h.service.disconnect();

  assert.equal(h.sessionEndCalls, 1);
});

test('interdit une nouvelle connexion tant que l’événement GATT de fermeture est retardé', async () => {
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
  const h = makeService({ server, disconnectEvent: false, isCommandPending: () => true });

  await h.service.connectBLE();
  const closing = h.service.disconnect();

  assert.equal(h.device.gatt.connected, false);
  assert.equal(h.listeners.has('gattserverdisconnected'), true);
  await h.service.connectBLE();
  assert.equal(h.connectCalls, 1, 'aucune nouvelle connexion avant la confirmation GATT');

  h.listeners.get('gattserverdisconnected')?.();
  assert.equal(await closing, true);
  assert.equal(h.listeners.has('gattserverdisconnected'), false);

  await h.service.connectBLE();
  assert.equal(h.connectCalls, 2, 'une nouvelle tentative est possible après confirmation');
});

test('verrouille la connexion si la fermeture GATT expire sans confirmation', async () => {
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
  const h = makeService({ server, disconnectEvent: false, disconnectStaysConnected: true, isCommandPending: () => true });

  await h.service.connectBLE();
  const closing = h.service.disconnect();
  const timeout = h.scheduledTimeouts.find(timer => timer.delay === 5000);
  assert.ok(timeout, 'un délai maximal de confirmation de fermeture doit être armé');

  timeout.callback();
  assert.equal(await closing, false);
  assert.equal(h.listeners.has('gattserverdisconnected'), true);
  assert.ok(h.statuses.some(status => status.includes('Déconnexion GATT non confirmée')));
  await h.service.connectBLE();
  assert.equal(h.connectCalls, 1, 'la fermeture incertaine interdit une nouvelle connexion');

  h.device.gatt.connected = false;
  h.listeners.get('gattserverdisconnected')?.();
  await h.service.connectBLE();
  assert.equal(h.connectCalls, 2, 'la reprise redevient possible après confirmation tardive');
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
  assert.equal(h.disconnectedWhileListenerAttached, true);
  assert.equal(h.cleanupCalls, 1);
  assert.deepEqual(h.diagnostics[0], {
    category: 'gatt_connect_error', metadata: { errorName: 'Error', stage: 'service.command' }
  });
  assert.equal(h.errors.find(error => error instanceof Error), failure);
  assert.ok(h.statuses.includes('Connexion impossible.'));
});

test('signale une erreur NotSupportedError pendant l’activation des notifications', async () => {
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

  assert.ok(h.diagnostics.some(event => event.category === 'gatt_notifications_start' &&
    event.metadata.stage === 'notifications.telemetry'));
  assert.ok(h.diagnostics.some(event => event.category === 'gatt_notifications_error' &&
    event.metadata.channel === 'telemetry' &&
    event.metadata.errorName === 'NotSupportedError'));
  assert.deepEqual(h.diagnostics.find(event => event.category === 'gatt_connect_error'), {
    category: 'gatt_connect_error',
    metadata: { errorName: 'NotSupportedError', stage: 'notifications.telemetry' }
  });
  assert.ok(h.statuses.includes('Connexion impossible.'));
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
  assert.equal(h.listeners.has('gattserverdisconnected'), true, 'l’écouteur reste attaché tant que la fermeture n’est pas confirmée');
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

test('un timeout avec opération GATT toujours pendante impose un rechargement avant reprise', async () => {
  const characteristic = {
    properties: { write: true },
    addEventListener() {},
    removeEventListener() {},
    async startNotifications() {},
    async writeValueWithResponse() {}
  };
  let shouldHang = true;
  const server = {
    async getPrimaryService() {
      if (shouldHang) return new Promise(() => {});
      return { getCharacteristic: async () => characteristic };
    }
  };
  const timers = [];
  const h = makeService({
    server,
    connectionTimeoutMs: 30000,
    setTimeoutFn: (callback, delay) => { timers.push({ callback, delay }); return timers.length; },
    clearTimeoutFn: () => {}
  });

  const firstAttempt = h.service.connectBLE();
  await new Promise(resolve => setImmediate(resolve));
  const watchdog = timers.find(timer => timer.delay === 30000);
  assert.ok(watchdog, 'le watchdog de connexion doit être armé après le choix de l’appareil');
  watchdog.callback();
  await firstAttempt;

  assert.equal(h.device.gatt.connected, false);
  assert.equal(h.disconnectCalls, 1);
  assert.equal(h.listeners.has('gattserverdisconnected'), false);
  assert.ok(h.diagnostics.some(event =>
    event.category === 'gatt_connect_error' &&
    event.metadata.errorName === 'TimeoutError' &&
    event.metadata.stage === 'service.command' &&
    event.metadata.timeoutMs === 30000
  ));
  assert.ok(h.manualConnectSettled.includes(false), 'le bouton doit être réactivé après expiration');

  shouldHang = false;
  await h.service.connectBLE();
  assert.equal(h.connectCalls, 1, 'aucune seconde opération ne doit démarrer tant que la première promesse est pendante');
  assert.ok(h.statuses.some(status => status.includes('Recharger l’application')));

  const reloaded = makeService({ server });
  await reloaded.service.connectBLE();
  assert.equal(reloaded.connectCalls, 1, 'un nouveau contexte après rechargement peut reprendre la connexion');
  assert.equal(reloaded.device.gatt.connected, true);
});

test('une connexion GATT qui se résout après expiration est immédiatement refermée', async () => {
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
  const timers = [];
  const h = makeService({
    server,
    connectionTimeoutMs: 15000,
    setTimeoutFn: (callback, delay) => { timers.push({ callback, delay }); return timers.length; },
    clearTimeoutFn: () => {}
  });
  let resolveConnect;
  h.device.gatt.connect = function () {
    h.device.gatt.connected = false;
    h.device.gatt.connectCalls = (h.device.gatt.connectCalls || 0) + 1;
    return new Promise(resolve => {
      resolveConnect = () => {
        h.device.gatt.connected = true;
        resolve(server);
      };
    });
  };

  const attempt = h.service.connectBLE();
  await new Promise(resolve => setImmediate(resolve));
  const watchdog = timers.find(timer => timer.delay === 15000);
  assert.ok(watchdog, 'le watchdog doit être armé pendant gatt.connect()');
  watchdog.callback();
  await attempt;
  assert.equal(h.device.gatt.connected, false);

  resolveConnect();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(h.device.gatt.connected, false, 'la résolution tardive ne doit pas laisser la VMI connectée');
  assert.equal(h.disconnectCalls, 1);
  assert.ok(h.manualConnectSettled.includes(false));
});


test('le watchdog de télémétrie ferme la liaison et exige une reprise manuelle', async () => {
  let now = 1000;
  let commandPending = true;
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
    now: () => now,
    isCommandPending: () => commandPending
  });

  await h.service.connectBLE();
  commandPending = false;
  now = 36000;
  h.intervals.find(timer => timer.delay === 5000).callback();

  assert.equal(h.device.gatt.connected, false);
  assert.equal(h.service.connected(), false);
  assert.equal(h.listeners.has('gattserverdisconnected'), false);
  assert.match(h.statuses.at(-1), /VMI silencieuse.*Appuie sur/);
  assert.equal(h.scheduledTimeouts.some(timer => timer.delay === 4000 || timer.delay === 7000), false);
  assert.equal(h.connectCalls, 1);
});

test('signale une activation de notifications qui se résout après le timeout', async () => {
  let resolveNotifications;
  const command = {
    properties: { write: true, notify: true, indicate: false },
    addEventListener() {},
    removeEventListener() {},
    async startNotifications() {},
    async writeValueWithResponse() {}
  };
  const telemetry = {
    properties: { notify: true, indicate: false },
    addEventListener() {},
    removeEventListener() {},
    startNotifications() {
      return new Promise(resolve => { resolveNotifications = resolve; });
    }
  };
  let serviceCalls = 0;
  const server = {
    async getPrimaryService() {
      serviceCalls++;
      return { getCharacteristic: async () => serviceCalls === 1 ? command : telemetry };
    }
  };
  const timers = [];
  const h = makeService({
    server,
    connectionTimeoutMs: 30000,
    setTimeoutFn: (callback, delay) => { timers.push({ callback, delay }); return timers.length; },
    clearTimeoutFn: () => {}
  });

  const attempt = h.service.connectBLE();
  for (let i = 0; i < 12; i++) await Promise.resolve();
  const watchdog = timers.find(timer => timer.delay === 30000);
  assert.ok(watchdog);
  watchdog.callback();
  await attempt;
  assert.equal(h.device.gatt.connected, false);

  resolveNotifications();
  for (let i = 0; i < 6; i++) await Promise.resolve();

  assert.ok(h.diagnostics.some(event => event.category === 'gatt_notifications_late' &&
    event.metadata.channel === 'telemetry' &&
    event.metadata.gattConnected === false));
  assert.equal(h.diagnostics.some(event => event.category === 'gatt_notifications_ready' &&
    event.metadata.channel === 'telemetry'), false);
  assert.equal(h.service.connected(), false);
});

for (const blockedStage of [
  'service.command',
  'characteristic.command',
  'service.telemetry',
  'characteristic.telemetry',
  'notifications.telemetry',
  'notifications.command'
]) {
  test(`le watchdog ferme proprement une préparation GATT bloquée à l’étape ${blockedStage}`, async () => {
    const makeCharacteristic = () => ({
      properties: { write: true, notify: true, indicate: false },
      addEventListener() {},
      removeEventListener() {},
      async startNotifications() {},
      async writeValueWithResponse() {}
    });
    const command = makeCharacteristic();
    const telemetry = makeCharacteristic();
    let serviceCalls = 0;
    let characteristicCalls = 0;
    const server = {
      getPrimaryService: async () => {
        serviceCalls++;
        if ((blockedStage === 'service.command' && serviceCalls === 1) ||
            (blockedStage === 'service.telemetry' && serviceCalls === 2)) {
          return new Promise(() => {});
        }
        return {
          getCharacteristic: async () => {
            characteristicCalls++;
            if ((blockedStage === 'characteristic.command' && characteristicCalls === 1) ||
                (blockedStage === 'characteristic.telemetry' && characteristicCalls === 2)) {
              return new Promise(() => {});
            }
            return characteristicCalls === 1 ? command : telemetry;
          }
        };
      }
    };
    if (blockedStage === 'notifications.telemetry') {
      telemetry.startNotifications = () => new Promise(() => {});
    }
    if (blockedStage === 'notifications.command') {
      command.startNotifications = () => new Promise(() => {});
    }

    const timers = [];
    const h = makeService({
      server,
      connectionTimeoutMs: 30000,
      setTimeoutFn: (callback, delay) => {
        const timer = { callback, delay, cleared: false };
        timers.push(timer);
        return timer;
      },
      clearTimeoutFn: timer => { if (timer) timer.cleared = true; }
    });

    const attempt = h.service.connectBLE();
    for (let i = 0; i < 12; i++) await Promise.resolve();
    const watchdog = timers.find(timer => timer.delay === 30000 && !timer.cleared);
    assert.ok(watchdog, 'le watchdog doit être actif pendant chaque étape de préparation GATT');
    watchdog.callback();
    await attempt;

    const diagnostic = h.diagnostics.find(event => event.category === 'gatt_connect_error');
    assert.deepEqual(diagnostic, {
      category: 'gatt_connect_error',
      metadata: {
        errorName: 'TimeoutError',
        stage: blockedStage,
        timeoutMs: 30000
      }
    });
    if (blockedStage === 'notifications.telemetry') {
      const start = h.diagnostics.find(event => event.category === 'gatt_notifications_start');
      assert.deepEqual(start.metadata, {
        stage: 'notifications.telemetry',
        channel: 'telemetry',
        notify: true,
        indicate: false,
        gattConnected: true,
        listenerAttached: true
      });
    }
    assert.equal(h.device.gatt.connected, false, 'la liaison doit être fermée après le timeout');
    assert.equal(h.listeners.has('gattserverdisconnected'), false, 'l’écouteur de déconnexion doit être retiré');
    assert.ok(h.manualConnectSettled.includes(false), 'une nouvelle tentative manuelle doit être possible');
    assert.equal(watchdog.cleared, true, 'le watchdog doit être nettoyé après expiration');
  });
}


// Régression Android/Web Bluetooth : l'état GATT peut passer à false sans livrer l'événement attendu.
test('le watchdog confirme la fermeture mais conserve le verrou tant que startNotifications reste pendante', async () => {
  let rejectFirstNotifications;
  let notificationsCalls = 0;
  let signalFirstNotifications;
  const firstNotificationsStarted = new Promise(resolve => { signalFirstNotifications = resolve; });
  const characteristic = {
    properties: { write: true, notify: true },
    addEventListener() {},
    removeEventListener() {},
    startNotifications() {
      notificationsCalls++;
      if (notificationsCalls === 1) {
        signalFirstNotifications();
        return new Promise((resolve, reject) => { rejectFirstNotifications = reject; });
      }
      return Promise.resolve();
    },
    async writeValueWithResponse() {}
  };
  const server = {
    async getPrimaryService() {
      return { getCharacteristic: async () => characteristic };
    }
  };
  const h = makeService({ server, disconnectEvent: false, isCommandPending: () => true });
  const firstConnection = h.service.connectBLE();
  await firstNotificationsStarted;

  const closing = h.service.disconnect();
  const watchdog = h.scheduledTimeouts.find(timer => timer.delay === 5000);
  assert.ok(watchdog, 'le watchdog de fermeture doit être armé');
  watchdog.callback();
  assert.equal(await closing, true, 'l’état GATT déconnecté confirme la fermeture');

  await h.service.connectBLE();
  assert.equal(h.connectCalls, 1, 'le setup pendant bloque une nouvelle connexion même après fermeture confirmée');
  assert.ok(h.statuses.some(status => status.includes('opération GATT précédente est toujours en attente')));
  assert.ok(h.manualConnectSettled.includes(false), 'le bouton doit être libéré après fermeture confirmée');

  rejectFirstNotifications(new Error('ancienne activation annulée'));
  await firstConnection;
  await h.service.connectBLE();
  assert.equal(h.connectCalls, 2, 'la résolution de l’ancienne promesse autorise la reprise');
  assert.equal(h.service.connected(), true);
});

test('une déconnexion inattendue conserve le verrou jusqu’à la fin de l’ancienne opération', async () => {
  let rejectFirstNotifications;
  let notificationsCalls = 0;
  let signalFirstNotifications;
  const firstNotificationsStarted = new Promise(resolve => { signalFirstNotifications = resolve; });
  const characteristic = {
    properties: { write: true, notify: true },
    addEventListener() {},
    removeEventListener() {},
    startNotifications() {
      notificationsCalls++;
      if (notificationsCalls === 1) {
        signalFirstNotifications();
        return new Promise((resolve, reject) => { rejectFirstNotifications = reject; });
      }
      return Promise.resolve();
    },
    async writeValueWithResponse() {}
  };
  const server = {
    async getPrimaryService() {
      return { getCharacteristic: async () => characteristic };
    }
  };
  const h = makeService({ server, isCommandPending: () => true });
  const firstConnection = h.service.connectBLE();
  await firstNotificationsStarted;

  h.device.gatt.connected = false;
  h.listeners.get('gattserverdisconnected')?.();
  await h.service.connectBLE();

  assert.equal(h.connectCalls, 1, 'une déconnexion inattendue ne libère pas le verrou tant que la promesse reste pendante');
  assert.ok(h.statuses.some(status => status.includes('opération GATT précédente est toujours en attente')));
  assert.ok(h.manualConnectSettled.includes(false), 'le bouton doit être libéré dès la déconnexion inattendue');

  rejectFirstNotifications(new Error('ancienne activation annulée'));
  await firstConnection;
  await h.service.connectBLE();
  assert.equal(h.connectCalls, 2, 'la résolution de l’ancienne opération autorise la reprise');
  assert.equal(h.service.connected(), true);
});


test('réserve la liaison BLE entre onglets et libère le verrou après déconnexion confirmée', async () => {
  const locks = createFakeLockManager();
  const makeServer = () => {
    let serviceCalls = 0;
    const command = {
      properties: { write: true, notify: true },
      addEventListener() {},
      removeEventListener() {},
      async startNotifications() {},
      async writeValueWithResponse() {}
    };
    const telemetry = {
      properties: { notify: true },
      addEventListener() {},
      removeEventListener() {},
      async startNotifications() {}
    };
    return {
      async getPrimaryService() {
        serviceCalls++;
        return { getCharacteristic: async () => serviceCalls === 1 ? command : telemetry };
      }
    };
  };

  const firstTab = makeService({ server: makeServer(), lockManager: locks });
  const secondTab = makeService({ server: makeServer(), lockManager: locks });

  await firstTab.service.connectBLE();
  assert.equal(firstTab.service.connected(), true);

  await secondTab.service.connectBLE();
  assert.equal(secondTab.connectCalls, 0, 'le second onglet ne doit pas appeler gatt.connect()');
  assert.match(secondTab.statuses.at(-1), /autre page VMI2 utilise déjà la liaison/);

  await firstTab.service.disconnect();
  await secondTab.service.connectBLE();
  assert.equal(secondTab.service.connected(), true, 'le second onglet peut se connecter après libération confirmée');
  await secondTab.service.disconnect();
});

test('refuse la connexion si Web Locks est indisponible', async () => {
  const characteristic = {
    properties: { write: true, notify: true },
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
  const h = makeService({ server, lockManager: null });

  await h.service.connectBLE();

  assert.equal(h.connectCalls, 0);
  assert.match(h.statuses.at(-1), /Web Locks/);
});


test('conserve le verrou inter-onglets après déconnexion si startNotifications reste réellement pendante', async () => {
  const locks = createFakeLockManager();
  let resolveTelemetry;
  let signalTelemetryStarted;
  const telemetryStarted = new Promise(resolve => { signalTelemetryStarted = resolve; });
  const makeServer = (hangTelemetry = false) => {
    let serviceCalls = 0;
    const command = {
      properties: { write: true, notify: true },
      addEventListener() {},
      removeEventListener() {},
      async startNotifications() {},
      async writeValueWithResponse() {}
    };
    const telemetry = {
      properties: { notify: true },
      addEventListener() {},
      removeEventListener() {},
      startNotifications() {
        if (!hangTelemetry) return Promise.resolve();
        signalTelemetryStarted();
        return new Promise(resolve => { resolveTelemetry = resolve; });
      }
    };
    return {
      async getPrimaryService() {
        serviceCalls++;
        return { getCharacteristic: async () => serviceCalls === 1 ? command : telemetry };
      }
    };
  };

  const firstTab = makeService({ server: makeServer(true), lockManager: locks });
  const secondTab = makeService({ server: makeServer(false), lockManager: locks });

  const firstConnection = firstTab.service.connectBLE();
  await telemetryStarted;
  assert.equal(firstTab.connectCalls, 1);

  await secondTab.service.connectBLE();
  assert.equal(secondTab.connectCalls, 0, 'le verrou doit empêcher le second onglet de se connecter');

  const setupTimeout = firstTab.scheduledTimeouts.find(timer => timer.delay === 30000);
  assert.ok(setupTimeout, 'le watchdog de connexion doit être programmé');
  setupTimeout.callback();
  await firstConnection;
  assert.equal(firstTab.device.gatt.connected, false, 'le watchdog ferme la liaison GATT');

  await secondTab.service.connectBLE();
  assert.equal(secondTab.connectCalls, 0, 'la déconnexion radio ne libère pas le verrou tant que la promesse GATT est pendante');

  resolveTelemetry();
  for (let attempt = 0; attempt < 10 && locks.isHeld(); attempt++) {
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(locks.isHeld(), false, 'la résolution réelle du setup doit libérer le verrou');
  await secondTab.service.connectBLE();
  assert.equal(secondTab.service.connected(), true, 'le second onglet peut se connecter après résolution réelle du setup précédent');
  await secondTab.service.disconnect();
});
