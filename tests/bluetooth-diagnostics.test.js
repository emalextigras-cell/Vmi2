import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BLE_DIAGNOSTIC_CATEGORIES,
  createBleDiagnosticTracker,
  formatBleDiagnosticSnapshot
} from '../js/modules/bluetooth-diagnostics.js';

test('compte les catégories connues et remet à zéro chaque nouvelle session', () => {
  let now = 1000;
  const tracker = createBleDiagnosticTracker({ now: () => now });
  tracker.record('notification_missing_header', { length: 4 });
  now = 2500;
  tracker.record('response_timeout', { expectedKind: 'state', timeoutMs: 5000 });

  let snapshot = tracker.snapshot();
  assert.equal(snapshot.totalEvents, 2);
  assert.equal(snapshot.durationMs, 1500);
  assert.equal(snapshot.counters.notification_missing_header, 1);
  assert.equal(snapshot.counters.response_timeout, 1);
  assert.equal(snapshot.events[1].offsetMs, 1500);

  now = 9000;
  tracker.reset();
  snapshot = tracker.snapshot();
  assert.equal(snapshot.totalEvents, 0);
  assert.equal(snapshot.durationMs, 0);
  assert.equal(snapshot.events.length, 0);
  assert.ok(Object.values(snapshot.counters).every(value => value === 0));
});

test('fige la durée du diagnostic à la fin de session', () => {
  let now = 1000;
  const tracker = createBleDiagnosticTracker({ now: () => now });
  tracker.record('gatt_notifications_start', { channel: 'telemetry' });
  now = 3500;
  const ended = tracker.finish();

  assert.equal(ended.durationMs, 2500);
  assert.equal(ended.endedAt, 3500);

  now = 9000;
  tracker.record('gatt_notifications_error', { stage: 'notifications.telemetry' });
  const snapshot = tracker.snapshot();
  assert.equal(snapshot.durationMs, 2500, 'la durée ne doit plus évoluer après la fermeture');
  assert.equal(snapshot.endedAt, 3500);
  assert.equal(snapshot.events.at(-1).offsetMs, 2500, 'un événement tardif ne dépasse pas la durée figée');
  assert.equal(tracker.finish().durationMs, 2500, 'finish est idempotent');

  now = 12000;
  tracker.reset();
  assert.equal(tracker.snapshot().durationMs, 0);
  assert.equal(tracker.snapshot().endedAt, null);
});

test('conserve les métadonnées d’un blocage GATT survenu après la fin de session', () => {
  let now = 1000;
  const tracker = createBleDiagnosticTracker({ now: () => now });

  tracker.record('gatt_notifications_start', { channel: 'telemetry' });
  now = 3500;
  const ended = tracker.finish();
  assert.equal(ended.durationMs, 2500);

  now = 46000;
  tracker.record('gatt_setup_stalled', {
    timeoutMs: 45000,
    elapsedMs: 45000,
    stage: 'notifications.telemetry'
  });

  const snapshot = tracker.snapshot();
  const event = snapshot.lastByCategory.gatt_setup_stalled;

  assert.equal(snapshot.durationMs, 2500, 'la durée de session reste figée');
  assert.equal(snapshot.endedAt, 3500);
  assert.equal(event.offsetMs, 2500, 'offsetMs est plafonné à la durée de session');
  assert.equal(event.elapsedMs, 45000, 'le délai réel du blocage reste conservé');
  assert.equal(event.timeoutMs, 45000, 'le seuil de timeout reste conservé');
  assert.equal(event.stage, 'notifications.telemetry', 'l’étape GATT reste conservée');
  assert.equal(snapshot.events.at(-1).offsetMs, 2500);
});

test('diagnostique une opération GATT bloquée sans exposer de donnée sensible', () => {
  const tracker = createBleDiagnosticTracker({ now: () => 46000 });
  tracker.record('gatt_setup_stalled', {
    timeoutMs: 45000,
    elapsedMs: 45000,
    stage: 'notifications.telemetry',
    deviceId: 'private-device-id'
  });
  const snapshot = tracker.snapshot();

  assert.equal(snapshot.counters.gatt_setup_stalled, 1);
  assert.equal(snapshot.lastByCategory.gatt_setup_stalled.timeoutMs, 45000);
  assert.equal(snapshot.lastByCategory.gatt_setup_stalled.elapsedMs, 45000);
  assert.equal(snapshot.lastByCategory.gatt_setup_stalled.stage, 'notifications.telemetry');
  assert.doesNotMatch(JSON.stringify(snapshot), /private-device-id|deviceId/);
  assert.match(formatBleDiagnosticSnapshot(snapshot), /Opérations GATT bloquées : 1/);
  assert.match(formatBleDiagnosticSnapshot(snapshot), /45000 ms/);
});

test('ignore les catégories inconnues et borne le journal circulaire', () => {
  let now = 0;
  const tracker = createBleDiagnosticTracker({ now: () => now++, maxEvents: 2 });
  assert.equal(tracker.record('not-a-category'), false);
  tracker.record('history_gap', { sequence: 10, chunkIndex: 20 });
  tracker.record('history_gap', { sequence: 11, chunkIndex: 30 });
  tracker.record('history_gap', { sequence: 12, chunkIndex: 40 });
  const snapshot = tracker.snapshot();

  assert.equal(snapshot.counters.history_gap, 3);
  assert.equal(snapshot.totalEvents, 3);
  assert.equal(snapshot.events.length, 2);
  assert.deepEqual(snapshot.events.map(event => event.sequence), [11, 12]);
});

test('garde le dernier événement de chaque catégorie même après rotation du journal', () => {
  const tracker = createBleDiagnosticTracker({ maxEvents: 1 });
  tracker.record('response_timeout', { expectedKind: 'state', timeoutMs: 5000 });
  tracker.record('history_gap', { sequence: 12, chunkIndex: 30 });
  const snapshot = tracker.snapshot();

  assert.equal(snapshot.events.length, 1);
  assert.equal(snapshot.lastByCategory.response_timeout.expectedKind, 'state');
  assert.equal(snapshot.lastByCategory.history_gap.sequence, 12);
});

test('ne conserve ni octets bruts, ni payload, ni mesures, ni identifiant de périphérique', () => {
  const tracker = createBleDiagnosticTracker();
  tracker.record('notification_missing_header', {
    length: 178,
    bytes: [0x41, 0x42],
    payload: 'date;temperature;humidity',
    temperature: 21.5,
    humidity: 55,
    deviceId: 'private-device-id',
    reason: 'checksum'
  });
  const serialized = JSON.stringify(tracker.snapshot());
  assert.match(serialized, /178/);
  assert.doesNotMatch(serialized, /bytes|payload|temperature|humidity|private-device-id|41,66/);
  assert.equal(Object.keys(BLE_DIAGNOSTIC_CATEGORIES).length, Object.keys(tracker.snapshot().counters).length);
});

test('formate un résumé lisible sans exposer de payload', () => {
  const tracker = createBleDiagnosticTracker({ now: () => 1000 });
  tracker.record('frame_invalid_checksum', { type: 0x30, length: 116, reason: 'checksum' });
  tracker.record('gatt_write_error', { errorName: 'NotSupportedError', stage: 'gatt.write', operation: 'register-read', register: 3 });
  const output = formatBleDiagnosticSnapshot(tracker.snapshot());
  assert.match(output, /XOR invalides : 1/);
  assert.match(output, /type 0x30/);
  assert.match(output, /116 octets/);
  assert.match(output, /NotSupportedError/);
  assert.match(output, /étape gatt.write/);
  assert.doesNotMatch(output, /payload|A5 B6/);
});


test('compte et formate les erreurs, timeouts et interruptions d’écriture GATT', () => {
  const tracker = createBleDiagnosticTracker({ now: () => 1000 });
  tracker.record('gatt_write_error', {
    errorName: 'NotSupportedError',
    stage: 'gatt.write',
    operation: 'register-read',
    register: 3,
    message: 'must not be retained'
  });
  tracker.record('gatt_write_timeout', {
    errorName: 'Error',
    stage: 'gatt.write',
    operation: 'history-transfer',
    timeoutMs: 5000
  });
  tracker.record('gatt_write_interrupted', { stage: 'gatt.write' });

  const snapshot = tracker.snapshot();
  assert.equal(snapshot.counters.gatt_write_error, 1);
  assert.equal(snapshot.counters.gatt_write_timeout, 1);
  assert.equal(snapshot.counters.gatt_write_interrupted, 1);
  assert.equal(snapshot.lastByCategory.gatt_write_error.register, 3);
  assert.equal(snapshot.lastByCategory.gatt_write_error.operation, 'register-read');
  assert.doesNotMatch(JSON.stringify(snapshot), /must not be retained|message/);

  const output = formatBleDiagnosticSnapshot(snapshot);
  assert.match(output, /Erreurs d’écriture GATT : 1/);
  assert.match(output, /NotSupportedError/);
  assert.match(output, /register-read/);
  assert.match(output, /registre 3/);
  assert.match(output, /Timeouts d’écriture GATT : 1/);
  assert.match(output, /Écritures GATT interrompues : 1/);
  assert.ok(output.split(String.fromCharCode(10)).length > 5);
  assert.equal(output.includes(String.fromCharCode(92) + 'n'), false);
});


test('conserve les métadonnées autorisées d’activation des notifications sans identifiant', () => {
  const tracker = createBleDiagnosticTracker({ now: () => 1000 });
  tracker.record('gatt_notifications_start', {
    stage: 'notifications.telemetry',
    channel: 'telemetry',
    notify: true,
    indicate: false,
    gattConnected: true,
    listenerAttached: true,
    deviceId: 'private-device-id'
  });
  tracker.record('gatt_notifications_ready', {
    stage: 'notifications.telemetry',
    channel: 'telemetry',
    notify: true,
    indicate: false,
    gattConnected: true,
    listenerAttached: true,
    elapsedMs: 125
  });

  const snapshot = tracker.snapshot();
  assert.equal(snapshot.counters.gatt_notifications_start, 1);
  assert.equal(snapshot.counters.gatt_notifications_ready, 1);
  assert.equal(snapshot.lastByCategory.gatt_notifications_start.notify, true);
  assert.equal(snapshot.lastByCategory.gatt_notifications_start.indicate, false);
  assert.equal(snapshot.lastByCategory.gatt_notifications_ready.elapsedMs, 125);
  assert.doesNotMatch(JSON.stringify(snapshot), /private-device-id|deviceId/);

  const output = formatBleDiagnosticSnapshot(snapshot);
  assert.match(output, /Débuts d’activation des notifications : 1/);
  assert.match(output, /Notifications activées : 1/);
  assert.match(output, /canal télémétrie/);
  assert.match(output, /notify oui/);
  assert.match(output, /indicate non/);
  assert.match(output, /durée 125 ms/);
});
