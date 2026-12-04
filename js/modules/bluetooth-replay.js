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
    const hex = input.replace(/[\s:,-]/g, '');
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
 * @param {Array<{bytes: Uint8Array|ArrayBuffer|number[]|string}|Uint8Array|ArrayBuffer|number[]|string>} frames Notifications dans leur ordre de réception.
 * @returns {{
 *  frames:number, missingHeader:number, unknown:number, invalid:number,
 *  historyFrames:number, invalidHistoryFrames:number, duplicates:number,
 *  gaps:number, validRows:number, invalidRows:number, pendingTail:string,
 *  rows:string[], rowErrors:Array<{line:string,reason:string}>, transferComplete:false,
 *  finalSequence:number|null, expectedNextChunk:number|null, expectedFragments:number|null,
 *  finalSequenceComplete:boolean|null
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
    transferComplete: /** @type {false} */ (false),
    finalSequence: null,
    expectedNextChunk: null,
    expectedFragments: null,
    finalSequenceComplete: null
  };
  const stream = createHistoryStreamState();
  const decoder = new TextDecoder('latin1');
  let buffer = '';

  const consumeLine = line => {
    const candidate = line.trim();
    if (!candidate || !/^\d{1,2}\/\d{1,2}\/\d{4} /.test(candidate)) return;
    const validation = validateBluetoothHistoryRow(candidate);
    if (validation.valid === true) {
      result.rows.push(candidate);
      result.validRows++;
    } else {
      result.rowErrors.push({ line: candidate, reason: validation.reason });
      result.invalidRows++;
    }
  };

  for (const entry of frames) {
    const input = entry !== null && typeof entry === 'object' && 'bytes' in entry ? entry.bytes : entry;
    const bytes = toBytes(/** @type {Uint8Array|ArrayBuffer|number[]|string} */ (input));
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
      const previousLineComplete = stream.expectedFragments !== null &&
        stream.expectedChunk === stream.expectedFragments * 10;
      if (previousLineComplete && buffer) consumeLine(buffer);
      result.invalidHistoryFrames++;
      result.gaps++;
      markHistoryStreamInvalid(stream);
      buffer = '';
      continue;
    }

    const previousLineComplete = stream.expectedFragments !== null &&
      stream.expectedChunk === stream.expectedFragments * 10;
    const payload = decoder.decode(decoded.payload);
    const integrity = acceptHistoryFragment(stream, {
      sequence: decoded.sequence,
      chunkIndex: decoded.chunkIndex,
      expectedFragments: /^\s*\d{1,2}\/\d{1,2}\/\d{4} \d{1,2}:\d{2}:\d{2};/.test(payload) ? 5 : undefined,
      payload
    });
    if (integrity.duplicate) {
      result.duplicates++;
      continue;
    }
    if (integrity.gap) {
      result.gaps++;
      if (integrity.resetBuffer) {
        if (previousLineComplete && buffer) consumeLine(buffer);
        buffer = '';
      }
    }
    if (!integrity.accepted) continue;

    buffer += payload;
    const lines = buffer.split(/\r\n|\n|\r(?!$)/);
    buffer = lines.pop() ?? '';
    lines.forEach(consumeLine);
  }

  result.pendingTail = buffer;
  result.finalSequence = stream.sequence;
  result.expectedNextChunk = stream.sequence === null ? null : stream.expectedChunk;
  result.expectedFragments = stream.expectedFragments;
  result.finalSequenceComplete = stream.sequence === null || stream.expectedFragments === null
    ? null : stream.expectedChunk === stream.expectedFragments * 10;
  return result;
}


const BTSNOOP_HEADER = Uint8Array.from([0x62, 0x74, 0x73, 0x6E, 0x6F, 0x6F, 0x70, 0x00]);
const MAX_CAPTURE_BYTES = 64 * 1024 * 1024;
const MAX_RECORD_BYTES = 1024 * 1024;
const BTSNOOP_EPOCH_OFFSET_MICROS = 0x00dcddb30f2f8000n;

/**
 * Extrait les notifications ATT Handle Value Notification (opcode 0x1B)
 * d'un conteneur btsnoop HCI UART/H4 (version 1, datalink 1002).
 *
 * @param {Uint8Array|ArrayBuffer} input Fichier btsnoop complet en mémoire.
 * @returns {{
 *  frames:Array<{bytes:Uint8Array,recordIndex:number,timestampMicros:number,attributeHandle:number}>,
 *  recordCount:number,aclPackets:number,aclContinuations:number,attNotifications:number,ignoredPackets:number,
 *  malformedAcl:number,incompleteL2cap:number,orphanAclContinuations:number,l2capLengthMismatch:number,captureTruncated:boolean
 * }}
 */
export function extractBtsnoopAttNotifications(input) {
  const bytes = input instanceof Uint8Array
    ? input
    : input instanceof ArrayBuffer ? new Uint8Array(input) : null;
  if (!bytes) throw new TypeError('Le fichier btsnoop doit être fourni sous forme binaire.');
  if (bytes.length > MAX_CAPTURE_BYTES) throw new RangeError('Fichier btsnoop trop volumineux.');
  if (bytes.length < 16 || !BTSNOOP_HEADER.every((value, index) => bytes[index] === value)) {
    throw new TypeError('Signature btsnoop absente ou en-tête tronqué.');
  }

  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = header.getUint32(8, false);
  const datalink = header.getUint32(12, false);
  if (version !== 1 || datalink !== 1002) {
    throw new TypeError('Format btsnoop non pris en charge : attendu version 1 / HCI UART-H4 (1002).');
  }

  const frames = [];
  const result = {
    frames,
    recordCount: 0,
    aclPackets: 0,
    aclContinuations: 0,
    orphanAclContinuations: 0,
    attNotifications: 0,
    ignoredPackets: 0,
    malformedAcl: 0,
    incompleteL2cap: 0,
    l2capLengthMismatch: 0,
    captureTruncated: false
  };
  const pending = new Map();
  let offset = 16;

  const emitL2cap = (l2cap, recordIndex, timestamp, connectionHandle) => {
    if (l2cap.length < 4) {
      result.malformedAcl++;
      return;
    }
    const l2capLength = l2cap[0] | (l2cap[1] << 8);
    const expectedLength = l2capLength + 4;
    if (l2cap.length < expectedLength) {
      pending.set(connectionHandle, { l2cap: Uint8Array.from(l2cap), recordIndex, timestamp });
      return;
    }
    if (l2cap.length !== expectedLength) result.l2capLengthMismatch++;
    const pdu = l2cap.subarray(0, expectedLength);
    const channel = pdu[2] | (pdu[3] << 8);
    if (channel !== 0x0004) {
      result.ignoredPackets++;
      return;
    }
    const att = pdu.subarray(4);
    if (att.length < 3) {
      result.malformedAcl++;
      return;
    }
    if (att[0] !== 0x1B) {
      result.ignoredPackets++;
      return;
    }
    const attributeHandle = att[1] | (att[2] << 8);
    const notification = att.slice(3);
    const timestampMicros = Number(timestamp - BTSNOOP_EPOCH_OFFSET_MICROS);
    if (!Number.isSafeInteger(timestampMicros)) {
      result.malformedAcl++;
      return;
    }
    frames.push({ bytes: notification, recordIndex, timestampMicros, attributeHandle });
    result.attNotifications++;
  };

  while (offset < bytes.length) {
    if (offset + 24 > bytes.length) {
      result.captureTruncated = true;
      break;
    }
    const originalLength = header.getUint32(offset, false);
    const includedLength = header.getUint32(offset + 4, false);
    const timestamp = header.getBigUint64(offset + 16, false);
    offset += 24;
    if (includedLength > MAX_RECORD_BYTES || originalLength < includedLength) {
      result.malformedAcl++;
      if (offset + includedLength > bytes.length) {
        result.captureTruncated = true;
        break;
      }
      offset += includedLength;
      result.recordCount++;
      continue;
    }
    if (offset + includedLength > bytes.length) {
      result.captureTruncated = true;
      break;
    }

    const packet = bytes.subarray(offset, offset + includedLength);
    offset += includedLength;
    const recordIndex = result.recordCount++;
    if (packet.length < 1 || packet[0] !== 0x02) {
      result.ignoredPackets++;
      continue;
    }
    result.aclPackets++;
    if (packet.length < 5) {
      result.malformedAcl++;
      continue;
    }

    const handleFlags = packet[1] | (packet[2] << 8);
    const connectionHandle = handleFlags & 0x0FFF;
    const packetBoundary = (handleFlags >> 12) & 0x03;
    const aclLength = packet[3] | (packet[4] << 8);
    if (aclLength !== packet.length - 5) {
      result.malformedAcl++;
      pending.delete(connectionHandle);
      continue;
    }

    if (packetBoundary === 1) {
      result.aclContinuations++;
      const current = pending.get(connectionHandle);
      if (!current) {
        result.orphanAclContinuations++;
        continue;
      }
      const combined = new Uint8Array(current.l2cap.length + packet.length - 5);
      combined.set(current.l2cap);
      combined.set(packet.subarray(5), current.l2cap.length);
      pending.delete(connectionHandle);
      emitL2cap(combined, current.recordIndex, current.timestamp, connectionHandle);
      continue;
    }

    if (packet.length < 9) {
      result.malformedAcl++;
      pending.delete(connectionHandle);
      continue;
    }
    if (pending.has(connectionHandle)) {
      result.incompleteL2cap++;
      pending.delete(connectionHandle);
    }
    emitL2cap(packet.subarray(5), recordIndex, timestamp, connectionHandle);
  }

  result.incompleteL2cap += pending.size;
  return result;
}

/**
 * Analyse une capture btsnoop et rejoue ses notifications ATT dans leur ordre.
 * L'extraction est limitée aux notifications ATT complètes non fragmentées au
 * niveau ACL ; les paquets ACL fragmentés sont comptés comme malformés si leur
 * structure ne permet pas de retrouver une notification autonome.
 *
 * @param {Uint8Array|ArrayBuffer} input Fichier btsnoop complet en mémoire.
 * @returns {ReturnType<typeof extractBtsnoopAttNotifications> & {replay: ReturnType<typeof replayBluetoothNotifications>}}
 */
export function replayBtsnoopHciCapture(input) {
  const extracted = extractBtsnoopAttNotifications(input);
  return {
    ...extracted,
    replay: replayBluetoothNotifications(extracted.frames)
  };
}
