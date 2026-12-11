import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAiDiagnosticSnapshot,
  buildAiDiagnosticExport,
  calculateDiagnosticDeltaHA,
  formatAiDiagnosticMarkdown,
  sanitizeAiDiagnosticText
} from '../js/modules/ai-diagnostic-export.js';

test('le snapshot distingue les jeux de données et conserve les zéros et valeurs absentes', () => {
  const history = [{ t: 1000, st: 0, sh: null, boost: false }];
  const snapshot = buildAiDiagnosticSnapshot({
    generatedAt: '2026-12-09T18:00:00.000Z',
    app: { version: '24' },
    history,
    liveSamples: [{ t: 2000, te: 0, he: null }],
    stateTelemetry: [{ t: 3000, rawSpeed: 0 }],
    sourceArchives: [{ id: 'a'.repeat(64), fileName: 'source.csv' }]
  });
  assert.equal(snapshot.schema, 'vmi2-ai-diagnostic');
  assert.equal(snapshot.schemaVersion, 1);
  assert.equal(snapshot.inventory.history.count, 1);
  assert.equal(snapshot.inventory.history.firstTimestamp, 1000);
  assert.equal(snapshot.datasets.history[0].st, 0);
  assert.equal(snapshot.datasets.history[0].sh, null);
  assert.equal(snapshot.datasets.history[0].boost, false);
  assert.equal(snapshot.datasets.liveSamples[0].te, 0);
  assert.equal(snapshot.datasets.liveSamples[0].he, null);
  assert.equal(snapshot.inventory.stateTelemetry.count, 1);
  assert.equal(snapshot.datasets.sourceArchives.length, 1);
  assert.deepEqual(history, [{ t: 1000, st: 0, sh: null, boost: false }]);
});

test('les contenus originaux des archives ne sont présents que lorsqu’ils sont fournis après opt-in', () => {
  const metadataOnly = buildAiDiagnosticSnapshot({
    sourceArchives: [{ id: 'b'.repeat(64), fileName: 'source.csv' }]
  });
  assert.equal(metadataOnly.inventory.sourceArchives.includedOriginalContents, 0);
  assert.deepEqual(metadataOnly.datasets.sourceArchiveContents, []);

  const withOriginal = buildAiDiagnosticSnapshot({
    sourceArchives: [{ id: 'b'.repeat(64), fileName: 'source.csv' }],
    sourceArchiveContents: [{ fileName: 'source.csv', contentBase64: 'YWJj' }]
  });
  assert.equal(withOriginal.inventory.sourceArchives.includedOriginalContents, 1);
  assert.equal(withOriginal.datasets.sourceArchiveContents[0].contentBase64, 'YWJj');
});

test('les identifiants matériels connus et longues suites hexadécimales sont filtrés', () => {
  const snapshot = buildAiDiagnosticSnapshot({
    diagnostic: {
      logs: ['Connexion à AA:BB:CC:DD:EE:FF', 'Trame 01 02 03 04 05 06 07 08 09 0A', 'BLE 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08'],
      technicalState: { rawFrame: 'A5 5A 01 02 03', stateFrame: [165, 90, 1, 2, 3], payload: 'A5 5A 01 02 03' },
      currentMeasurements: { salon: { temperature: 0, relativeHumidity: null, fresh: true } }
    },
    connection: { deviceId: 'private-device', deviceName: 'Maison VMI-Atelier', status: 'Connecté à Maison VMI-Atelier', bleState: 'Connecté à Maison VMI-Atelier' }
  });
  const serialized = JSON.stringify(snapshot);
  assert.doesNotMatch(serialized, /AA:BB:CC:DD:EE:FF|private-device|Maison VMI-Atelier|01 02 03 04 05 06 07 08 09 0A|0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08/);
  assert.match(serialized, /adresse matérielle masquée/);
  assert.match(serialized, /payload hexadécimal masqué/);
  assert.doesNotMatch(serialized, /rawFrame|stateFrame|A5 5A 01 02 03/);
  assert.equal(sanitizeAiDiagnosticText('Adresse AA-BB-CC-DD-EE-FF'), 'Adresse [adresse matérielle masquée]');
  assert.equal(snapshot.connection.deviceId, undefined);
  assert.equal(snapshot.connection.status, undefined);
  assert.equal(snapshot.connection.deviceName, undefined);
  assert.equal(snapshot.connection.bleState, null);
  assert.equal(snapshot.diagnostic.currentMeasurements.salon.temperature, 0);
  assert.equal(snapshot.diagnostic.currentMeasurements.salon.relativeHumidity, null);
  assert.match(formatAiDiagnosticMarkdown(snapshot), /diagnostic.currentMeasurements/);
});

test('le Markdown rappelle les conventions ΔHA et la séparation sauvegarde/export', () => {
  const snapshot = buildAiDiagnosticSnapshot({
    app: { version: '24' },
    connection: { connected: true },
    history: [{ t: 1000 }]
  });
  const markdown = formatAiDiagnosticMarkdown(snapshot);
  assert.match(markdown, /ΔHA = HA intérieure − HA air entrant/);
  assert.match(markdown, /L’historique normalisé n’est pas une copie exhaustive/);
  assert.match(markdown, /ne peut pas être restauré comme une sauvegarde VMI/);
});


test('les quatre exports sont autonomes et projettent le même snapshot sans recalcul métier', () => {
  const snapshot = buildAiDiagnosticSnapshot({
    app: { version: '24' },
    environment: { online: true },
    connection: { connected: true, status: 'Connecté à Maison VMI-Atelier', bleState: 'connected' },
    history: [{ t: 1000, st: 20, sh: 50, te: 10, he: 60, vmiModeRaw: 2 }],
    liveSamples: [{ t: 2000, te: 0 }],
    stateTelemetry: [{ t: 3000, rawSpeed: 0 }],
    sourceArchives: [{ id: 'c'.repeat(64), fileName: 'source.csv' }],
    dataQuality: { storedCount: 1, eligibleCount: 1, knownAnalysisExclusions: { count: 2, archives: [] }, quality: { completeHygrometricRecords: 1 } },
    scientific: {
      period: { period: '7d' },
      analysisContext: { hygrometricDiagnosis: { status: 'analysis-available' }, speedLevels: { groups: [{ v: 2 }] } },
      assistantSummary: { recommendations: [] }
    },
    diagnostic: {
      technicalState: { status: 'fresh' },
      ble: { totalEvents: 1 },
      gatt: { frame: { header: [165, 182] }, crc: { feedbackXor: 1, finalXor: 19 }, services: [{ uuid: 'service-uuid' }], notificationEvents: [{ category: 'gatt_notifications_ready' }] },
      registerObservations: { register24: { rawValue: 1 }, register25: { boost: false }, register26: { remainingDays: 0 } },
      liveCapture: { active: false },
      storage: { sourceArchiveIndexLoaded: true },
      historySync: { integrityGap: false, announcedTotalRows: 10, collectedRows: 10 },
      backfill: { outcome: 'complete' },
      metadata: { lastSync: 1000 },
      currentMeasurements: { salon: { temperature: 20 } },
      analysis: { speedAnalysis: 'Comparaison descriptive' },
      errors: ['erreur de test'],
      logs: ['journal de test']
    }
  });

  const full = buildAiDiagnosticExport(snapshot, 'full');
  const technical = buildAiDiagnosticExport(snapshot, 'technical');
  const reliability = buildAiDiagnosticExport(snapshot, 'reliability');
  const scientific = buildAiDiagnosticExport(snapshot, 'scientific');

  assert.equal(full.diagnosticType, 'full');
  assert.doesNotMatch(JSON.stringify(full.connection), /Maison VMI-Atelier/);
  assert.equal(technical.diagnosticType, 'technical');
  assert.equal(technical.diagnostic.technicalState.status, 'fresh');
  assert.equal(technical.diagnostic.ble.totalEvents, 1);
  assert.equal(technical.diagnostic.gatt.services[0].uuid, 'service-uuid');
  assert.equal(technical.diagnostic.gatt.crc.finalXor, 19);
  assert.equal(technical.diagnostic.registerObservations.register26.remainingDays, 0);
  assert.equal(technical.datasets, undefined);
  assert.equal(technical.scientific, undefined);

  assert.equal(reliability.diagnosticType, 'reliability');
  assert.equal(reliability.dataQuality.quality.completeHygrometricRecords, 1);
  assert.equal(reliability.dataQuality.knownAnalysisExclusions.count, 2);
  assert.equal(reliability.synchronization.historySync.announcedTotalRows, 10);
  assert.equal(reliability.synchronization.backfill.outcome, 'complete');
  assert.equal(reliability.datasets.history.length, 1);
  assert.equal(reliability.datasets.sourceArchives.length, 1);
  assert.equal(reliability.diagnostic, undefined);

  assert.equal(scientific.diagnosticType, 'scientific');
  assert.equal(scientific.scientific.analysisContext.speedLevels.groups[0].v, 2);
  assert.equal(scientific.diagnostic.currentMeasurements.salon.temperature, 20);
  assert.equal(scientific.datasets.history[0].vmiModeRaw, 2);
  assert.equal(scientific.datasets.liveSamples.length, 1);
  assert.equal(scientific.datasets.stateTelemetry.length, 1);
  assert.equal(scientific.diagnostic.ble, undefined);
  assert.equal(scientific.formulaMetadata.deltaHA.expression, 'HA intérieure − HA air entrant');
  assert.equal(scientific.formulaMetadata.psychrometry.method, 'Magnus');
  assert.equal(scientific.formulaMetadata.fanEnergy.referencePoints.length, 5);
  assert.match(formatAiDiagnosticMarkdown(scientific), /Diagnostic scientifique et analytique VMI2/);

  assert.equal(snapshot.datasets.history[0].st, 20);
  assert.equal(snapshot.datasets.history[0].sh, 50);
  assert.equal(buildAiDiagnosticExport(snapshot, 'unknown').diagnosticType, 'full');
});


test('ΔHA respecte HA intérieure moins HA air entrant et préserve les valeurs manquantes', () => {
  assert.equal(calculateDiagnosticDeltaHA(12, 9), 3);
  assert.equal(calculateDiagnosticDeltaHA(9, 12), -3);
  assert.equal(calculateDiagnosticDeltaHA(0, 0), 0);
  assert.equal(calculateDiagnosticDeltaHA(null, 0), null);
  assert.equal(calculateDiagnosticDeltaHA(0, undefined), null);
});


test('la projection snapshot → quatre rapports conserve les contrats, les résultats métier et masque le nom Bluetooth', () => {
  const bluetoothName = 'VMI Maison - Atelier';
  const precomputedAnalysis = {
    calculationId: 'analysis-context-already-built-2026-12-11',
    hygrometricDiagnosis: { deltaHA: 7.25, conclusion: 'air entrant plus sec' },
    energy: { estimatedDailyWh: 123.45 },
    speedLevels: { groups: [{ speed: 2, sampleCount: 17 }] }
  };
  const snapshot = buildAiDiagnosticSnapshot({
    generatedAt: '2026-12-11T12:00:00.000Z',
    app: { name: 'VMI Purevent', version: '24' },
    environment: { online: true },
    connection: {
      available: true,
      connected: true,
      deviceName: bluetoothName,
      status: 'Connecté à ' + bluetoothName,
      bleState: 'connected'
    },
    history: [{ t: 1000, te: 99, he: 1 }],
    liveSamples: [{ t: 2000, te: 98 }],
    stateTelemetry: [{ t: 3000, rawSpeed: 2 }],
    sourceArchives: [{ id: 'd'.repeat(64), fileName: 'historique.csv' }],
    dataQuality: { quality: { completeHygrometricRecords: 42 }, knownAnalysisExclusions: { count: 3 } },
    scientific: {
      period: { period: '7d' },
      analysisContext: precomputedAnalysis,
      assistantSummary: { recommendations: [{ id: 'recommendation-precomputed' }] }
    },
    diagnostic: {
      technicalState: { status: 'fresh' },
      ble: { totalEvents: 12 },
      gatt: { services: [{ uuid: 'service-uuid' }], crc: { finalXor: 19 } },
      registerObservations: { register24: { rawValue: 1 }, register25: { boost: false }, register26: { remainingDays: 0 } },
      liveCapture: { active: false },
      storage: { sourceArchiveIndexLoaded: true },
      historySync: { integrityGap: false },
      backfill: { outcome: 'complete' },
      metadata: { lastSync: 1000 },
      currentMeasurements: { salon: { temperature: 20, relativeHumidity: 50 } },
      analysis: { speedAnalysis: 'résultat métier pré-calculé' },
      errors: [],
      logs: ['Connexion à [nom appareil masqué]'],
      commandStatus: 'aucune commande automatique'
    }
  });

  const reports = {
    full: buildAiDiagnosticExport(snapshot, 'full'),
    technical: buildAiDiagnosticExport(snapshot, 'technical'),
    reliability: buildAiDiagnosticExport(snapshot, 'reliability'),
    scientific: buildAiDiagnosticExport(snapshot, 'scientific')
  };

  const expectedTopLevelKeys = {
    full: ['schema', 'schemaVersion', 'diagnosticType', 'generatedAt', 'app', 'environment', 'connection', 'inventory', 'dataQuality', 'scientific', 'formulaMetadata', 'datasets', 'diagnostic', 'conventions', 'privacy'],
    technical: ['schema', 'schemaVersion', 'diagnosticType', 'generatedAt', 'app', 'environment', 'connection', 'inventory', 'diagnostic', 'formulaMetadata', 'conventions', 'privacy', 'limitations'],
    reliability: ['schema', 'schemaVersion', 'diagnosticType', 'generatedAt', 'app', 'inventory', 'dataQuality', 'synchronization', 'sourceArchiveFailures', 'datasets', 'formulaMetadata', 'conventions', 'privacy', 'limitations'],
    scientific: ['schema', 'schemaVersion', 'diagnosticType', 'generatedAt', 'app', 'inventory', 'dataQuality', 'scientific', 'diagnostic', 'datasets', 'formulaMetadata', 'conventions', 'privacy', 'limitations']
  };

  for (const [type, report] of Object.entries(reports)) {
    assert.equal(report.diagnosticType, type);
    for (const key of expectedTopLevelKeys[type]) {
      assert.ok(Object.hasOwn(report, key), type + ' : clé attendue "' + key + '" absente');
    }
    const serialized = JSON.stringify(report);
    assert.doesNotMatch(serialized, new RegExp(bluetoothName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  assert.equal(reports.full.datasets.history.length, 1);
  assert.equal(reports.technical.diagnostic.technicalState.status, 'fresh');
  assert.equal(reports.technical.diagnostic.gatt.crc.finalXor, 19);
  assert.equal(reports.reliability.dataQuality.quality.completeHygrometricRecords, 42);
  assert.equal(reports.reliability.synchronization.historySync.integrityGap, false);
  assert.deepEqual(reports.scientific.scientific.analysisContext, precomputedAnalysis);
  assert.equal(reports.scientific.diagnostic.analysis.speedAnalysis, 'résultat métier pré-calculé');
  assert.equal(reports.scientific.datasets.history[0].te, 99);
  assert.equal(reports.scientific.formulaMetadata.psychrometry.method, 'Magnus');
});
