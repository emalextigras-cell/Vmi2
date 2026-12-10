/**
 * Agrégateur de diagnostic BLE éphémère.
 * Ne conserve que des compteurs et métadonnées protocolaires autorisées,
 * jamais les octets reçus, payloads CSV, valeurs capteurs ou identifiants d'appareil.
 */

export const BLE_DIAGNOSTIC_CATEGORIES = Object.freeze({
  notification_missing_header: 'Notifications sans en-tête',
  notification_unknown_type: 'Types inconnus',
  frame_invalid_truncated: 'Trames tronquées',
  frame_invalid_length: 'Longueurs invalides',
  frame_invalid_checksum: 'XOR invalides',
  history_invalid_fragment: 'Fragments historiques invalides',
  history_gap: 'Lacunes du flux historique',
  response_timeout: 'Timeouts de réponse',
  gatt_connect_error: 'Erreurs de connexion GATT',
  gatt_setup_stalled: 'Opérations GATT bloquées',
  gatt_notifications_start: 'Débuts d’activation des notifications',
  gatt_notifications_ready: 'Notifications activées',
  gatt_notifications_late: 'Résolutions tardives des notifications',
  gatt_notifications_error: 'Erreurs d’activation des notifications',
  gatt_write_error: 'Erreurs d’écriture GATT',
  gatt_write_timeout: 'Timeouts d’écriture GATT',
  gatt_write_interrupted: 'Écritures GATT interrompues',
  gatt_disconnect_unexpected: 'Déconnexions GATT inattendues',
  gatt_disconnect_error: 'Erreurs de fermeture GATT'
});

const MAX_COUNTER = Number.MAX_SAFE_INTEGER;
const MAX_EVENT_TEXT = 48;
const ALLOWED_REASONS = new Set(['truncated', 'length', 'checksum', 'sequence-gap', 'chunk-gap', 'out-of-order', 'unknown']);
const ALLOWED_GATT_STAGES = new Set([
  'requestDevice', 'gatt.connect', 'service.command', 'characteristic.command',
  'service.telemetry', 'characteristic.telemetry', 'notifications.telemetry', 'notifications.command', 'gatt.write'
]);
const ALLOWED_GATT_OPERATIONS = new Set([
  'register-read', 'manual-register-write', 'clock-sync', 'history-transfer', 'unknown'
]);

function safeInteger(value, max = 65535) {
  return Number.isInteger(value) && value >= 0 && value <= max ? value : undefined;
}

function safeText(value) {
  if (typeof value !== 'string') return undefined;
  return value.replace(/[^a-zA-Z0-9 _.-]/g, '').slice(0, MAX_EVENT_TEXT) || undefined;
}

function sanitizeMetadata(metadata = {}) {
  const clean = {};
  const type = safeInteger(metadata.type, 255);
  const length = safeInteger(metadata.length);
  const sequence = safeInteger(metadata.sequence);
  const chunkIndex = safeInteger(metadata.chunkIndex, 255);
  const timeoutMs = safeInteger(metadata.timeoutMs, 3600000);
  const elapsedMs = safeInteger(metadata.elapsedMs, 3600000);
  const expectedKind = safeText(metadata.expectedKind);
  const channel = ['telemetry', 'command'].includes(metadata.channel) ? metadata.channel : undefined;
  const notify = typeof metadata.notify === 'boolean' ? metadata.notify : undefined;
  const indicate = typeof metadata.indicate === 'boolean' ? metadata.indicate : undefined;
  const gattConnected = typeof metadata.gattConnected === 'boolean' ? metadata.gattConnected : undefined;
  const listenerAttached = typeof metadata.listenerAttached === 'boolean' ? metadata.listenerAttached : undefined;
  const reason = ALLOWED_REASONS.has(metadata.reason) ? metadata.reason : undefined;
  const errorName = safeText(metadata.errorName);
  const register = safeInteger(metadata.register, 255);
  const operation = ALLOWED_GATT_OPERATIONS.has(metadata.operation) ? metadata.operation : undefined;
  const stage = ALLOWED_GATT_STAGES.has(metadata.stage) ? metadata.stage : undefined;
  if (type !== undefined) clean.type = type;
  if (length !== undefined) clean.length = length;
  if (sequence !== undefined) clean.sequence = sequence;
  if (chunkIndex !== undefined) clean.chunkIndex = chunkIndex;
  if (timeoutMs !== undefined) clean.timeoutMs = timeoutMs;
  if (elapsedMs !== undefined) clean.elapsedMs = elapsedMs;
  if (expectedKind) clean.expectedKind = expectedKind;
  if (channel) clean.channel = channel;
  if (notify !== undefined) clean.notify = notify;
  if (indicate !== undefined) clean.indicate = indicate;
  if (gattConnected !== undefined) clean.gattConnected = gattConnected;
  if (listenerAttached !== undefined) clean.listenerAttached = listenerAttached;
  if (reason) clean.reason = reason;
  if (errorName) clean.errorName = errorName;
  if (register !== undefined) clean.register = register;
  if (operation) clean.operation = operation;
  if (stage) clean.stage = stage;
  return clean;
}

/**
 * @param {{now?:()=>number,maxEvents?:number}} options
 */
export function createBleDiagnosticTracker({ now = Date.now, maxEvents = 40 } = {}) {
  const eventLimit = Number.isInteger(maxEvents) ? Math.max(1, Math.min(100, maxEvents)) : 40;
  let startedAt = now();
  let endedAt = null;
  let totalEvents = 0;
  let counters = createCounters();
  let events = [];
  let lastByCategory = {};

  function createCounters() {
    return Object.fromEntries(Object.keys(BLE_DIAGNOSTIC_CATEGORIES).map(category => [category, 0]));
  }

  function reset() {
    startedAt = now();
    endedAt = null;
    totalEvents = 0;
    counters = createCounters();
    events = [];
    lastByCategory = {};
  }

  function record(category, metadata = {}) {
    if (!Object.hasOwn(BLE_DIAGNOSTIC_CATEGORIES, category)) return false;
    counters[category] = Math.min(MAX_COUNTER, counters[category] + 1);
    totalEvents = Math.min(MAX_COUNTER, totalEvents + 1);
    const eventTime = endedAt === null ? now() : Math.min(now(), endedAt);
    const event = {
      offsetMs: Math.max(0, eventTime - startedAt),
      category,
      ...sanitizeMetadata(metadata)
    };
    lastByCategory[category] = event;
    events.push(event);
    if (events.length > eventLimit) events.splice(0, events.length - eventLimit);
    return true;
  }

  function finish() {
    if (endedAt === null) endedAt = Math.max(startedAt, now());
    return snapshot();
  }

  function snapshot() {
    const currentTime = endedAt === null ? now() : endedAt;
    return {
      startedAt,
      endedAt,
      durationMs: Math.max(0, currentTime - startedAt),
      totalEvents,
      counters: { ...counters },
      lastByCategory: Object.fromEntries(Object.entries(lastByCategory).map(([category, event]) => [category, { ...event }])),
      events: events.map(event => ({ ...event }))
    };
  }

  return { reset, record, finish, snapshot };
}

export function formatBleDiagnosticSnapshot(snapshot = {}) {
  const counters = snapshot.counters || {};
  const lines = [
    `Diagnostic BLE : durée de session ${Math.round((snapshot.durationMs || 0) / 1000)} s · ${snapshot.totalEvents || 0} événement(s)`
  ];
  for (const [category, label] of Object.entries(BLE_DIAGNOSTIC_CATEGORIES)) {
    lines.push(`  ${label} : ${Number.isSafeInteger(counters[category]) ? counters[category] : 0}`);
  }
  const latest = snapshot.lastByCategory && typeof snapshot.lastByCategory === 'object'
    ? Object.values(snapshot.lastByCategory) : [];
  lines.push(`  Dernier événement par catégorie : ${latest.length}`);
  for (const event of latest) {
    const details = [
      event.type === undefined ? null : `type 0x${event.type.toString(16).padStart(2, '0')}`,
      event.length === undefined ? null : `${event.length} octets`,
      event.reason,
      event.sequence === undefined ? null : `séquence ${event.sequence}`,
      event.chunkIndex === undefined ? null : `fragment ${event.chunkIndex}`,
      event.expectedKind,
      event.timeoutMs === undefined ? null : `${event.timeoutMs} ms`,
      event.elapsedMs === undefined ? null : `durée ${event.elapsedMs} ms`,
      event.channel === 'telemetry' ? 'canal télémétrie' : event.channel === 'command' ? 'canal commande' : null,
      event.notify === undefined ? null : `notify ${event.notify ? 'oui' : 'non'}`,
      event.indicate === undefined ? null : `indicate ${event.indicate ? 'oui' : 'non'}`,
      event.gattConnected === undefined ? null : `GATT connecté ${event.gattConnected ? 'oui' : 'non'}`,
      event.listenerAttached === undefined ? null : `écouteur ${event.listenerAttached ? 'installé' : 'absent'}`,
      event.errorName,
      event.operation,
      event.register === undefined ? null : `registre ${event.register}`,
      event.stage ? `étape ${event.stage}` : null
    ].filter(Boolean);
    lines.push(`  +${Math.round((event.offsetMs || 0) / 1000)} s · ${BLE_DIAGNOSTIC_CATEGORIES[event.category] || 'Événement'}${details.length ? ' · ' + details.join(' · ') : ''}`);
  }
  return lines.join('\n');
}
