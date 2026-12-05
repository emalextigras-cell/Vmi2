

/**
 * createBleWriteQueue — contrat d'entrée/sortie documenté pour l'analyse statique de l'IDE.
 * @param {{isConnected: Function, getCharacteristic: Function, getConnectionToken?: Function, getSessionIdentity?: Function, sleep: Function, onSuccess?: Function, onError?: Function, onWriteTimeout?: Function, delayMs?: number, writeTimeoutMs?: number, setTimeoutFn?: Function, clearTimeoutFn?: Function}} options Dépendances et paramètres de la file d'écriture BLE.
 * @returns {{write: Function}} File d'écriture séquentielle.
 */
export function createBleWriteQueue({
  isConnected,
  getCharacteristic,
  getConnectionToken = () => null,
  getSessionIdentity = () => null,
  sleep,
  onSuccess = () => {},
  onError = () => {},
  onWriteTimeout = () => {},
  delayMs = 350,
  writeTimeoutMs = 5000,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout
}) {
  if (!Number.isFinite(writeTimeoutMs) || writeTimeoutMs <= 0) {
    throw new RangeError('writeTimeoutMs doit être un nombre fini strictement positif.');
  }
  if (typeof setTimeoutFn !== 'function' || typeof clearTimeoutFn !== 'function') {
    throw new TypeError('Les fonctions de temporisation BLE doivent être valides.');
  }

  async function writeWithTimeout(operation, connectionToken, sessionIdentity) {
    let timer = null;
    try {
      await Promise.race([
        Promise.resolve().then(operation),
        new Promise((resolve, reject) => {
          timer = setTimeoutFn(() => {
            const error = new Error(`Délai dépassé : écriture GATT non terminée en ${writeTimeoutMs} ms. La session doit être fermée et reconnectée manuellement.`);
            /** @type {Error & {code:string}} */ (error).code = 'BLE_WRITE_TIMEOUT';
            reject(error);
          }, writeTimeoutMs);
        })
      ]);
    } catch (error) {
      if (error?.code === 'BLE_WRITE_TIMEOUT') {
        try { await onWriteTimeout(error, connectionToken, sessionIdentity); } catch { /* Préserver l'erreur de timeout initiale. */ }
      }
      throw error;
    } finally {
      if (timer !== null) clearTimeoutFn(timer);
    }
  }
  let tail = Promise.resolve();

  function write(bytes) {
    // Le contenu de la commande est figé dès sa mise en file : l'appelant peut
    // réutiliser ou modifier son tableau sans altérer une écriture en attente.
    const payload = new Uint8Array(bytes);
    // Une écriture appartient à la session active au moment de sa mise en file.
    const connectionToken = getConnectionToken();
    const sessionIdentity = getSessionIdentity();
    const task = tail.then(async () => {
      const ensureSession = () => {
        if (getConnectionToken() !== connectionToken || !isConnected()) {
          const error = new Error('Commande annulée : la connexion Bluetooth a changé ou a été interrompue.');
          /** @type {Error & {code: string}} */ (error).code = 'BLE_SESSION_CHANGED';
          throw error;
        }
      };
      if (getConnectionToken() !== connectionToken) {
        const error = new Error('Commande annulée : la session Bluetooth a changé.');
        /** @type {Error & {code: string}} */ (error).code = 'BLE_SESSION_CHANGED';
        throw error;
      }
      if (!isConnected()) throw new Error('VMI non connectée');
      const characteristic = getCharacteristic();
      if (!characteristic) throw new Error('Caractéristique Bluetooth indisponible.');

      await writeWithTimeout(() => {
        if (characteristic.properties?.write &&
            typeof characteristic.writeValueWithResponse === 'function') {
          return characteristic.writeValueWithResponse(payload);
        }
        if (characteristic.properties?.writeWithoutResponse &&
            typeof characteristic.writeValueWithoutResponse === 'function') {
          return characteristic.writeValueWithoutResponse(payload);
        }
        if (typeof characteristic.writeValue === 'function') {
          // Repli historique conservé pour les navigateurs exposant l'ancienne API.
          return characteristic.writeValue(payload);
        }
        throw new Error('Cette caractéristique Bluetooth ne permet pas l’écriture.');
      }, connectionToken, sessionIdentity);

      // Une réponse d'écriture tardive ne doit pas valider une ancienne session.
      ensureSession();
      onSuccess(payload);
      await sleep(delayMs);
      // Le délai fait partie de la séquence : ne pas laisser la suite continuer
      // si la connexion a été perdue pendant cette attente.
      ensureSession();
      return true;
    });

    const result = task.catch(error => {
      onError(error);
      return false;
    });
    // La file reste utilisable même après un échec d'écriture.
    tail = result.then(() => undefined, () => undefined);
    return result;
  }

  return { write };
}
