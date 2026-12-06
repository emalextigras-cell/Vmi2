import test from 'node:test';
import assert from 'node:assert/strict';
import { createBleWriteQueue } from '../js/modules/bluetooth-write-queue.js';

const immediate = async () => {};

test('sérialise les écritures et respecte leur ordre', async () => {
  const order = [];
  const characteristic = {
    properties: { write: true },
    async writeValueWithResponse(bytes) { order.push(bytes[0]); }
  };
  const queue = createBleWriteQueue({
    isConnected: () => true,
    getCharacteristic: () => characteristic,
    sleep: immediate
  });
  const results = await Promise.all([queue.write(new Uint8Array([1])), queue.write(new Uint8Array([2]))]);
  assert.deepEqual(results, [true, true]);
  assert.deepEqual(order, [1, 2]);
});

test('fige les octets de la commande au moment de sa mise en file', async () => {
  const sent = [];
  const queue = createBleWriteQueue({
    isConnected: () => true,
    getCharacteristic: () => ({
      properties: { write: true },
      async writeValueWithResponse(bytes) { sent.push([...bytes]); }
    }),
    sleep: immediate
  });
  const payload = new Uint8Array([0x10, 0x20]);
  const pending = queue.write(payload);
  payload[0] = 0xFF;
  payload[1] = 0xEE;

  assert.equal(await pending, true);
  assert.deepEqual(sent, [[0x10, 0x20]]);
});

test('utilise write sans réponse uniquement si la caractéristique le permet', async () => {
  let called = false;
  const queue = createBleWriteQueue({
    isConnected: () => true,
    getCharacteristic: () => ({
      properties: { writeWithoutResponse: true },
      async writeValueWithoutResponse() { called = true; }
    }),
    sleep: immediate
  });
  assert.equal(await queue.write(new Uint8Array([1])), true);
  assert.equal(called, true);
});

test('refuse une écriture hors connexion sans appeler la caractéristique', async () => {
  let called = false;
  const queue = createBleWriteQueue({
    isConnected: () => false,
    getCharacteristic: () => ({ properties: { write: true }, async writeValueWithResponse() { called = true; } }),
    sleep: immediate
  });
  assert.equal(await queue.write(new Uint8Array([1])), false);
  assert.equal(called, false);
});

test('un échec ne bloque pas les écritures suivantes', async () => {
  let calls = 0;
  let errors = 0;
  const queue = createBleWriteQueue({
    isConnected: () => true,
    getCharacteristic: () => ({
      properties: { write: true },
      async writeValueWithResponse() { calls++; if (calls === 1) throw new Error('radio indisponible'); }
    }),
    sleep: immediate,
    onError: () => errors++
  });
  assert.equal(await queue.write(new Uint8Array([1])), false);
  assert.equal(await queue.write(new Uint8Array([2])), true);
  assert.equal(calls, 2);
  assert.equal(errors, 1);
});


test('annule les commandes en attente après un changement de session Bluetooth', async () => {
  let generation = 1;
  let releaseFirstWrite;
  let firstSleepStarted;
  const sleeping = new Promise(resolve => { firstSleepStarted = resolve; });
  const blockedSleep = () => new Promise(resolve => {
    releaseFirstWrite = resolve;
    firstSleepStarted();
  });
  const sent = [];
  const queue = createBleWriteQueue({
    isConnected: () => true,
    getConnectionToken: () => generation,
    getCharacteristic: () => ({
      properties: { write: true },
      async writeValueWithResponse(bytes) { sent.push(bytes[0]); }
    }),
    sleep: blockedSleep
  });

  const first = queue.write(new Uint8Array([1]));
  const second = queue.write(new Uint8Array([2]));
  await sleeping;
  generation++;
  releaseFirstWrite();

  assert.equal(await first, false);
  assert.equal(await second, false);
  assert.deepEqual(sent, [1]);
});

test('ignore une confirmation d’écriture reçue après un changement de session', async () => {
  let generation = 4;
  let releaseWrite;
  let writeStarted;
  let successes = 0;
  const started = new Promise(resolve => { writeStarted = resolve; });
  const queue = createBleWriteQueue({
    isConnected: () => true,
    getConnectionToken: () => generation,
    getCharacteristic: () => ({
      properties: { write: true },
      writeValueWithResponse() {
        writeStarted();
        return new Promise(resolve => { releaseWrite = resolve; });
      }
    }),
    sleep: immediate,
    onSuccess: () => successes++
  });
  const pending = queue.write(new Uint8Array([9]));
  await started;
  generation++;
  releaseWrite();
  assert.equal(await pending, false);
  assert.equal(successes, 0);
});

test('annule la validation si la connexion tombe pendant le délai de sécurité', async () => {
  let connected = true;
  let releaseDelay;
  let delayStarted;
  const started = new Promise(resolve => { delayStarted = resolve; });
  const queue = createBleWriteQueue({
    isConnected: () => connected,
    getConnectionToken: () => 12,
    getCharacteristic: () => ({
      properties: { write: true },
      async writeValueWithResponse() {}
    }),
    sleep: () => new Promise(resolve => { releaseDelay = resolve; delayStarted(); })
  });
  const pending = queue.write(new Uint8Array([10]));
  await started;
  connected = false;
  releaseDelay();
  assert.equal(await pending, false);
});


test('une écriture GATT bloquée expire, invalide la session et annule les écritures en attente', async () => {
  let generation = 7;
  let connected = true;
  let timeoutCallback;
  let releaseWrite;
  let writeStarted;
  let writeCalls = 0;
  let successCalls = 0;
  const started = new Promise(resolve => { writeStarted = resolve; });
  const timeoutErrors = [];
  const queue = createBleWriteQueue({
    isConnected: () => connected,
    getConnectionToken: () => generation,
    getCharacteristic: () => ({
      properties: { write: true },
      writeValueWithResponse() {
        writeCalls++;
        writeStarted();
        return new Promise(resolve => { releaseWrite = resolve; });
      }
    }),
    sleep: immediate,
    writeTimeoutMs: 1200,
    setTimeoutFn: callback => { timeoutCallback = callback; return 1; },
    clearTimeoutFn: () => {},
    onWriteTimeout: error => {
      timeoutErrors.push(error.code);
      generation++;
      connected = false;
    },
    onSuccess: () => successCalls++
  });

  const first = queue.write(new Uint8Array([1]));
  const second = queue.write(new Uint8Array([2]));
  await started;
  timeoutCallback();

  assert.equal(await first, false);
  assert.equal(await second, false);
  assert.deepEqual(timeoutErrors, ['BLE_WRITE_TIMEOUT']);
  assert.equal(writeCalls, 1);
  assert.equal(successCalls, 0);

  releaseWrite();
  await Promise.resolve();
  assert.equal(successCalls, 0);
});

test('la file reprend uniquement après une nouvelle session explicite', async () => {
  let generation = 1;
  let connected = true;
  let timeoutCallback;
  let releaseFirstWrite;
  let writeStarted;
  let callCount = 0;
  const started = new Promise(resolve => { writeStarted = resolve; });
  const queue = createBleWriteQueue({
    isConnected: () => connected,
    getConnectionToken: () => generation,
    getCharacteristic: () => ({
      properties: { write: true },
      writeValueWithResponse() {
        callCount++;
        if (callCount === 1) {
          writeStarted();
          return new Promise(resolve => { releaseFirstWrite = resolve; });
        }
        return Promise.resolve();
      }
    }),
    sleep: immediate,
    writeTimeoutMs: 1000,
    setTimeoutFn: callback => { timeoutCallback = callback; return 1; },
    clearTimeoutFn: () => {},
    onWriteTimeout: () => { generation++; connected = false; }
  });

  const first = queue.write(new Uint8Array([1]));
  const second = queue.write(new Uint8Array([2]));
  await started;
  timeoutCallback();
  assert.equal(await first, false);
  assert.equal(await second, false);
  assert.equal(callCount, 1);

  releaseFirstWrite();
  await Promise.resolve();
  generation++;
  connected = true;
  assert.equal(await queue.write(new Uint8Array([3])), true);
  assert.equal(callCount, 2);
});

test('refuse une durée de timeout GATT nulle, négative ou non finie', () => {
  for (const writeTimeoutMs of [0, -1, NaN, Infinity, -Infinity]) {
    assert.throws(() => createBleWriteQueue({
      isConnected: () => true,
      getCharacteristic: () => null,
      sleep: immediate,
      writeTimeoutMs
    }), RangeError);
  }
});


test('annule immédiatement l’écriture active et les opérations suivantes à la fermeture de session', async () => {
  let generation = 12;
  let connected = true;
  let calls = 0;
  let releaseWrite;
  let signalWriteStarted;
  const writeStarted = new Promise(resolve => { signalWriteStarted = resolve; });
  const queue = createBleWriteQueue({
    isConnected: () => connected,
    getConnectionToken: () => generation,
    getCharacteristic: () => ({
      properties: { write: true },
      writeValueWithResponse() {
        calls++;
        signalWriteStarted();
        return new Promise(resolve => { releaseWrite = resolve; });
      }
    }),
    sleep: immediate
  });

  const first = queue.write(new Uint8Array([1]));
  const second = queue.write(new Uint8Array([2]));
  await writeStarted;
  connected = false;
  generation++;
  assert.equal(queue.cancelPending(new Error('liaison interrompue')), true);

  assert.equal(await first, false);
  assert.equal(await second, false);
  assert.equal(calls, 1);
  releaseWrite();
  await Promise.resolve();
  assert.equal(calls, 1);
  assert.equal(queue.cancelPending(), false);
});


test('transmet le payload figé au gestionnaire d’erreur sans modifier la file', async () => {
  const failures = [];
  const payload = new Uint8Array([0xA5, 0xB6, 0x10, 0x06, 0x05, 0x03, 0, 0, 0, 0, 0]);
  const queue = createBleWriteQueue({
    isConnected: () => true,
    getCharacteristic: () => ({
      properties: { write: true },
      writeValueWithResponse: async () => { throw Object.assign(new Error('GATT operation failed for unknown reason.'), { name: 'NotSupportedError' }); }
    }),
    sleep: immediate,
    onError: (error, failedPayload) => failures.push({ error, failedPayload })
  });

  assert.equal(await queue.write(payload), false);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].error.name, 'NotSupportedError');
  assert.deepEqual(Array.from(failures[0].failedPayload), Array.from(payload));
  assert.notEqual(failures[0].failedPayload, payload);
});
