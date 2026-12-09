/**
 * Export de diagnostic VMI2 destiné à une analyse humaine ou par IA.
 * Ce format est volontairement distinct des sauvegardes restaurables v1/v2/v3.
 * Il conserve les valeurs mesurées/calculées et leur provenance, sans données BLE brutes.
 */

const EXCLUDED_KEYS = /^(?:deviceId|deviceName|bluetoothAddress|macAddress|address|token|password|secret|contentBase64|content|blob|rawFrame|stateFrame|payload)$/i;
const MAX_DEPTH = 12;

function sanitizeValue(value, depth = 0, seen = new WeakSet()) {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'string') return value
    .replace(/(?:[0-9A-F]{2}[ :,-]+){3,}[0-9A-F]{2}/gi, '[séquence hexadécimale masquée]')
    .replace(/\b(?:[0-9A-F]{2}[:-]){5}[0-9A-F]{2}\b/gi, '[adresse Bluetooth masquée]');
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'bigint' || typeof value === 'function' || typeof value === 'symbol' || value === undefined) return undefined;
  if (depth >= MAX_DEPTH) return '[profondeur maximale atteinte]';
  if (typeof value !== 'object') return undefined;
  if (value instanceof Blob || value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return undefined;
  if (seen.has(value)) return '[référence circulaire]';
  seen.add(value);
  if (Array.isArray(value)) {
    const result = value.map(item => sanitizeValue(item, depth + 1, seen)).filter(item => item !== undefined);
    seen.delete(value);
    return result;
  }
  const result = {};
  for (const [key, item] of Object.entries(value)) {
    if (EXCLUDED_KEYS.test(key)) continue;
    const clean = sanitizeValue(item, depth + 1, seen);
    if (clean !== undefined) result[key] = clean;
  }
  seen.delete(value);
  return result;
}

function safeBrowserLabel(userAgent = '') {
  if (typeof userAgent !== 'string') return 'Non disponible';
  const match = userAgent.match(/(Edg|Chrome|CriOS|Firefox|FxiOS|Safari)\/([\d.]+)/i);
  if (!match) return 'Navigateur non identifié';
  const names = { Edg: 'Edge', Chrome: 'Chrome', CriOS: 'Chrome iOS', Firefox: 'Firefox', FxiOS: 'Firefox iOS', Safari: 'Safari' };
  return (names[match[1]] || match[1]) + ' ' + match[2].split('.')[0];
}

/**
 * Construit un dossier de diagnostic indépendant d'une sauvegarde restaurable.
 * @param {object} input Données explicites déjà détenues par l'application.
 * @returns {object} Dossier JSON versionné.
 */
export function buildAiDiagnosticExport(input = {}) {
  const exportedAt = typeof input.exportedAt === 'string' && Number.isFinite(Date.parse(input.exportedAt))
    ? input.exportedAt : new Date().toISOString();
  return {
    format: 'vmi2-ai-diagnostic',
    schemaVersion: 1,
    exportedAt,
    disclaimer: 'Export d’analyse non restaurable. Les absences restent nulles ou absentes ; les valeurs calculées et estimées doivent être distinguées des mesures.',
    application: {
      name: 'VMI2',
      version: input.appVersion ?? null,
      browser: safeBrowserLabel(input.userAgent),
      language: input.language ?? null,
      timeZone: input.timeZone ?? null,
      online: typeof input.online === 'boolean' ? input.online : null,
      serviceWorkerControlled: typeof input.serviceWorkerControlled === 'boolean' ? input.serviceWorkerControlled : null,
      webBluetoothAvailable: typeof input.webBluetoothAvailable === 'boolean' ? input.webBluetoothAvailable : null,
      spreadsheetLibraryLoaded: typeof input.spreadsheetLibraryLoaded === 'boolean' ? input.spreadsheetLibraryLoaded : null
    },
    connection: sanitizeValue(input.connection ?? {}),
    currentVmiState: sanitizeValue(input.currentVmiState ?? {}),
    lastReceivedAt: sanitizeValue(input.lastReceivedAt ?? {}),
    dataset: {
      history: sanitizeValue(input.history ?? []),
      historyCount: Array.isArray(input.history) ? input.history.length : 0,
      analyticallyEligibleCount: Number.isSafeInteger(input.analyticallyEligibleCount) ? input.analyticallyEligibleCount : null,
      liveSamples: sanitizeValue(input.liveSamples ?? []),
      liveSampleCount: Array.isArray(input.liveSamples) ? input.liveSamples.length : 0,
      stateTelemetry: sanitizeValue(input.stateTelemetry ?? []),
      stateTelemetryCount: Array.isArray(input.stateTelemetry) ? input.stateTelemetry.length : 0
    },
    dataQuality: sanitizeValue(input.dataQuality ?? null),
    analysis: sanitizeValue(input.analysis ?? null),
    sourceArchives: sanitizeValue(input.sourceArchives ?? []),
    bluetoothDiagnostics: sanitizeValue(input.bluetoothDiagnostics ?? null),
    transfer: sanitizeValue(input.transfer ?? null),
    applicationErrors: sanitizeValue(input.applicationErrors ?? []),
    applicationLog: sanitizeValue(input.applicationLog ?? [])
  };
}

/**
 * Produit un rapport Markdown synthétique à partir du même dossier JSON.
 * @param {object} diagnostic Dossier créé par buildAiDiagnosticExport().
 * @returns {string} Rapport Markdown.
 */
export function renderAiDiagnosticMarkdown(diagnostic) {
  const app = diagnostic?.application ?? {};
  const dataset = diagnostic?.dataset ?? {};
  const quality = diagnostic?.dataQuality ?? {};
  const analysis = diagnostic?.analysis ?? {};
  const archives = Array.isArray(diagnostic?.sourceArchives) ? diagnostic.sourceArchives : [];
  const lines = [
    '# Diagnostic VMI2 — analyse IA',
    '',
    '- Export : ' + (diagnostic?.exportedAt ?? 'inconnu'),
    '- Version du format : ' + (diagnostic?.schemaVersion ?? 'inconnue'),
    '- Application : ' + (app.version ?? 'version inconnue') + ' · ' + (app.browser ?? 'navigateur inconnu'),
    '- Fuseau : ' + (app.timeZone ?? 'inconnu'),
    '',
    '> Ce dossier n’est pas une sauvegarde restaurable. Les mesures, calculs, estimations et hypothèses doivent rester distincts.',
    '',
    '## État et connexion',
    '',
    '- Connexion Bluetooth : ' + (diagnostic?.connection?.connected === true ? 'active' : diagnostic?.connection?.connected === false ? 'inactive' : 'inconnue'),
    '- État VMI : ' + (diagnostic?.currentVmiState?.statusLabel ?? 'non disponible'),
    '',
    '## Données',
    '',
    '- Historique : ' + (dataset.historyCount ?? 0) + ' relevé(s)',
    '- Relevés analytiquement admissibles : ' + (dataset.analyticallyEligibleCount ?? 'non renseigné'),
    '- Captures Bluetooth : ' + (dataset.liveSampleCount ?? 0),
    '- Transitions télémétriques : ' + (dataset.stateTelemetryCount ?? 0),
    '- Archives sources : ' + archives.length + ' (métadonnées uniquement)',
    '',
    '## Qualité des données',
    '',
    '- Relevés contrôlés : ' + (quality.total ?? 'non calculé'),
    '- Paires hygrométriques complètes : ' + (quality.completeHygrometricRecords ?? 'non disponible'),
    '- Paires hygrométriques présentes : ' + (quality.presentHygrometricRecords ?? 'non disponible'),
    '- Couverture hygrométrique : ' + (Number.isFinite(quality.hygrometricCoveragePercent) ? quality.hygrometricCoveragePercent + ' %' : 'non disponible'),
    '',
    '## Périmètre d’analyse',
    '',
    '- Période : ' + (analysis.periodLabel ?? 'non renseignée'),
    '- Échantillons : ' + (analysis.sampleCount ?? 'non renseigné'),
    '- Convention obligatoire : ΔHA = HA intérieure − HA air entrant ; positif = air entrant plus sec.',
    '',
    '## Fichiers',
    '',
    '- Le JSON contient les données structurées et les métadonnées d’archives, pas les fichiers sources binaires.',
    '- Les identifiants Bluetooth, trames brutes et payloads BLE sont exclus.',
    '',
    '## Consignes d’analyse',
    '',
    '1. Séparer mesures directes, données normalisées, calculs, estimations et hypothèses.',
    '2. Ne jamais remplacer une valeur absente par zéro.',
    '3. Vérifier horodatages, provenance, couverture, doublons, exclusions et lacunes.',
    '4. Ne pas déduire une panne physique d’une anomalie isolée.',
    '5. VMI2 reste consultatif : aucune commande automatique de vitesse, boost ou vacances.'
  ];
  return lines.join('\n') + '\n';
}
