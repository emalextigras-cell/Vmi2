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


test('un timeout GATT invalide la session et annule les écritures suivantes', async () => {
  let generation = 7;
  let connected = true;
  let calls = 0;
  let releaseWrite;
  let writeStarted;
  let timeoutError = null;
  let successes = 0;
  const started = new Promise(resolve => { writeStarted = resolve; });
  const queue = createBleWriteQueue({
    isConnected: () => connected,
    getConnectionToken: () => generation,
    getCharacteristic: () => ({
      properties: { write: true },
      writeValueWithResponse(bytes) {
        calls++;
        if (bytes[0] === 1) {
          writeStarted();
          return new Promise(resolve => { releaseWrite = resolve; });
        }
        return Promise.resolve();
      }
    }),
    sleep: immediate,
    writeTimeoutMs: 5,
    onTimeout: error => {
      timeoutError = error;
      generation++;
      connected = false;
    },
    onSuccess: () => successes++
  });

  const first = queue.write(new Uint8Array([1]));
  const second = queue.write(new Uint8Array([2]));
  await started;
  assert.equal(await first, false);
  assert.equal(timeoutError?.code, 'BLE_WRITE_TIMEOUT');
  assert.equal(await second, false);
  assert.equal(calls, 1);

  generation++;
  connected = true; // Une nouvelle session ne doit pas valider l'ancienne écriture.
  releaseWrite();
  await Promise.resolve();
  assert.equal(calls, 1);
  assert.equal(successes, 0);
});

test('une déconnexion annule immédiatement une écriture GATT encore en attente', async () => {
  let generation = 3;
  let connected = true;
  let calls = 0;
  let releaseWrite;
  let writeStarted;
  const started = new Promise(resolve => { writeStarted = resolve; });
  const queue = createBleWriteQueue({
    isConnected: () => connected,
    getConnectionToken: () => generation,
    getCharacteristic: () => ({
      properties: { write: true },
      writeValueWithResponse() {
        calls++;
        writeStarted();
        return new Promise(resolve => { releaseWrite = resolve; });
      }
    }),
    sleep: immediate
  });

  const first = queue.write(new Uint8Array([1]));
  const second = queue.write(new Uint8Array([2]));
  await started;
  connected = false;
  generation++;
  assert.equal(queue.cancelPending(new Error('liaison interrompue')), true);

  assert.equal(await first, false);
  assert.equal(await second, false);
  assert.equal(calls, 1);
  releaseWrite();
  await Promise.resolve();
  assert.equal(calls, 1);
});
