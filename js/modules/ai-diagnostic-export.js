const SENSITIVE_KEY_PATTERN = /(?:mac(?:address)?|device(?:id|address|name)|serial(?:number)?|password|token|secret|raw(?:Frame|Payload)|stateFrame|payload|frameBytes)/i;
const MAC_ADDRESS_PATTERN = /\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi;
const HEX_PAYLOAD_PATTERN = /\b(?:0x)?[0-9a-f]{2}(?:[\s,;:]+(?:0x)?[0-9a-f]{2}){7,}\b/gi;

export const AI_DIAGNOSTIC_SCHEMA = 'vmi2-ai-diagnostic';
export const AI_DIAGNOSTIC_SCHEMA_VERSION = 1;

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
  const connection = cloneSafe(input.connection || {});
  const diagnostic = cloneSafe(input.diagnostic || {});
  const archiveFailures = cloneSafe(Array.isArray(input.sourceArchiveFailures) ? input.sourceArchiveFailures : []);

  return {
    schema: AI_DIAGNOSTIC_SCHEMA,
    schemaVersion: AI_DIAGNOSTIC_SCHEMA_VERSION,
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
      deviceIdentifiers: 'Les identifiants matériels connus des champs structurés et journaux sont exclus ou masqués ; le contenu des fichiers originaux opt-in n’est pas réécrit.',
      rawBlePayloads: 'Les suites hexadécimales longues des journaux sont masquées ; le snapshot BLE ne conserve que des métadonnées protocolaires.',
      originalArchives: sourceArchiveContents.length
        ? 'Les fichiers sources originaux ont été inclus après consentement explicite ; ils peuvent contenir des métadonnées propres à l’installation.'
        : 'Seules les métadonnées des archives sources sont incluses ; les fichiers originaux ne sont pas joints.'
    }
  };
}

/** Produit une synthèse Markdown lisible sans dupliquer les séries complètes du JSON. */
export function formatAiDiagnosticMarkdown(snapshot = {}) {
  const inventory = snapshot.inventory || {};
  const history = inventory.history || {};
  const live = inventory.liveSamples || {};
  const telemetry = inventory.stateTelemetry || {};
  const archives = inventory.sourceArchives || {};
  const formatTimestamp = value => Number.isFinite(value) ? new Date(value).toISOString() : 'non disponible';
  const lines = [
    '# Diagnostic complet VMI2 — analyse IA',
    '',
    '- Généré le : ' + (snapshot.generatedAt || 'date inconnue'),
    '- Version de schéma : ' + (snapshot.schemaVersion ?? 'inconnue'),
    '- Application : ' + (snapshot.app?.version || 'version inconnue'),
    '- Navigateur : ' + (snapshot.environment?.userAgent || 'non renseigné'),
    '- Bluetooth : ' + (snapshot.connection?.connected ? 'connecté' : 'non connecté'),
    '',
    '## Inventaire des données',
    '',
    '- Historique normalisé : ' + (history.count ?? 0) + ' relevé(s)',
    '- Période : ' + formatTimestamp(history.firstTimestamp) + ' → ' + formatTimestamp(history.lastTimestamp),
    '- Captures de capteurs Bluetooth : ' + (live.count ?? 0),
    '- Transitions de télémétrie : ' + (telemetry.count ?? 0),
    '- Archives sources référencées : ' + (archives.count ?? 0),
    '- Fichiers sources originaux inclus : ' + (archives.includedOriginalContents ?? 0),
    '- Archives non exportées pour cause d’erreur : ' + (inventory.sourceArchiveFailures ?? 0),
    '',
    '## Diagnostic et interprétation',
    '',
    'Les dernières mesures reçues avant capture périodique sont dans `diagnostic.currentMeasurements`, avec horodatages, âge et indicateurs de validité.',
    'Les résumés, constats, recommandations, incidents BLE, erreurs et journaux filtrés sont dans le champ `diagnostic` du JSON.',
    '',
    '## Convention hygrométrique obligatoire',
    '',
    '- ΔHA = HA intérieure − HA air entrant.',
    '- ΔHA positif : l’air entrant est plus sec.',
    '- ΔHA négatif : l’air entrant est plus humide.',
    '- Une valeur absente reste absente ; ne pas la remplacer par zéro.',
    '',
    '## Contenu du JSON',
    '',
    '- `datasets.history` : historique normalisé complet conservé par l’application.',
    '- `datasets.liveSamples` : captures de mesures directes, séparées de l’historique.',
    '- `datasets.stateTelemetry` : transitions d’état et estimations de débit/renouvellement.',
    '- `datasets.sourceArchives` : métadonnées et empreintes des fichiers sources.',
    '- `datasets.sourceArchiveContents` : fichiers originaux encodés en base64, uniquement si l’option a été cochée.',
    '',
    '> L’historique normalisé n’est pas une copie exhaustive des colonnes du fichier VMI+. Les fichiers sources originaux restent la référence pour vérifier les colonnes non mappées.',
    '',
    '## Confidentialité et limites',
    '',
    '- Les adresses MAC et identifiants matériels connus sont masqués dans les champs structurés et journaux ; les fichiers originaux inclus ne sont pas modifiés et peuvent en contenir.',
    '- Les longues suites hexadécimales de payloads BLE sont masquées.',
    '- Si les fichiers originaux sont inclus, ils peuvent contenir des métadonnées propres à l’installation : vérifier avant partage.',
    '- Cet export est destiné à l’analyse ; il ne peut pas être restauré comme une sauvegarde VMI.',
    '- Les diagnostics et recommandations restent consultatifs ; aucune commande VMI automatique n’est déclenchée.',
    '',
    '## JSON associé',
    '',
    'Fichier : `vmi2-diagnostic-ia-*.json`.'
  ];
  return lines.join('\n') + '\n';
}
