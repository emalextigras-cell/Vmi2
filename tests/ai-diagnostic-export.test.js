import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAiDiagnosticExport, renderAiDiagnosticMarkdown } from '../js/modules/ai-diagnostic-export.js';

test('exporte les données structurées sans modifier les tableaux sources', () => {
  const history = [{ t: 1000, st: 19.5, sh: 55, te: 8, he: 70, rk: '2026-12-09 10:00' }];
  const diagnostic = buildAiDiagnosticExport({
    appVersion: '24',
    userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Mobile Safari/537.36',
    history,
    liveSamples: [{ t: 2000, st: 19, sh: 54 }],
    stateTelemetry: [{ t: 2000, rawSpeed: 1 }],
    analyticallyEligibleCount: 1
  });
  assert.equal(diagnostic.format, 'vmi2-ai-diagnostic');
  assert.equal(diagnostic.schemaVersion, 1);
  assert.equal(diagnostic.dataset.history[0].st, 19.5);
  assert.equal(diagnostic.dataset.historyCount, 1);
  assert.equal(diagnostic.application.browser, 'Chrome 131');
  assert.equal(history.length, 1);
});

test('exclut les identifiants, trames et contenus binaires sensibles', () => {
  const diagnostic = buildAiDiagnosticExport({
    connection: { connected: true, bluetoothAddress: 'AA:BB:CC:DD:EE:FF', deviceName: 'VMI perso' },
    currentVmiState: { statusLabel: 'À jour', rawFrame: 'A5 B6', stateFrame: [0xA5] },
    sourceArchives: [{ fileName: 'capture.csv', sha256: 'abc', contentBase64: 'AAAA', blob: new Blob(['secret']) }],
    transfer: { payload: 'A5 B6' }
  });
  assert.deepEqual(diagnostic.connection, { connected: true });
  assert.deepEqual(diagnostic.currentVmiState, { statusLabel: 'À jour' });
  assert.deepEqual(diagnostic.sourceArchives, [{ fileName: 'capture.csv', sha256: 'abc' }]);
  assert.deepEqual(diagnostic.transfer, {});
  const masked = buildAiDiagnosticExport({ connection: { detail: 'Adresse AA:BB:CC:DD:EE:FF détectée' } });
  assert.match(masked.connection.detail, /adresse Bluetooth masquée/);
  assert.doesNotMatch(masked.connection.detail, /AA:BB:CC:DD:EE:FF/);
  const rawFrame = buildAiDiagnosticExport({ applicationLog: ['RX A5 B6 01 0A'] });
  assert.match(rawFrame.applicationLog[0], /séquence hexadécimale masquée/);
  assert.doesNotMatch(rawFrame.applicationLog[0], /A5 B6 01 0A/);
});

test('conserve les zéros et les valeurs absentes sans les transformer', () => {
  const diagnostic = buildAiDiagnosticExport({
    currentVmiState: { speed: 0, boost: false, missingValue: null }
  });
  assert.equal(diagnostic.currentVmiState.speed, 0);
  assert.equal(diagnostic.currentVmiState.boost, false);
  assert.equal(diagnostic.currentVmiState.missingValue, null);
});

test('génère un rapport Markdown qui rappelle la convention Delta HA et les limites', () => {
  const diagnostic = buildAiDiagnosticExport({
    application: {},
    analysis: { periodLabel: '7 derniers jours', sampleCount: 12 },
    dataset: { },
    dataQuality: { total: 12, completeHygrometricRecords: 11, usableHygrometricRecords: 10, hygrometricCoveragePercent: 91.7 }
  });
  const report = renderAiDiagnosticMarkdown(diagnostic);
  assert.match(report, /Diagnostic VMI2/);
  assert.match(report, /ΔHA = HA intérieure − HA air entrant/);
  assert.match(report, /pas une sauvegarde restaurable/);
  assert.match(report, /91.7 %/);
});
