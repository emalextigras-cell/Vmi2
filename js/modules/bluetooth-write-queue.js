

/**
 * createBleWriteQueue — contrat d'entrée/sortie documenté pour l'analyse statique de l'IDE.
 * @param {{isConnected: Function, getCharacteristic: Function, getConnectionToken?: Function, sleep: Function, onSuccess?: Function, onError?: Function, onTimeout?: Function, delayMs?: number, writeTimeoutMs?: number, setTimeoutFn?: Function, clearTimeoutFn?: Function}} options Dépendances et paramètres de la file d'écriture BLE.
 * @returns {{write: Function, cancelPending: Function}} File d'écriture séquentielle.
 */
export function createBleWriteQueue({
  isConnected,
  getCharacteristic,
  getConnectionToken = () => null,
  sleep,
  onSuccess = () => {},
  onError = () => {},
  onTimeout = () => {},
  delayMs = 350,
  writeTimeoutMs = 10000,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout
}) {
  if (!Number.isFinite(writeTimeoutMs) || writeTimeoutMs <= 0) {
    throw new RangeError('Le délai maximal d’écriture GATT doit être un nombre positif.');
  }
  let tail = Promise.resolve();
  let cancelActiveWrite = null;

  function writeWithTimeout(operation) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let timer = null;
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        clearTimeoutFn(timer);
        if (cancelActiveWrite === cancel) cancelActiveWrite = null;
        callback(value);
      };
      const cancel = error => finish(reject, error);
      cancelActiveWrite = cancel;
      timer = setTimeoutFn(() => {
        const error = new Error(
          `Délai maximal d’écriture GATT dépassé (${writeTimeoutMs} ms) : réception de la commande par la VMI indéterminée.`
        );
        /** @type {Error & {code: string}} */ (error).code = 'BLE_WRITE_TIMEOUT';
        finish(reject, error);
        try { onTimeout(error); } catch {}
      }, writeTimeoutMs);
      Promise.resolve(operation).then(
        value => finish(resolve, value),
        error => finish(reject, error)
      );
    });
  }

  function cancelPending(error = new Error('Écriture annulée : session Bluetooth terminée.')) {
    const codedError = /** @type {Error & {code?: string}} */ (error);
    if (!codedError.code) codedError.code = 'BLE_SESSION_CHANGED';
    if (!cancelActiveWrite) return false;
    cancelActiveWrite(error);
    return true;
  }

  function write(bytes) {
    // Le contenu de la commande est figé dès sa mise en file : l'appelant peut
    // réutiliser ou modifier son tableau sans altérer une écriture en attente.
    const payload = new Uint8Array(bytes);
    // Une écriture appartient à la session active au moment de sa mise en file.
    const connectionToken = getConnectionToken();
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

      if (characteristic.properties?.write &&
          typeof characteristic.writeValueWithResponse === 'function') {
        await writeWithTimeout(characteristic.writeValueWithResponse(payload));
      } else if (characteristic.properties?.writeWithoutResponse &&
                 typeof characteristic.writeValueWithoutResponse === 'function') {
        await writeWithTimeout(characteristic.writeValueWithoutResponse(payload));
      } else if (typeof characteristic.writeValue === 'function') {
        // Repli historique conservé pour les navigateurs exposant l'ancienne API.
        await writeWithTimeout(characteristic.writeValue(payload));
      } else {
        throw new Error('Cette caractéristique Bluetooth ne permet pas l’écriture.');
      }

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

  return { write, cancelPending };
}
