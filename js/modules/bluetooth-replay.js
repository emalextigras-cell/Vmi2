import { decodeVmiNotification } from './bluetooth-decoder.js';
import {
  acceptHistoryFragment,
  createHistoryStreamState,
  markHistoryStreamInvalid
} from './bluetooth-history-stream.js';
import { validateBluetoothHistoryRow } from './bluetooth-history-row.js';

const MAX_REPLAY_FRAMES = 100_000;
const MAX_FRAME_BYTES = 4096;

/**
 * Convertit une notification sérialisée en octets sans dépendance navigateur.
 * Les chaînes hexadécimales facilitent l'import de fixtures JSON.
 * @param {Uint8Array|ArrayBuffer|number[]|string} input Notification brute ou hexadécimale.
 * @returns {Uint8Array}
 */
function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (Array.isArray(input)) {
    if (!input.every(value => Number.isInteger(value) && value >= 0 && value <= 255)) {
      throw new TypeError('Une valeur de trame doit être un octet entre 0 et 255.');
    }
    return Uint8Array.from(input);
  }
  if (typeof input === 'string') {
    const hex = input.replace(/[\\s:,-]/g, '');
    if (!hex || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
      throw new TypeError('La trame hexadécimale est vide ou mal formée.');
    }
    if (hex.length / 2 > MAX_FRAME_BYTES) throw new RangeError('Trame trop longue.');
    return Uint8Array.from(hex.match(/../g), byte => Number.parseInt(byte, 16));
  }
  throw new TypeError('Format de notification non pris en charge.');
}

/**
 * Rejoue une liste ordonnée de valeurs ATT (notifications, sans en-tête HCI).
 * Le rejeu réutilise le décodeur et le contrôle de séquence de production.
 * Il ne simule ni GATT, ni temporisations radio, ni fin de transfert non prouvée.
 *
 * @param {Array<{bytes: Uint8Array|ArrayBuffer|number[]|string}>} frames Notifications dans leur ordre de réception.
 * @returns {{
 *  frames:number, missingHeader:number, unknown:number, invalid:number,
 *  historyFrames:number, invalidHistoryFrames:number, duplicates:number,
 *  gaps:number, validRows:number, invalidRows:number, pendingTail:string,
 *  rows:string[], rowErrors:Array<{line:string,reason:string}>, transferComplete:false
 * }}
 */
export function replayBluetoothNotifications(frames) {
  if (!Array.isArray(frames)) throw new TypeError('Le rejeu attend un tableau de notifications.');
  if (frames.length > MAX_REPLAY_FRAMES) throw new RangeError('Limite de notifications dépassée.');

  const result = {
    frames: frames.length,
    missingHeader: 0,
    unknown: 0,
    invalid: 0,
    historyFrames: 0,
    invalidHistoryFrames: 0,
    duplicates: 0,
    gaps: 0,
    validRows: 0,
    invalidRows: 0,
    pendingTail: '',
    rows: [],
    rowErrors: [],
    transferComplete: false
  };
  const stream = createHistoryStreamState();
  const decoder = new TextDecoder('latin1');
  let buffer = '';

  const consumeLine = line => {
    const candidate = line.trim();
    if (!candidate || !/^\\d{1,2}\\/\\d{1,2}\\/\\d{4} /.test(candidate)) return;
    const validation = validateBluetoothHistoryRow(candidate);
    if (validation.valid) {
      result.rows.push(candidate);
      result.validRows++;
    } else {
      result.rowErrors.push({ line: candidate, reason: validation.reason });
      result.invalidRows++;
    }
  };

  for (const entry of frames) {
    const bytes = toBytes(entry?.bytes ?? entry);
    if (bytes.length > MAX_FRAME_BYTES) throw new RangeError('Trame trop longue.');
    const decoded = decodeVmiNotification(bytes);

    if (!decoded) {
      result.missingHeader++;
      continue;
    }
    if (decoded.kind === 'unknown') {
      result.unknown++;
      continue;
    }
    if (decoded.kind === 'invalid') {
      result.invalid++;
      continue;
    }
    if (decoded.kind !== 'history') continue;

    result.historyFrames++;
    if (!decoded.valid) {
      result.invalidHistoryFrames++;
      markHistoryStreamInvalid(stream);
      buffer = '';
      continue;
    }

    const payload = decoder.decode(decoded.payload);
    const integrity = acceptHistoryFragment(stream, {
      sequence: decoded.sequence,
      chunkIndex: decoded.chunkIndex,
      expectedFragments: /^\\s*\\d{1,2}\\/\\d{1,2}\\/\\d{4} \\d{1,2}:\\d{2}:\\d{2};/.test(payload) ? 5 : undefined,
      payload
    });
    if (integrity.duplicate) {
      result.duplicates++;
      continue;
    }
    if (integrity.gap) result.gaps++;
    if (!integrity.accepted) {
      if (integrity.resetBuffer) buffer = '';
      continue;
    }

    buffer += payload;
    const lines = buffer.split(/\\r\\n|\\n|\\r(?!$)/);
    buffer = lines.pop() ?? '';
    lines.forEach(consumeLine);
  }

  result.pendingTail = buffer;
  return result;
}
