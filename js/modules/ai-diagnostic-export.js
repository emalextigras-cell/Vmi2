const SENSITIVE_KEY_PATTERN = /(?:mac(?:address)?|device(?:id|address|name)|serial(?:number)?|password|token|secret|raw(?:Frame|Payload)|stateFrame|payload|frameBytes)/i;
const MAC_ADDRESS_PATTERN = /\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi;
const HEX_PAYLOAD_PATTERN = /\b(?:0x)?[0-9a-f]{2}(?:[\s,;:]+(?:0x)?[0-9a-f]{2}){7,}\b/gi;
const BLE_UI_STATES = new Set(['disconnected', 'connecting', 'connected', 'syncing', 'disconnecting', 'error']);

export const AI_DIAGNOSTIC_SCHEMA = 'vmi2-ai-diagnostic';
export const AI_DIAGNOSTIC_SCHEMA_VERSION = 1;

/**
 * Calcule le delta d'humidité absolue selon la convention VMI2 obligatoire.
 * @param {number|null|undefined} indoorAbsoluteHumidity HA intérieure en g/m³.
 * @param {number|null|undefined} incomingAbsoluteHumidity HA air entrant en g/m³.
 * @returns {number|null} HA intérieure − HA air entrant, ou null si une mesure manque.
 */
export function calculateDiagnosticDeltaHA(indoorAbsoluteHumidity, incomingAbsoluteHumidity) {
  return Number.isFinite(indoorAbsoluteHumidity) && Number.isFinite(incomingAbsoluteHumidity)
    ? indoorAbsoluteHumidity - incomingAbsoluteHumidity
    : null;
}

/** Filtre les identifiants matériels et les longues suites d'octets des journaux. */
export function sanitizeAiDiagnosticText(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(MAC_ADDRESS_PATTERN, '[adresse matérielle masquée]')
    .replace(HEX_PAYLOAD_PATTERN, '[payload hexadécimal masqué]');
}

function cloneSafe(value, depth = 0) {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'string') return sanitizeAiDiagnosticText(value);
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'object' || depth > 12) return null;
  if (Array.isArray(value)) return value.map(item => cloneSafe(item, depth + 1));
  const result = {};
  for (const [key, entry] of Object.entries(value)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) continue;
    if (typeof entry === 'function' || entry === undefined) continue;
    result[key] = cloneSafe(entry, depth + 1);
  }
  return result;
}

function timestampBounds(records) {
  let first = null, last = null;
  for (const record of records) {
    const value = record?.t;
    if (typeof value !== 'number' || !Number.isFinite(value) ||
        !Number.isFinite(new Date(value).getTime())) continue;
    first = first === null ? value : Math.min(first, value);
    last = last === null ? value : Math.max(last, value);
  }
  return { first, last };
}

/**
 * Construit un export analytique autonome, distinct des formats de sauvegarde restaurables.
 * Les tableaux sont copiés ; les données d'origine ne sont jamais modifiées.
 */
export function buildAiDiagnosticSnapshot(input = {}) {
  const history = cloneSafe(Array.isArray(input.history) ? input.history : []);
  const liveSamples = cloneSafe(Array.isArray(input.liveSamples) ? input.liveSamples : []);
  const stateTelemetry = cloneSafe(Array.isArray(input.stateTelemetry) ? input.stateTelemetry : []);
  const sourceArchives = cloneSafe(Array.isArray(input.sourceArchives) ? input.sourceArchives : []);
  const sourceArchiveContents = cloneSafe(Array.isArray(input.sourceArchiveContents) ? input.sourceArchiveContents : []);
  const bounds = timestampBounds(history);
  const generatedAt = typeof input.generatedAt === 'string' && Number.isFinite(Date.parse(input.generatedAt))
    ? input.generatedAt : new Date().toISOString();
  const app = cloneSafe(input.app || {});
  const environment = cloneSafe(input.environment || {});
  const connectionInput = input.connection || {};
  const connection = {
    available: typeof connectionInput.available === 'boolean' ? connectionInput.available : null,
    connected: typeof connectionInput.connected === 'boolean' ? connectionInput.connected : null,
    bleState: typeof connectionInput.bleState === 'string' && BLE_UI_STATES.has(connectionInput.bleState) ? connectionInput.bleState : null,
    lastSeen: cloneSafe(connectionInput.lastSeen || {})
  };
  const diagnostic = cloneSafe(input.diagnostic || {});
  const scientific = cloneSafe(input.scientific || {});
  const archiveFailures = cloneSafe(Array.isArray(input.sourceArchiveFailures) ? input.sourceArchiveFailures : []);

  return {
    schema: AI_DIAGNOSTIC_SCHEMA,
    schemaVersion: AI_DIAGNOSTIC_SCHEMA_VERSION,
    diagnosticType: 'full',
    generatedAt,
    purpose: 'Analyse et dépannage VMI2 ; ce fichier ne constitue pas une sauvegarde restaurable.',
    app,
    environment,
    connection,
    inventory: {
      history: { count: history.length, firstTimestamp: bounds.first, lastTimestamp: bounds.last },
      liveSamples: { count: liveSamples.length },
      stateTelemetry: { count: stateTelemetry.length },
      sourceArchives: { count: sourceArchives.length, includedOriginalContents: sourceArchiveContents.length },
      sourceArchiveFailures: archiveFailures.length
    },
    dataQuality: cloneSafe(input.dataQuality ?? null),
    scientific,
    formulaMetadata: {
      psychrometry: {
        version: 1,
        method: 'Magnus',
        saturationVaporPressureHpa: '6.112 × exp(17.62 × T / (243.12 + T))',
        absoluteHumidityGm3: '216.7 × e / (T + 273.15)',
        dewPoint: 'Magnus, constants 17.62 and 243.12',
        implementation: 'js/modules/psychrometry.js'
      },
      deltaHA: {
        version: 1,
        expression: 'HA intérieure − HA air entrant',
        positive: 'air entrant plus sec',
        negative: 'air entrant plus humide'
      },
      fanEnergy: {
        version: 1,
        method: 'interpolation linéaire de la puissance ventilateur selon le débit',
        implementation: 'js/modules/energy-estimate.js',
        referencePoints: [
          { flowM3h: 50, powerW: 4 },
          { flowM3h: 125, powerW: 10 },
          { flowM3h: 200, powerW: 25 },
          { flowM3h: 245, powerW: 39 },
          { flowM3h: 350, powerW: 99 }
        ],
        limitation: 'Estimation ventilateur uniquement ; pression réelle non mesurée, aucune mesure électrique de l’installation complète.'
      }
    },
    datasets: {
      history,
      liveSamples,
      stateTelemetry,
      sourceArchives,
      sourceArchiveContents
    },
    sourceArchiveFailures: archiveFailures,
    diagnostic,
    conventions: {
      deltaHA: 'HA intérieure − HA air entrant ; positif = air entrant plus sec ; négatif = air entrant plus humide.',
      missingValues: 'Une donnée absente reste null ou absente ; elle ne doit jamais être interprétée comme zéro.',
      evidence: 'Distinguer mesures, calculs, estimations, hypothèses et recommandations.',
      operatingState: 'Vitesse, mode manuel, boost et vacances sont des informations distinctes.',
      controlPolicy: 'VMI2 reste consultatif ; aucune commande automatique de vitesse, boost ou vacances.'
    },
    privacy: {
      deviceIdentifiers: 'Les identifiants matériels connus des champs structurés et journaux sont exclus ou masqués ; le nom annoncé par le périphérique n’est jamais exporté hors des fichiers originaux explicitement inclus.',
      rawBlePayloads: 'Les suites hexadécimales longues des journaux sont masquées ; le snapshot BLE ne conserve que des métadonnées protocolaires.',
      originalArchives: sourceArchiveContents.length
        ? 'Les fichiers sources originaux ont été inclus après consentement explicite ; ils peuvent contenir des métadonnées propres à l’installation.'
        : 'Seules les métadonnées des archives sources sont incluses ; les fichiers originaux ne sont pas joints.'
    }
  };
}


const DIAGNOSTIC_EXPORT_TYPES = Object.freeze({
  full: 'Dossier complet',
  technical: 'Diagnostic technique de l’application',
  reliability: 'Diagnostic de fiabilité des données',
  scientific: 'Diagnostic scientifique et analytique'
});

/**
 * Projette un snapshot commun vers un export spécialisé.
 * Les rapports réutilisent les mêmes résultats normalisés ; aucun calcul métier n'est relancé.
 * @param {object} snapshot Snapshot complet construit une seule fois.
 * @param {'full'|'technical'|'reliability'|'scientific'} diagnosticType Type de rapport.
 * @returns {object} Dossier autonome correspondant au périmètre demandé.
 */
export function buildAiDiagnosticExport(snapshot = {}, diagnosticType = 'full') {
  const type = Object.hasOwn(DIAGNOSTIC_EXPORT_TYPES, diagnosticType) ? diagnosticType : 'full';
  const common = {
    schema: snapshot.schema || AI_DIAGNOSTIC_SCHEMA,
    schemaVersion: snapshot.schemaVersion ?? AI_DIAGNOSTIC_SCHEMA_VERSION,
    diagnosticType: type,
    generatedAt: snapshot.generatedAt ?? null,
    purpose: 'Diagnostic VMI2 spécialisé pour analyse ; ce fichier ne constitue pas une sauvegarde restaurable.',
    app: cloneSafe(snapshot.app || {}),
    inventory: cloneSafe(snapshot.inventory || {}),
    conventions: cloneSafe(snapshot.conventions || {}),
    formulaMetadata: cloneSafe(snapshot.formulaMetadata || {}),
    privacy: cloneSafe(snapshot.privacy || {})
  };

  if (type === 'full') return { ...cloneSafe(snapshot), ...common };

  if (type === 'technical') {
    const diagnostic = snapshot.diagnostic || {};
    return {
      ...common,
      environment: cloneSafe(snapshot.environment || {}),
      connection: cloneSafe(snapshot.connection || {}),
      diagnostic: {
        technicalState: cloneSafe(diagnostic.technicalState ?? null),
        ble: cloneSafe(diagnostic.ble ?? null),
        gatt: cloneSafe(diagnostic.gatt ?? null),
        registerObservations: cloneSafe(diagnostic.registerObservations ?? null),
        liveCapture: cloneSafe(diagnostic.liveCapture ?? null),
        storage: cloneSafe(diagnostic.storage ?? null),
        backfill: cloneSafe(diagnostic.backfill ?? null),
        historySync: cloneSafe(diagnostic.historySync ?? null),
        metadata: cloneSafe(diagnostic.metadata ?? null),
        errors: cloneSafe(diagnostic.errors ?? []),
        logs: cloneSafe(diagnostic.logs ?? []),
        commandStatus: cloneSafe(diagnostic.commandStatus ?? null)
      },
      limitations: [
        'Une connexion BLE active ne garantit pas à elle seule la réception complète ni la persistance de l’historique.',
        'Les commandes et états observés ne déclenchent aucune action automatique.'
      ]
    };
  }

  if (type === 'reliability') {
    return {
      ...common,
      dataQuality: cloneSafe(snapshot.dataQuality ?? null),
      synchronization: {
        historySync: cloneSafe(snapshot.diagnostic?.historySync ?? null),
        backfill: cloneSafe(snapshot.diagnostic?.backfill ?? null),
        metadata: cloneSafe(snapshot.diagnostic?.metadata ?? null)
      },
      sourceArchiveFailures: cloneSafe(snapshot.sourceArchiveFailures ?? []),
      datasets: {
        history: cloneSafe(snapshot.datasets?.history ?? []),
        liveSamples: cloneSafe(snapshot.datasets?.liveSamples ?? []),
        stateTelemetry: cloneSafe(snapshot.datasets?.stateTelemetry ?? []),
        sourceArchives: cloneSafe(snapshot.datasets?.sourceArchives ?? []),
        sourceArchiveContents: cloneSafe(snapshot.datasets?.sourceArchiveContents ?? [])
      },
      limitations: [
        'La qualité des données et leur couverture ne certifient pas l’étalonnage ni l’état physique des sondes.',
        'L’historique normalisé ne reproduit pas nécessairement toutes les colonnes du fichier source VMI+.',
        'Les fichiers originaux ne sont inclus qu’après consentement explicite et vérification SHA-256.'
      ]
    };
  }

  const diagnostic = snapshot.diagnostic || {};
  return {
    ...common,
    dataQuality: cloneSafe(snapshot.dataQuality ?? null),
    scientific: cloneSafe(snapshot.scientific || {}),
    diagnostic: {
      currentMeasurements: cloneSafe(diagnostic.currentMeasurements ?? null),
      analysis: cloneSafe(diagnostic.analysis ?? {})
    },
    datasets: {
      history: cloneSafe(snapshot.datasets?.history ?? []),
      liveSamples: cloneSafe(snapshot.datasets?.liveSamples ?? []),
      stateTelemetry: cloneSafe(snapshot.datasets?.stateTelemetry ?? [])
    },
    limitations: [
      'Les mesures, calculs, estimations, hypothèses et recommandations doivent rester distincts.',
      'Une association statistique ou une comparaison descriptive ne prouve pas une causalité.',
      'Une estimation énergétique du ventilateur n’est pas une mesure électrique de l’installation complète.',
      'ΔHA = HA intérieure − HA air entrant ; positif signifie que l’air entrant est plus sec.'
    ]
  };
}

/** Produit une synthèse Markdown lisible sans dupliquer les séries complètes du JSON. */
export function formatAiDiagnosticMarkdown(snapshot = {}) {
  const type = snapshot.diagnosticType || 'full';
  const labels = {
    full: 'Diagnostic complet VMI2',
    technical: 'Diagnostic technique de l’application VMI2',
    reliability: 'Diagnostic de fiabilité des données VMI2',
    scientific: 'Diagnostic scientifique et analytique VMI2'
  };
  const inventory = snapshot.inventory || {};
  const history = inventory.history || {};
  const live = inventory.liveSamples || {};
  const telemetry = inventory.stateTelemetry || {};
  const archives = inventory.sourceArchives || {};
  const formatTimestamp = value => Number.isFinite(value) ? new Date(value).toISOString() : 'non disponible';
  const lines = [
    '# ' + (labels[type] || labels.full) + ' — analyse IA',
    '',
    '- Généré le : ' + (snapshot.generatedAt || 'date inconnue'),
    '- Version de schéma : ' + (snapshot.schemaVersion ?? 'inconnue'),
    '- Application : ' + (snapshot.app?.version || 'version inconnue'),
    '- Type de diagnostic : ' + (labels[type] || labels.full),
    ''
  ];

  if (type === 'full' || type === 'technical') {
    lines.push(
      '- Navigateur : ' + (snapshot.environment?.userAgent || 'non renseigné'),
      '- Bluetooth : ' + (snapshot.connection?.connected ? 'connecté' : 'non connecté'),
      ''
    );
  }

  lines.push('## Inventaire', '');
  lines.push(
    '- Historique normalisé : ' + (history.count ?? 0) + ' relevé(s)',
    '- Période : ' + formatTimestamp(history.firstTimestamp) + ' → ' + formatTimestamp(history.lastTimestamp),
    '- Captures Bluetooth : ' + (live.count ?? 0),
    '- Transitions de télémétrie : ' + (telemetry.count ?? 0),
    '- Archives sources référencées : ' + (archives.count ?? 0),
    '- Fichiers originaux inclus : ' + (archives.includedOriginalContents ?? 0),
    '- Archives non exportées pour cause d’erreur : ' + (inventory.sourceArchiveFailures ?? 0),
    ''
  );

  if (type === 'technical') {
    const diagnostic = snapshot.diagnostic || {};
    lines.push(
      '## Diagnostic technique',
      '',
      '- État technique : ' + (diagnostic.technicalState?.statusLabel || diagnostic.technicalState?.status || 'non disponible'),
      '- IndexedDB disponible : ' + (diagnostic.storage?.indexedDbAvailable === true ? 'oui' : diagnostic.storage?.indexedDbAvailable === false ? 'non' : 'non renseigné'),
      '- Service Worker contrôlant la page : ' + (snapshot.environment?.serviceWorkerControlled ? 'oui' : 'non'),
      '- Événements BLE : ' + (diagnostic.ble?.totalEvents ?? 0),
      '- Services GATT décrits : ' + (diagnostic.gatt?.services?.length ?? 0),
      '- En-tête protocolaire : ' + (diagnostic.gatt?.frame?.header?.join(' ') || 'non disponible'),
      '- CRC : XOR de rétroaction ' + (diagnostic.gatt?.crc?.feedbackXor ?? 'non disponible') + ' · XOR final ' + (diagnostic.gatt?.crc?.finalXor ?? 'non disponible'),
      '- Événements d’activation des notifications : ' + (diagnostic.gatt?.notificationEvents?.length ?? 0),
      '- Écriture manuelle en attente : ' + (diagnostic.gatt?.writeQueue?.manualCommandPending ? 'oui' : 'non'),
      '- Registres observés documentés : ' + (['register24','register25','register26'].filter(key => diagnostic.registerObservations?.[key]).length),
      '- Capture live active : ' + (diagnostic.liveCapture?.active ? 'oui' : 'non'),
      '- Synchronisation historique active : ' + (diagnostic.historySync?.active ? 'oui' : 'non'),
      '- Intégrité de synchronisation signalée incomplète : ' + (diagnostic.historySync?.integrityGap ? 'oui' : 'non'),
      '- Erreurs applicatives exportées : ' + (diagnostic.errors?.length ?? 0),
      '- Lignes de journal exportées : ' + (diagnostic.logs?.length ?? 0),
      '',
      'Les états et événements décrivent la session observée. Une liaison active ne prouve pas à elle seule que toutes les données ont été reçues et persistées.',
      ''
    );
  } else if (type === 'reliability') {
    const quality = snapshot.dataQuality || {};
    lines.push(
      '## Qualité et provenance',
      '',
      '- Relevés stockés : ' + (quality.storedCount ?? 'non disponible'),
      '- Relevés admissibles à l’analyse : ' + (quality.eligibleCount ?? 'non disponible'),
      '- Relevés exclus : ' + (quality.excludedCount ?? 'non disponible'),
      '- Exclusions analytiques inter-archives connues : ' + (quality.knownAnalysisExclusions?.count ?? 0),
      '- Lacune de synchronisation historique signalée : ' + (snapshot.synchronization?.historySync?.integrityGap ? 'oui' : 'non ou non détectée'),
      '- Lignes annoncées / collectées : ' + (snapshot.synchronization?.historySync?.announcedTotalRows ?? 'non annoncé') + ' / ' + (snapshot.synchronization?.historySync?.collectedRows ?? 'non disponible'),
      '- Période admissible : ' + formatTimestamp(quality.periodStart) + ' → ' + formatTimestamp(quality.periodEnd),
      '- Messages de qualité : ' + (quality.qualityMessage?.text || 'non disponible'),
      '',
      'Les données absentes, invalides, suspectes, anciennes ou reconstruites doivent rester distinguées. La qualité et la couverture ne certifient pas l’étalonnage des sondes.',
      ''
    );
  } else if (type === 'scientific') {
    const scientific = snapshot.scientific || {};
    const context = scientific.analysisContext || {};
    const diagnosis = context.hygrometricDiagnosis || {};
    const speeds = context.speedLevels || {};
    const energy = context.fanEnergyEstimate || {};
    lines.push(
      '## Résultats scientifiques et analytiques',
      '',
      '- Période d’analyse : ' + (scientific.period?.periodLabel || scientific.period?.period || 'non disponible'),
      '- Statut du diagnostic hygrométrique : ' + (diagnosis.status || 'non disponible'),
      '- Statut de la comparaison des niveaux manuels : ' + (speeds.status || 'non disponible'),
      '- Statut de l’estimation énergétique du ventilateur : ' + (energy.status || 'non disponible'),
      '- Formule hygrométrique : ' + (snapshot.formulaMetadata?.psychrometry?.method || 'non documentée') + ' v' + (snapshot.formulaMetadata?.psychrometry?.version ?? '—'),
      '- Formule ΔHA : ' + (snapshot.formulaMetadata?.deltaHA?.expression || 'non documentée'),
      '- Formule énergétique : ' + (snapshot.formulaMetadata?.fanEnergy?.method || 'non documentée') + ' v' + (snapshot.formulaMetadata?.fanEnergy?.version ?? '—'),
      '- Résumé expert : ' + (scientific.assistantSummary?.overview || 'non disponible'),
      '',
      'Les résultats structurés sont dans scientific.analysisContext et scientific.assistantSummary. Les relevés normalisés sont dans datasets.history.',
      ''
    );
  } else {
    lines.push(
      '## Diagnostics réunis',
      '',
      '- diagnostic.currentMeasurements : dernières mesures reçues, avec horodatages, âge et indicateurs de validité.',
      '- diagnostic : état technique, Bluetooth, synchronisation, erreurs et résumés affichés.',
      '- dataQuality : qualité, couverture, exclusions et provenance.',
      '- scientific : résultats structurés des moteurs d’analyse et résumé expert.',
      ''
    );
  }

  lines.push(
    '## Convention hygrométrique obligatoire',
    '',
    '- ΔHA = HA intérieure − HA air entrant.',
    '- ΔHA positif : l’air entrant est plus sec.',
    '- ΔHA négatif : l’air entrant est plus humide.',
    '- Une valeur absente reste absente ; ne pas la remplacer par zéro.',
    '',
    '## Confidentialité et limites',
    '',
    '- Les identifiants matériels connus et le nom du périphérique ne sont pas exportés dans les champs techniques ni les journaux.',
    '- Les longues suites hexadécimales de payloads BLE sont masquées.',
    '- Les fichiers originaux explicitement inclus ne sont pas réécrits et peuvent contenir des informations propres à l’installation.',
    '- Cet export est destiné à l’analyse ; il ne peut pas être restauré comme une sauvegarde VMI.',
    '- Les diagnostics et recommandations restent consultatifs ; aucune commande VMI automatique n’est déclenchée.',
    ''
  );

  if (type === 'full' || type === 'reliability') {
    lines.push(
      '## Sources et jeux de données',
      '',
      '- datasets.history : historique normalisé conservé par l’application.',
      '- datasets.liveSamples : captures de mesures directes, séparées de l’historique.',
      '- datasets.stateTelemetry : transitions d’état et estimations associées.',
      '- datasets.sourceArchives : métadonnées et empreintes des fichiers sources.',
      '- datasets.sourceArchiveContents : fichiers originaux encodés en base64, uniquement après opt-in.',
      '',
      '> L’historique normalisé n’est pas une copie exhaustive des colonnes du fichier VMI+. Les fichiers sources originaux restent la référence pour vérifier les colonnes non mappées.',
      ''
    );
  } else if (type === 'scientific') {
    lines.push(
      '## Sources scientifiques',
      '',
      '- datasets.history : relevés normalisés utilisés pour l’analyse.',
      '- datasets.liveSamples : captures directes distinctes de l’historique.',
      '- datasets.stateTelemetry : transitions d’état disponibles pour contextualiser le fonctionnement.',
      '- scientific.analysisContext : résultats structurés des analyses hygrométriques, temporelles, de fonctionnement et énergétiques.',
      '- scientific.assistantSummary : constats, recommandations conditionnelles et limites.',
      ''
    );
  } else {
    lines.push(
      '## Périmètre technique',
      '',
      '- diagnostic.technicalState : état observé des registres et fraîcheur.',
      '- diagnostic.ble : compteurs et événements protocolaires filtrés.',
      '- diagnostic.historySync : état et intégrité du transfert historique.',
      '- diagnostic.errors et diagnostic.logs : erreurs et journaux filtrés.',
      ''
    );
  }

  lines.push('Fichier JSON associé : export VMI2 spécialisé, non restaurable.');
  return lines.join('\n') + '\n';
}
