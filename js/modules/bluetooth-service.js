/**
 * Service BLE Purevent.
 *
 * Ce module possède le cycle de vie Web Bluetooth, les caractéristiques GATT,
 * les sessions, la file d'écriture, la corrélation des réponses et la scrutation.
 * L'interface et le traitement métier des notifications sont injectés.
 */
import { SVC_C, CH_C, SVC_T, CH_T, frame, timeFrame, hex } from './bluetooth-protocol.js';
import { createBleWriteQueue } from './bluetooth-write-queue.js';
import { createBleResponseGate, BLE_RESPONSE_KIND_BY_REGISTER } from './bluetooth-response-gate.js';
import { isBleStateStale } from './bluetooth-freshness.js';
import { chooseAuthorizedDevice } from './bluetooth-autoconnect.js';
import { runBleSessionSequence } from './bluetooth-session.js';
import { createReconnectHandler } from './bluetooth-runtime.js';

/**
 * @param {{
 *  navigatorRef?: {bluetooth?: {requestDevice: Function, getDevices?: Function}},
 *  storageRef?: {getItem: Function, setItem: Function},
 *  sessionStorageRef?: {getItem: Function, setItem: Function, removeItem: Function} | null,
 *  writeTimeoutMs?: number, connectionTimeoutMs?: number, sleep: Function,
 *  setStatus: Function, log: Function, showError: Function,
 *  onNotification: Function, onSessionCleanup: Function, onConnected: Function,
 *  onManualConnectRequested: Function, onManualConnectSettled: Function,
 *  getLastStateAt: Function, isDownloadActive: Function, isCommandPending: Function,
 *  onAutoHistory: Function, onDiagnostic?: Function, onSessionStart?: Function, now?: Function,
 *  setTimeoutFn?: Function, clearTimeoutFn?: Function,
 *  setIntervalFn?: Function, clearIntervalFn?: Function
 * }} deps
 */
export function createBluetoothService(deps) {
  const navigatorRef = deps.navigatorRef ?? globalThis.navigator;
  const storageRef = deps.storageRef ?? globalThis.localStorage;
  const now = deps.now ?? Date.now;
  const setTimeoutFn = deps.setTimeoutFn ?? setTimeout;
  const clearTimeoutFn = deps.clearTimeoutFn ?? clearTimeout;
  const sessionStorageRef = deps.sessionStorageRef ?? (() => { try { return globalThis.sessionStorage ?? null; } catch { return null; } })();
  const writeTimeoutLatchKey = 'vmi_gatt_write_timeout_requires_manual_connect';
  const connectionTimeoutMs = Number.isFinite(deps.connectionTimeoutMs) && deps.connectionTimeoutMs > 0
    ? deps.connectionTimeoutMs : 30000;
  const setIntervalFn = deps.setIntervalFn ?? setInterval;
  const clearIntervalFn = deps.clearIntervalFn ?? clearInterval;

  let device = null;
  let characteristicCommand = null;
  let generation = 0;
  let connectionIntent = 0;
  let connectionRequestPending = false;
  let manualDisconnect = false;
  let intentionalDisconnect = false;
  let connectedAt = 0;
  let staleDisconnectRequested = false;
  let notificationHandler = null;
  let notificationCharacteristics = [];
  let disconnectHandler = null;
  let reconnectTimer = null;
  let pollTimer = null;
  let freshnessTimer = null;
  let pollingToken = null;
  let autoHistoryDone = false;
  let writeTimeoutRequiresManualConnect = (() => {
    try { return sessionStorageRef?.getItem(writeTimeoutLatchKey) === '1'; }
    catch { return false; }
  })();

  const responseGate = createBleResponseGate({
    onDiagnostic: (category, metadata) => {
      deps.onDiagnostic?.(category, metadata);
      if (category === 'response_timeout') disconnectAfterCorrelationLoss();
    }
  });
  const connected = () => !!(
    characteristicCommand && device && device.gatt && device.gatt.connected
  );

  function describeWriteOperation(payload) {
    if (!(payload instanceof Uint8Array) || payload.length < 6 ||
        payload[0] !== 0xA5 || payload[1] !== 0xB6) {
      return { stage: 'gatt.write', operation: 'unknown' };
    }
    const frameType = payload[2];
    if (frameType === 0x10) {
      const register = payload[5];
      let operation = 'manual-register-write';
      if ([0x2C, 0x20, 0x22].includes(register)) operation = 'history-transfer';
      else if ([0x03, 0x06, 0x07].includes(register)) operation = 'register-read';
      return { stage: 'gatt.write', operation, register };
    }
    if (frameType === 0x1A) return { stage: 'gatt.write', operation: 'clock-sync' };
    if ([0x2C, 0x20, 0x22].includes(frameType)) return { stage: 'gatt.write', operation: 'history-transfer' };
    return { stage: 'gatt.write', operation: 'unknown' };
  }

  const writeQueue = createBleWriteQueue({
    isConnected: connected,
    getCharacteristic: () => characteristicCommand,
    getConnectionToken: () => generation,
    getSessionIdentity: () => device,
    sleep: deps.sleep,
    writeTimeoutMs: deps.writeTimeoutMs ?? 5000,
    setTimeoutFn,
    clearTimeoutFn,
    onSuccess: bytes => deps.log('> ' + hex(bytes)),
    onWriteTimeout: (error, writeDevice, payload) => {
      if (writeDevice !== device) return;
      const failedDevice = device;
      writeTimeoutRequiresManualConnect = true;
      try { sessionStorageRef?.setItem(writeTimeoutLatchKey, '1'); } catch {}
      manualDisconnect = true;
      cleanupConnection();
      deps.onManualConnectSettled(false);
      deps.onDiagnostic?.('gatt_write_timeout', {
        timeoutMs: deps.writeTimeoutMs ?? 5000,
        errorName: error?.name || 'Error',
        ...describeWriteOperation(payload)
      });
      deps.setStatus('Résultat indéterminé : la VMI a peut-être reçu la commande. Ne fais pas de nouvel envoi avant vérification de son état. Reconnexion manuelle requise.');
      if (failedDevice?.gatt?.connected) {
        try { failedDevice.gatt.disconnect(); }
        catch (disconnectError) {
          deps.onDiagnostic?.('gatt_disconnect_error', { errorName: disconnectError?.name || 'Error' });
          deps.log('Échec de fermeture GATT après timeout d’écriture : ' + (disconnectError?.message || disconnectError));
        }
      }
    },
    onError: (error, payload) => {
      if (error && error.code === 'BLE_SESSION_CHANGED') {
        deps.log('Commande Bluetooth en attente annulée après changement de session.');
        return;
      }
      if (error?.code !== 'BLE_WRITE_TIMEOUT') {
        deps.onDiagnostic?.('gatt_write_error', {
          errorName: error?.name || 'Error',
          ...describeWriteOperation(payload)
        });
      }
      deps.showError('Échec de l’envoi Bluetooth : ' + (error.message || error));
      deps.log('Erreur commande : ' + (error.message || error));
    }
  });

  function writeFrame(bytes) {
    return writeQueue.write(bytes);
  }

  function send(register, value) {
    return writeFrame(frame(register, value));
  }

  function disconnectAfterCorrelationLoss() {
    if (!responseGate.isInvalidated) return;
    const failedDevice = device;
    const wasConnected = connected();
    const needsManualConnect = !writeTimeoutRequiresManualConnect;
    writeTimeoutRequiresManualConnect = true;
    try { sessionStorageRef?.setItem(writeTimeoutLatchKey, '1'); } catch {}
    manualDisconnect = true;
    clearTimeoutFn(reconnectTimer);
    reconnectTimer = null;
    if (wasConnected || characteristicCommand || notificationHandler || disconnectHandler) {
      deps.log('Corrélation des réponses BLE invalidée : fermeture de cette connexion avant toute nouvelle requête.');
      cleanupConnection();
    }
    if (failedDevice?.gatt?.connected) {
      try { failedDevice.gatt.disconnect(); }
      catch (error) {
        deps.onDiagnostic?.('gatt_disconnect_error', { errorName: error?.name || 'Error' });
        deps.log('Échec de fermeture GATT après perte de corrélation : ' + (error.message || error));
      }
    }
    if (needsManualConnect) deps.onManualConnectSettled(false);
    deps.setStatus('Réponse VMI absente : résultat indéterminé, la demande a peut-être été reçue. Ne fais pas de nouvel envoi avant vérification de l’état. Reconnexion manuelle requise.');
  }

  async function sendAndWait(register, value, expectedKind = BLE_RESPONSE_KIND_BY_REGISTER[register], timeoutMs = 5000) {
    if (!expectedKind) return { written: await send(register, value), responded: false };
    if (responseGate.isInvalidated) {
      disconnectAfterCorrelationLoss();
      return { written: false, responded: false };
    }
    if (responseGate.pendingKind) {
      deps.log('Requête BLE ignorée : une réponse est déjà attendue.');
      return { written: false, responded: false };
    }
    const response = responseGate.waitFor(expectedKind, timeoutMs);
    const responseOutcome = response.then(
      responseValue => ({ responseValue }),
      error => ({ error })
    );
    const written = await send(register, value);
    if (!written) {
      responseGate.cancel(new Error('Écriture BLE non confirmée.'));
      await responseOutcome;
      disconnectAfterCorrelationLoss();
      return { written: false, responded: false };
    }
    const outcome = await responseOutcome;
    if ('error' in outcome) {
      deps.log('Réponse VMI attendue absente : ' + (outcome.error.message || outcome.error));
      disconnectAfterCorrelationLoss();
      return { written: true, responded: false, response: null };
    }
    return { written: true, responded: true, response: outcome.responseValue };
  }

  async function writeFrameAndWait(bytes, expectedKind, timeoutMs = 5000) {
    if (responseGate.isInvalidated) {
      disconnectAfterCorrelationLoss();
      return false;
    }
    if (responseGate.pendingKind) {
      deps.log('Écriture différée : une réponse Bluetooth est déjà attendue.');
      return false;
    }
    const response = responseGate.waitFor(expectedKind, timeoutMs);
    const responseOutcome = response.then(
      responseValue => ({ responseValue }),
      error => ({ error })
    );
    const written = await writeFrame(bytes);
    if (!written) {
      responseGate.cancel(new Error('Écriture BLE non confirmée.'));
      await responseOutcome;
      disconnectAfterCorrelationLoss();
      return false;
    }
    const outcome = await responseOutcome;
    if ('error' in outcome) {
      deps.log('Accusé VMI absent : ' + (outcome.error.message || outcome.error));
      disconnectAfterCorrelationLoss();
      return false;
    }
    return true;
  }

  async function setClock(date = new Date()) {
    if (!connected()) return false;
    const token = generation;
    while (pollingToken === token && connected()) await deps.sleep(50);
    if (!connected() || token !== generation) return false;
    return writeFrameAndWait(timeFrame(date), 'ack');
  }

  function detachListeners() {
    if (notificationHandler) {
      notificationCharacteristics.forEach(item =>
        item.removeEventListener('characteristicvaluechanged', notificationHandler)
      );
      notificationHandler = null;
      notificationCharacteristics = [];
    }
    if (device && disconnectHandler) {
      device.removeEventListener('gattserverdisconnected', disconnectHandler);
      disconnectHandler = null;
    }
  }

  function cleanupConnection() {
    const writeWasPending = writeQueue.cancelPending(new Error('Écriture annulée : session Bluetooth terminée.'));
    if (writeWasPending && !writeTimeoutRequiresManualConnect) {
      writeTimeoutRequiresManualConnect = true;
      try { sessionStorageRef?.setItem(writeTimeoutLatchKey, '1'); } catch {}
      manualDisconnect = true;
      deps.onManualConnectSettled(false);
      deps.onDiagnostic?.('gatt_write_interrupted', {});
    }
    generation++;
    responseGate.cancel(new Error('Session Bluetooth terminée.'));
    clearIntervalFn(freshnessTimer);
    freshnessTimer = null;
    connectedAt = 0;
    staleDisconnectRequested = false;
    clearIntervalFn(pollTimer);
    clearTimeoutFn(reconnectTimer);
    reconnectTimer = null;
    pollingToken = null;
    deps.onSessionCleanup();
    detachListeners();
    characteristicCommand = null;
  }

  async function poll(force = false) {
    const token = generation;
    if (pollingToken === token || !connected() || deps.isDownloadActive() ||
        (deps.isCommandPending() && !force)) return;
    pollingToken = token;
    try {
      for (const [register, kind] of [[3, 'state'], [6, 'room'], [7, 'probes']]) {
        if (token !== generation || !connected() || deps.isDownloadActive() ||
            deps.isCommandPending()) break;
        const result = await sendAndWait(register, 0, kind);
        if (!result.responded || token !== generation) break;
      }
    } finally {
      if (pollingToken === token) pollingToken = null;
    }
  }

  function checkFreshness() {
    if (staleDisconnectRequested) return;
    if (!isBleStateStale({
      connected: connected(),
      downloadActive: deps.isDownloadActive(),
      commandPending: deps.isCommandPending(),
      now: now(),
      connectedAt,
      lastStateAt: deps.getLastStateAt(),
      maxSilenceMs: 35000
    })) return;
    staleDisconnectRequested = true;
    deps.log('Aucune trame d’état valide depuis 35 s malgré une liaison GATT ouverte : reconnexion demandée.');
    deps.setStatus('VMI silencieuse, reconnexion…');
    if (device && device.gatt && device.gatt.connected) device.gatt.disconnect();
  }

  function startPolling() {
    clearIntervalFn(pollTimer);
    clearIntervalFn(freshnessTimer);
    freshnessTimer = setIntervalFn(checkFreshness, 5000);
    const token = generation;
    void poll();
    pollTimer = setIntervalFn(() => {
      if (token === generation) void poll();
    }, 12000);
  }

  function sessionIsCurrent(token, expectedDevice = device) {
    return token === generation && device === expectedDevice;
  }

  async function connectCharacteristics(server, token, targetDevice, setStage) {
    setStage('service.command');
    const serviceCommand = await server.getPrimaryService(SVC_C);
    if (!sessionIsCurrent(token, targetDevice)) return false;
    setStage('characteristic.command');
    const command = await serviceCommand.getCharacteristic(CH_C);
    if (!sessionIsCurrent(token, targetDevice)) return false;
    setStage('service.telemetry');
    const serviceTelemetry = await server.getPrimaryService(SVC_T);
    if (!sessionIsCurrent(token, targetDevice)) return false;
    setStage('characteristic.telemetry');
    const telemetry = await serviceTelemetry.getCharacteristic(CH_T);
    if (!sessionIsCurrent(token, targetDevice)) return false;

    notificationHandler = event => {
      if (!sessionIsCurrent(token, targetDevice) || !connected()) return;
      if (event.target !== telemetry && event.target !== command) return;
      deps.onNotification(event);
    };
    notificationCharacteristics = [telemetry, command];
    telemetry.addEventListener('characteristicvaluechanged', notificationHandler);
    command.addEventListener('characteristicvaluechanged', notificationHandler);
    const notificationDetails = (characteristic, channel) => ({
      stage: channel === 'telemetry' ? 'notifications.telemetry' : 'notifications.command',
      channel,
      notify: characteristic.properties?.notify === true,
      indicate: characteristic.properties?.indicate === true,
      gattConnected: Boolean(targetDevice.gatt?.connected),
      listenerAttached: true
    });

    setStage('notifications.telemetry');
    const telemetryStartedAt = now();
    const telemetryDetails = notificationDetails(telemetry, 'telemetry');
    deps.onDiagnostic?.('gatt_notifications_start', telemetryDetails);
    try {
      await telemetry.startNotifications();
    } catch (error) {
      deps.onDiagnostic?.('gatt_notifications_error', {
        ...telemetryDetails,
        errorName: error?.name || 'Error',
        elapsedMs: Math.max(0, now() - telemetryStartedAt),
        gattConnected: Boolean(targetDevice.gatt?.connected)
      });
      throw error;
    }
    const telemetryElapsedMs = Math.max(0, now() - telemetryStartedAt);
    if (!sessionIsCurrent(token, targetDevice)) {
      deps.onDiagnostic?.('gatt_notifications_late', {
        ...telemetryDetails, elapsedMs: telemetryElapsedMs,
        gattConnected: Boolean(targetDevice.gatt?.connected)
      });
      return false;
    }
    deps.onDiagnostic?.('gatt_notifications_ready', {
      ...telemetryDetails, elapsedMs: telemetryElapsedMs,
      gattConnected: Boolean(targetDevice.gatt?.connected)
    });

    setStage('notifications.command');
    const commandStartedAt = now();
    const commandDetails = notificationDetails(command, 'command');
    deps.onDiagnostic?.('gatt_notifications_start', commandDetails);
    let commandNotificationsReady = false;
    try {
      await command.startNotifications();
      commandNotificationsReady = true;
    } catch (error) {
      deps.onDiagnostic?.('gatt_notifications_error', {
        ...commandDetails,
        errorName: error?.name || 'Error',
        elapsedMs: Math.max(0, now() - commandStartedAt),
        gattConnected: Boolean(targetDevice.gatt?.connected)
      });
      if (!sessionIsCurrent(token, targetDevice)) return false;
      deps.log('Notifications canal commande non disponibles : ' + error.message);
    }
    const commandElapsedMs = Math.max(0, now() - commandStartedAt);
    if (!sessionIsCurrent(token, targetDevice)) {
      deps.onDiagnostic?.('gatt_notifications_late', {
        ...commandDetails, elapsedMs: commandElapsedMs,
        gattConnected: Boolean(targetDevice.gatt?.connected)
      });
      return false;
    }
    if (commandNotificationsReady) {
      deps.onDiagnostic?.('gatt_notifications_ready', {
        ...commandDetails, elapsedMs: commandElapsedMs,
        gattConnected: Boolean(targetDevice.gatt?.connected)
      });
    }
    characteristicCommand = command;
    return true;
  }

  function preferredDeviceId() {
    try { return storageRef.getItem('vmi_bluetooth_device_id') || ''; }
    catch { return ''; }
  }

  function rememberDevice(targetDevice) {
    try {
      if (targetDevice && targetDevice.id) {
        storageRef.setItem('vmi_bluetooth_device_id', targetDevice.id);
      }
    } catch {}
  }

  async function connectDevice(targetDevice, intent = connectionIntent) {
    if (!targetDevice || !targetDevice.gatt) throw new Error('Appareil Bluetooth invalide.');
    deps.onSessionStart?.();
    generation++;
    const token = generation;
    const isCurrent = () => sessionIsCurrent(token, targetDevice) && intent === connectionIntent;
    clearTimeoutFn(reconnectTimer);
    detachListeners();
    characteristicCommand = null;
    device = targetDevice;
    manualDisconnect = false;
    disconnectHandler = () => {
      if (!sessionIsCurrent(token, targetDevice)) return;
      onDisconnect();
    };
    device.addEventListener('gattserverdisconnected', disconnectHandler);
    deps.setStatus('Connexion à ' + (device.name || 'la VMI') + '…');
    let activeConnectionStage = 'gatt.connect';
    let connectionTimedOut = false;
    let timeoutId = null;
    const setStage = stage => { if (stage) activeConnectionStage = stage; };
    try {
      const setupPromise = (async () => {
        setStage('gatt.connect');
        const server = await targetDevice.gatt.connect();
        if (!isCurrent()) return false;
        const ready = await connectCharacteristics(server, token, targetDevice, setStage);
        return !!ready && isCurrent();
      })();
      const timeoutPromise = new Promise((resolve, reject) => {
        timeoutId = setTimeoutFn(() => {
          connectionTimedOut = true;
          reject(Object.assign(new Error('Délai maximal de connexion GATT dépassé à l’étape ' + activeConnectionStage + '.'), {
            name: 'TimeoutError', stage: activeConnectionStage, timeoutMs: connectionTimeoutMs
          }));
        }, connectionTimeoutMs);
      });
      const closeLateConnection = () => {
        if (!connectionTimedOut || !targetDevice.gatt?.connected) return;
        try { targetDevice.gatt.disconnect(); }
        catch (disconnectError) {
          deps.onDiagnostic?.('gatt_disconnect_error', { errorName: disconnectError?.name || 'Error' });
          deps.log('Échec de fermeture GATT après résolution tardive : ' + (disconnectError.message || disconnectError));
        }
      };
      setupPromise.then(closeLateConnection, closeLateConnection);
      const ready = await Promise.race([setupPromise, timeoutPromise]);
      if (!ready || !isCurrent()) {
        if (sessionIsCurrent(token, targetDevice)) cleanupConnection();
        return false;
      }
      responseGate.reset();
      connectedAt = now();
      writeTimeoutRequiresManualConnect = false;
      try { sessionStorageRef?.removeItem(writeTimeoutLatchKey); } catch {}
      staleDisconnectRequested = false;
      deps.setStatus('Connecté à ' + (device.name || 'la VMI') + '. Synchronisation des données…', true);
      deps.onConnected({ token, device: targetDevice });
      startPolling();
      setTimeoutFn(() => {
        if (sessionIsCurrent(token, targetDevice) && connected() && !autoHistoryDone) {
          autoHistoryDone = true;
          deps.onAutoHistory();
        }
      }, 3000);
      return true;
    } catch (error) {
      if (!sessionIsCurrent(token, targetDevice)) return false;
      const diagnostic = { errorName: error?.name || 'Error', stage: error?.stage || activeConnectionStage };
      if (error?.timeoutMs !== undefined) diagnostic.timeoutMs = error.timeoutMs;
      deps.onDiagnostic?.('gatt_connect_error', diagnostic);
      cleanupConnection();
      if (targetDevice.gatt && targetDevice.gatt.connected) {
        try {
          targetDevice.gatt.disconnect();
        } catch (disconnectError) {
          deps.onDiagnostic?.('gatt_disconnect_error', { errorName: disconnectError?.name || 'Error' });
          deps.log('Échec de fermeture de la liaison GATT après erreur de connexion : ' +
            (disconnectError.message || disconnectError));
        }
      }
      if (intent !== connectionIntent) return false;
      throw error;
    } finally {
      clearTimeoutFn(timeoutId);
    }
  }

  function onDisconnect() {
    const wasIntentional = intentionalDisconnect;
    if (!wasIntentional && !manualDisconnect) {
      deps.onDiagnostic?.('gatt_disconnect_unexpected', {});
    }
    intentionalDisconnect = false;
    cleanupConnection();
    if (wasIntentional) {
      deps.setStatus('Synchronisation terminée. Bluetooth déconnecté.');
      return;
    }
    deps.setStatus('Déconnecté.');
    if (!manualDisconnect && device) {
      deps.setStatus('Connexion perdue, tentative de reconnexion…');
      clearTimeoutFn(reconnectTimer);
      reconnectTimer = setTimeoutFn(reconnect, 4000);
    }
  }

  const reconnect = createReconnectHandler({
    isManualDisconnect: () => manualDisconnect,
    getDevice: () => device,
    isConnectionRequestPending: () => connectionRequestPending,
    getConnectionIntentGeneration: () => connectionIntent,
    connectDevice,
    log: deps.log,
    clearTimeout: clearTimeoutFn,
    setTimeout: setTimeoutFn,
    getReconnectTimer: () => reconnectTimer,
    setReconnectTimer: timer => { reconnectTimer = timer; }
  });

  async function connectBLE() {
    if (connectionRequestPending) return;
    connectionRequestPending = true;
    const intent = ++connectionIntent;
    deps.onManualConnectRequested();
    manualDisconnect = false;
    autoHistoryDone = false;
    clearTimeoutFn(reconnectTimer);
    deps.showError('');
    try {
      if (!navigatorRef.bluetooth) {
        deps.showError('Web Bluetooth indisponible. Utilise Chrome sur Android ou un navigateur compatible, en HTTPS.');
        return;
      }
      // requestDevice reste directement dans le geste utilisateur exigé par le navigateur.
      const selected = await navigatorRef.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: [SVC_C, SVC_T]
      });
      if (intent !== connectionIntent) return;
      rememberDevice(selected);
      await connectDevice(selected, intent);
    } catch (error) {
      if (intent === connectionIntent) {
        deps.showError(error);
        deps.setStatus('Connexion impossible.');
      }
    } finally {
      if (intent === connectionIntent) {
        connectionRequestPending = false;
        deps.onManualConnectSettled(connected());
      }
    }
  }

  async function autoConnectAuthorizedDevice() {
    const intent = connectionIntent;
    if (writeTimeoutRequiresManualConnect) {
      deps.setStatus('Une opération Bluetooth est restée sans confirmation. Vérifie l’état de la VMI, puis appuie sur « Se connecter ».');
      return;
    }
    if (connectionRequestPending) return;
    if (!navigatorRef.bluetooth || typeof navigatorRef.bluetooth.getDevices !== 'function') {
      deps.setStatus('Autorisation Bluetooth requise : appuie sur « Se connecter ».');
      return;
    }
    try {
      const devices = await navigatorRef.bluetooth.getDevices();
      if (intent !== connectionIntent || connectionRequestPending) return;
      const selected = chooseAuthorizedDevice(devices, preferredDeviceId());
      if (!selected) {
        deps.setStatus(devices.length > 1
          ? 'Plusieurs appareils sont autorisés. Appuie sur « Se connecter » pour choisir la VMI.'
          : 'VMI non encore autorisée. Appuie sur « Se connecter » une première fois.');
        return;
      }
      deps.log('VMI déjà autorisée détectée : tentative de reconnexion automatique.');
      await connectDevice(selected, intent);
    } catch (error) {
      if (intent !== connectionIntent) return;
      deps.log('Reconnexion automatique indisponible : ' + (error.message || error));
      deps.setStatus('Reconnexion automatique impossible. Appuie sur « Se connecter ».');
    }
  }

  function disconnect() {
    manualDisconnect = true;
    cleanupConnection();
    if (device && device.gatt && device.gatt.connected) {
      try {
        device.gatt.disconnect();
      } catch (error) {
        deps.onDiagnostic?.('gatt_disconnect_error', { errorName: error?.name || 'Error' });
        deps.log('Échec de déconnexion GATT : ' + (error?.message || error));
        throw error;
      }
    }
    deps.setStatus('Déconnexion demandée.');
  }

  /**
   * Lance les registres de transfert dans la session active, après l'étape horloge.
   * @param {{beforeCommands: Function, isActive: Function}} options
   * @returns {Promise<boolean>} Vrai si la séquence reste dans la même session.
   */
  async function startHistoryTransfer({ beforeCommands, isActive }) {
    const token = generation;
    return runBleSessionSequence({
      token,
      getToken: () => generation,
      isActive,
      steps: [
        async () => { await beforeCommands(); return true; },
        () => send(0x2c, 0),
        () => send(0x20, 0),
        () => send(0x22, 0)
      ]
    });
  }

  function disconnectIntentional() {
    if (!device || !device.gatt || !device.gatt.connected) return false;
    intentionalDisconnect = true;
    try {
      device.gatt.disconnect();
      return true;
    } catch (error) {
      intentionalDisconnect = false;
      deps.onDiagnostic?.('gatt_disconnect_error', { errorName: error?.name || 'Error' });
      deps.log('Échec de déconnexion GATT après synchronisation : ' + (error?.message || error));
      throw error;
    }
  }

  return {
    connected,
    isAvailable: () => !!navigatorRef.bluetooth,
    connectBLE,
    autoConnectAuthorizedDevice,
    disconnect,
    disconnectIntentional,
    writeFrame,
    send,
    sendAndWait,
    writeFrameAndWait,
    setClock,
    startHistoryTransfer,
    notifyResponse: (kind, value) => responseGate.notify(kind, value),
    getDevice: () => device,
    getSessionToken: () => generation,
    isSessionCurrent: (token, expectedDevice = device) => sessionIsCurrent(token, expectedDevice) && connected(),
    isPolling: token => pollingToken === token,
    getConnectedAt: () => connectedAt
  };
}
