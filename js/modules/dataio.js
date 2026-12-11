/** @typedef {import('../types/vmi-types.js').VmiRecord} VmiRecord */
/** @typedef {{t:number, rk:string}} ParsedCell */
/** @typedef {{SSF:{parse_date_code:(value:number)=>({y:number,m:number,d:number,H:number,M:number,S:number}|null)}}} SpreadsheetDateParser */
/** Conversion des dates et des lignes d'export VMI+/tableur. */
import { pad } from './date-utils.js';

// Indices de secours du CSV VMI+ réel (en-tête sur la 4e ligne).
// 39 = Tempext extérieur ; P0 = sortie résistance ; P1 = entrée d'air.
const FALLBACK_COLUMN = Object.freeze({
  date: 0, event: 1, volume: 2, mode: 3, consRes: 4, consHydroR: 5,
  consTmax: 7, durationDays: 11, season: 12, systemState: 13, failure: 14,
  kmoteur: 15, jmoteur: 16, kreseau: 17, jreseau: 18, motorPressure: 19,
  filter: 20, filterIndexPct: 21, speed: 22, airflow: 23,
  consDp: 24, rpm: 25, pwm: 26, offsetPressure: 27, operatingPct: 28,
  operatingPct2: 29, dcint: 30, outdoorTemp: 39, probeTemp: 40,
  probeHumidity: 41, probeAbsHumidity: 42, incomingTemp: 43,
  incomingHumidity: 44, incomingAbsHumidity: 45, salonTemp: 117,
  salonHumidity: 118
});

/** Indique si le nom correspond à un fichier CSV.
 * @param {string} name Nom de fichier.
 * @returns {boolean} true si l'extension est .csv.
 */
export const isCsvFile = name => /\.csv$/i.test(String(name ?? ''));

const normalizeHeader = value => String(value ?? '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();

/**
 * Repère l'en-tête VMI+ dans les lignes CSV ou tableur.
 * Exige les colonnes Date, Mode et Debit pour éviter un import décalé.
 */
/** Recherche la ligne d'en-tête dans les premières lignes importées.
 * @param {unknown[][]} rows Lignes de la feuille.
 * @param {number} [maxRows] Nombre maximal de lignes inspectées.
 * @returns {number} Index de l'en-tête, ou -1 si absent.
 */
export function findVmiHeaderRowIndex(rows, maxRows = 20) {
  if (!Array.isArray(rows)) return -1;
  const limit = Math.min(rows.length, Math.max(1, Number.isFinite(maxRows) ? Math.floor(maxRows) : 20));
  for (let index = 0; index < limit; index++) {
    const headers = Array.isArray(rows[index]) ? rows[index].map(normalizeHeader) : [];
    if (headers.includes('date') && headers.includes('mode') && headers.includes('debit')) {
      return index;
    }
  }
  return -1;
}


const HEADER_ALIASES = {
  date: ['date'],
  event: ['event', 'evenement'],
  volume: ['vol m3', 'volume m3'],
  mode: ['mode'],
  consRes: ['cons res'],
  consHydroR: ['cons hydror'],
  consTmax: ['cons tmax'],
  kmoteur: ['kmoteur'],
  jmoteur: ['jmoteur'],
  kreseau: ['kreseau'],
  jreseau: ['jreseau'],
  motorPressure: ['pression moteur'],
  offsetPressure: ['offset press'],
  operatingPct: ['% fonct'],
  operatingPct2: ['% fonct 1'],
  dcint: ['dcint'],
  durationDays: ['duree fonc j', 'duree fonctionnement j'],
  season: ['saison'],
  systemState: ['etat systeme'],
  failure: ['panne'],
  filter: ['etat filtre'],
  filterIndexPct: ['indice encr %', 'indice encrassement %'],
  speed: ['vitesse'],
  airflow: ['debit'],
  consDp: ['cons dp'],
  rpm: ['tachy rpm'],
  pwm: ['pwm 1 1000', 'pwm'],
  // Les colonnes des sondes sont libellées de façon générique et répétée
  // ("Temp", "Hum rel", "Hum abs") : on garde leurs indices de secours.
  outdoorTemp: ['tempext', 'temperature exterieure']
};

/** Construit la correspondance entre les noms de colonnes et leurs indices.
 * @param {unknown[]} headerRow Ligne d'en-tête.
 * @returns {Record<string, number>} Correspondance champ vers indice de colonne.
 */
export function getColumnMapping(headerRow, groupRow = null) {
  const headers = Array.isArray(headerRow) ? headerRow.map(normalizeHeader) : [];
  const mapping = /** @type {Record<string, number>} */ ({ ...FALLBACK_COLUMN });
  // La troisième ligne des exports VMI+ identifie les groupes des en-têtes
  // génériques répétés. Elle prime sur les indices de secours historiques.
  const groups = Array.isArray(groupRow) ? groupRow.map(normalizeHeader) : [];
  const groupStart = label => groups.indexOf(normalizeHeader(label));
  const p0Start = groupStart('P0_SortieResitance');
  const p1Start = groupStart('P1_EntreeAir');
  const assistantStart = groupStart('Asst');
  if (p0Start >= 0) {
    mapping.probeTemp = p0Start;
    mapping.probeHumidity = p0Start + 1;
    mapping.probeAbsHumidity = p0Start + 2;
  }
  if (p1Start >= 0) {
    mapping.incomingTemp = p1Start;
    mapping.incomingHumidity = p1Start + 1;
    mapping.incomingAbsHumidity = p1Start + 2;
  }
  if (assistantStart >= 0) {
    // Correspondance confirmée : ASSIS/01, ID 042EF33A, Data1 = température
    // intérieure (°C) et Data2 = humidité relative intérieure (%).
    mapping.salonTemp = assistantStart + 2;
    mapping.salonHumidity = assistantStart + 3;
  }
  for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
    const index = headers.findIndex(header => aliases.includes(header));
    if (index >= 0) mapping[key] = index;
  }
  // Certains exports VMI+ répètent exactement l'en-tête "% fonct".
  // Dans ce cas, distinguer les deux colonnes par leur occurrence réelle,
  // plutôt que de dépendre uniquement de leur position de secours historique.
  const firstOperatingPct = headers.indexOf('% fonct');
  if (firstOperatingPct >= 0) {
    mapping.operatingPct = firstOperatingPct;
    const secondOperatingPct = headers.indexOf('% fonct', firstOperatingPct + 1);
    if (secondOperatingPct >= 0 && !headers.includes('% fonct 1')) {
      mapping.operatingPct2 = secondOperatingPct;
    }
  }
  return mapping;
}

/** Construit un timestamp UTC représentant les composantes d'une date civile.
 * @param {number} year Année.
 * @param {number} month Mois (1-12).
 * @param {number} day Jour du mois.
 * @param {number} hour Heure locale.
 * @param {number} minute Minute.
 * @param {number} second Seconde.
 * @returns {number} Valeur UTC des composantes civiles.
 */
function wallClockUtc(year, month, day, hour, minute, second) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  return date.getTime();
}

/** Retourne les instants possibles pour une heure civile dans le fuseau local.
 * Zéro candidat = heure inexistante ; deux candidats = heure répétée (DST).
 */
function localDateTimeCandidates(year, month, day, hour, minute, second) {
  if (![year, month, day, hour, minute, second].every(Number.isInteger) ||
      month < 1 || month > 12 || day < 1 || day > 31 ||
      hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return [];
  const wallUtc = wallClockUtc(year, month, day, hour, minute, second);
  const calendar = new Date(wallUtc);
  if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 ||
      calendar.getUTCDate() !== day) return [];
  const offsets = new Set();
  for (const delta of [-2, -1, 0, 1, 2]) {
    offsets.add(new Date(wallUtc + delta * 86400000).getTimezoneOffset());
  }
  const candidates = [];
  for (const offset of offsets) {
    const timestamp = wallUtc + offset * 60000;
    const local = new Date(timestamp);
    if (local.getFullYear() === year && local.getMonth() === month - 1 &&
        local.getDate() === day && local.getHours() === hour &&
        local.getMinutes() === minute && local.getSeconds() === second) {
      candidates.push(timestamp);
    }
  }
  return [...new Set(candidates)].sort((a, b) => a - b);
}

/** Extrait les composantes civiles d'une cellule CSV ou tableur. */
function getCellDateParts(value, spreadsheet, dateOrder = 'day-first') {
  if (typeof value === 'number' && value > 30000 && spreadsheet?.SSF?.parse_date_code) {
    const c = spreadsheet.SSF.parse_date_code(value);
    if (!c) return null;
    const parts = { year: c.y, month: c.m, day: c.d, hour: c.H, minute: c.M, second: Math.round(c.S) };
    const wall = wallClockUtc(parts.year, parts.month, parts.day, parts.hour, parts.minute, parts.second);
    const calendar = new Date(wall);
    if (![parts.year, parts.month, parts.day, parts.hour, parts.minute, parts.second].every(Number.isInteger) ||
        parts.month < 1 || parts.month > 12 || parts.day < 1 || parts.day > 31 ||
        parts.hour < 0 || parts.hour > 23 || parts.minute < 0 || parts.minute > 59 ||
        parts.second < 0 || parts.second > 59 || calendar.getUTCFullYear() !== parts.year ||
        calendar.getUTCMonth() !== parts.month - 1 || calendar.getUTCDate() !== parts.day) return null;
    return parts;
  }
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  const first = Number(match[1]), second = Number(match[2]);
  const parts = {
    day: dateOrder === 'month-first' ? second : first,
    month: dateOrder === 'month-first' ? first : second,
    year: Number(match[3]),
    hour: Number(match[4]), minute: Number(match[5]), second: Number(match[6] || 0)
  };
  const wall = wallClockUtc(parts.year, parts.month, parts.day, parts.hour, parts.minute, parts.second);
  const calendar = new Date(wall);
  if (![parts.year, parts.month, parts.day, parts.hour, parts.minute, parts.second].every(Number.isInteger) ||
      parts.month < 1 || parts.month > 12 || parts.day < 1 || parts.day > 31 ||
      parts.hour < 0 || parts.hour > 23 || parts.minute < 0 || parts.minute > 59 ||
      parts.second < 0 || parts.second > 59 || calendar.getUTCFullYear() !== parts.year ||
      calendar.getUTCMonth() !== parts.month - 1 || calendar.getUTCDate() !== parts.day) return null;
  return parts;
}

/** Indique si une cellule représente une heure civile inexistante lors du saut DST. */
function isNonexistentLocalDateTime(value, spreadsheet, dateOrder = 'day-first') {
  const parts = getCellDateParts(value, spreadsheet, dateOrder);
  if (!parts) return false;
  return localDateTimeCandidates(parts.year, parts.month, parts.day,
    parts.hour, parts.minute, parts.second).length === 0;
}

/** Convertit une cellule en heure locale ; les heures répétées sont résolues par le parseur en lot.
 * @param {unknown} value Valeur brute de la cellule.
 * @param {SpreadsheetDateParser|null} [spreadsheet] API de tableur optionnelle.
 * @param {{dateOrder?:'day-first'|'month-first'}} [options] Ordre des composantes pour les dates textuelles.
 * @returns {ParsedCell|null} Date convertie, ou null si la cellule est invalide/inexistante.
 */
export function parseCell(value, spreadsheet = /** @type {SpreadsheetDateParser|null} */ (globalThis.XLSX), options = {}) {
  const parts = getCellDateParts(value, spreadsheet, options.dateOrder ?? 'day-first');
  if (!parts) return null;
  const candidates = localDateTimeCandidates(parts.year, parts.month, parts.day,
    parts.hour, parts.minute, parts.second);
  if (!candidates.length) return null;
  return {
    t: candidates[0],
    rk: `${pad(parts.day)}/${pad(parts.month)}/${parts.year} ${pad(parts.hour)}:${pad(parts.minute)}:${pad(parts.second)}`
  };
}

/** Convertit une cellule numérique sans accepter de préfixe suivi de texte.
 * Les décimales françaises (virgule) et la notation scientifique sont acceptées.
 * Les champs vides et sentinelles (OFF, NA, etc.) restent absents.
 * @param {unknown} value Cellule importée.
 * @returns {number|null} Nombre fini validé, ou null.
 */
function parseNumericCell(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const normalized = value.trim().replace(',', '.');
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(normalized)) return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Construit un relevé normalisé depuis une ligne importée.
 * @param {unknown[]} row Ligne de données.
 * @param {SpreadsheetDateParser|null} [spreadsheet] API de tableur optionnelle.
 * @param {Record<string, number>|null} [mapping] Correspondance des colonnes.
 * @param {{dateOrder?:'day-first'|'month-first'}} [options] Ordre des composantes pour les dates textuelles.
 * @returns {Partial<VmiRecord>|null} Relevé construit, ou null si inexploitable.
 */
export function recFrom(row, spreadsheet = globalThis.XLSX, mapping = null, options = {}) {
  const columns = mapping || FALLBACK_COLUMN;
  const parsed = parseCell(row[columns.date ?? 0], spreadsheet, options);
  if (!parsed) return null;
  const record = {
    t: parsed.t, rk: parsed.rk,
    eventRaw: parseNumericCell(row[columns.event]),
    volumeRaw: parseNumericCell(row[columns.volume]),
    vmiModeRaw: parseNumericCell(row[columns.mode]),
    consResRaw: parseNumericCell(row[columns.consRes]),
    consHydroRRaw: parseNumericCell(row[columns.consHydroR]),
    consTmaxRaw: parseNumericCell(row[columns.consTmax]),
    kmoteurRaw: parseNumericCell(row[columns.kmoteur]),
    jmoteurRaw: parseNumericCell(row[columns.jmoteur]),
    kreseauRaw: parseNumericCell(row[columns.kreseau]),
    jreseauRaw: parseNumericCell(row[columns.jreseau]),
    motorPressureRaw: parseNumericCell(row[columns.motorPressure]),
    offsetPressureRaw: parseNumericCell(row[columns.offsetPressure]),
    operatingPctRaw: parseNumericCell(row[columns.operatingPct]),
    operatingPct2Raw: parseNumericCell(row[columns.operatingPct2]),
    dcintRaw: parseNumericCell(row[columns.dcint]),
    d: parseNumericCell(row[columns.durationDays]),
    seasonRaw: parseNumericCell(row[columns.season]),
    systemStateRaw: parseNumericCell(row[columns.systemState]),
    failureRaw: parseNumericCell(row[columns.failure]),
    st: parseNumericCell(row[columns.salonTemp]),
    tExt: parseNumericCell(row[columns.outdoorTemp]),
    sh: parseNumericCell(row[columns.salonHumidity]),
    t1: parseNumericCell(row[columns.probeTemp]),
    h1: parseNumericCell(row[columns.probeHumidity]),
    // Les valeurs Hum abs de VMI+ restent brutes : leur unité n'est pas confirmée.
    vmiAbsP0: parseNumericCell(row[columns.probeAbsHumidity]),
    // P1_EntreeAir : température et humidité de l'air à l'entrée de la VMI.
    te: parseNumericCell(row[columns.incomingTemp]),
    he: parseNumericCell(row[columns.incomingHumidity]),
    vmiAbsP1: parseNumericCell(row[columns.incomingAbsHumidity]),
    rpm: parseNumericCell(row[columns.rpm]),
    fil: parseNumericCell(row[columns.filter]),
    filterIndexPct: parseNumericCell(row[columns.filterIndexPct]),
    vmiSpeedRaw: parseNumericCell(row[columns.speed]),
    debit: parseNumericCell(row[columns.airflow]),
    consDpRaw: parseNumericCell(row[columns.consDp]),
    vmiPwmRaw: parseNumericCell(row[columns.pwm]),
    vit: null, boost: null, hol: null
  };
  return Object.keys(record).some(key => !['t','rk','vit','boost','hol'].includes(key) && record[key] != null) ? record : null;
}

/**
 * Extrait la date d'installation depuis la ligne de métadonnées VMI+.
 * Formats acceptés : JJ/MM/AAAA, AAAA-MM-JJ et date Excel si SheetJS est disponible.
 * @param {unknown[][]} rows Lignes complètes du fichier importé.
 * @param {SpreadsheetDateParser|null} [spreadsheet] Parseur Excel facultatif.
 * @param {{dateOrder?:'day-first'|'month-first'}} [options] Ordre des dates textuelles selon le fichier source.
 * @returns {string|null} Date ISO YYYY-MM-DD, ou null si absente/invalide.
 */
export function parseVmiInstallDate(rows, spreadsheet = null, options = {}) {
  if (!Array.isArray(rows)) return null;
  for (const row of rows.slice(0, 20)) {
    if (!Array.isArray(row)) continue;
    const index = row.findIndex(value => normalizeHeader(value) === 'install');
    if (index < 0 || index + 1 >= row.length) continue;
    const value = row[index + 1];
    let year, month, day;
    if (typeof value === 'number' && value > 0 && spreadsheet?.SSF?.parse_date_code) {
      const parsed = spreadsheet.SSF.parse_date_code(value);
      if (!parsed) continue;
      ({ y: year, m: month, d: day } = parsed);
    } else if (value instanceof Date && Number.isFinite(value.getTime())) {
      year = value.getFullYear(); month = value.getMonth() + 1; day = value.getDate();
    } else if (typeof value === 'string') {
      const text = value.trim();
      const delimited = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T].*)?$/.exec(text);
      const iso = /^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/.exec(text);
      if (delimited) {
        const first = Number(delimited[1]), second = Number(delimited[2]);
        day = options.dateOrder === 'month-first' ? second : first;
        month = options.dateOrder === 'month-first' ? first : second;
        year = Number(delimited[3]);
      } else if (iso) [, year, month, day] = iso.map(Number);
      else continue;
    } else continue;
    if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) continue;
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) continue;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  return null;
}

/** Analyse les lignes qui suivent l'en-tête d'un fichier VMI+.
 * @param {unknown[][]} rows Lignes de données.
 * @param {SpreadsheetDateParser|null} [spreadsheet] API de tableur optionnelle.
 * @param {Record<string, number>|null} [mapping] Correspondance des colonnes.
 * @param {{sourceRowOffset?:number,dateOrder?:'day-first'|'month-first'}} [options] Numéro de ligne physique et ordre des dates textuelles.
 * @returns {{records:Partial<VmiRecord>[],rowCount:number,blankRows:number,invalidDateRows:number,nonexistentLocalTimeRows:number,nonexistentLocalTimeSourceRows:number[],ambiguousLocalTimeRows:number,unresolvedAmbiguousDateRows:number,unresolvedAmbiguousSourceRows:number[],dstAdjustedRows:number,noMeasurementRows:number,duplicateTimestampCount:number,conflictingTimestampCount:number,conflictingTimestamps:number[]}} Résultats et compteurs d'import.
 */
export function parseVmiImportRows(rows, spreadsheet = null, mapping = null, options = {}) {
  const result = {
    records: /** @type {Partial<VmiRecord>[]} */ ([]), rowCount: 0, blankRows: 0,
    invalidDateRows: 0, nonexistentLocalTimeRows: 0, nonexistentLocalTimeSourceRows: [],
    ambiguousLocalTimeRows: 0, unresolvedAmbiguousDateRows: 0,
    unresolvedAmbiguousSourceRows: [], dstAdjustedRows: 0, noMeasurementRows: 0,
    duplicateTimestampCount: 0, conflictingTimestampCount: 0,
    conflictingTimestamps: /** @type {number[]} */ ([])
  };
  if (!Array.isArray(rows)) return result;
  const dateColumn = mapping?.date ?? FALLBACK_COLUMN.date;
  const parsedRows = [];
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    result.rowCount++;
    if (!Array.isArray(row) || row.every(value => value == null || String(value).trim() === '')) {
      result.blankRows++;
      continue;
    }
    const record = recFrom(row, spreadsheet, mapping, options);
    if (record) {
      if (Number.isSafeInteger(options.sourceRowOffset) && options.sourceRowOffset > 0) {
        record.sourceRow = options.sourceRowOffset + index;
      }
      const match = record.rk.match(/^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})$/);
      const parts = match ? {
        day: Number(match[1]), month: Number(match[2]), year: Number(match[3]),
        hour: Number(match[4]), minute: Number(match[5]), second: Number(match[6])
      } : null;
      const candidates = parts ? localDateTimeCandidates(parts.year, parts.month, parts.day,
        parts.hour, parts.minute, parts.second) : [];
      if (candidates.length > 1) result.ambiguousLocalTimeRows++;
      parsedRows.push({ record, index, parts, candidates });
    } else {
      if (isNonexistentLocalDateTime(row[dateColumn], spreadsheet, options.dateOrder ?? 'day-first')) {
        result.nonexistentLocalTimeRows++;
        result.invalidDateRows++;
        result.nonexistentLocalTimeSourceRows.push(
          Number.isSafeInteger(options.sourceRowOffset) && options.sourceRowOffset > 0
            ? options.sourceRowOffset + index : index + 1
        );
      } else if (!parseCell(row[dateColumn], spreadsheet, options)) result.invalidDateRows++;
      else result.noMeasurementRows++;
    }
  }

  // Les heures répétées ne sont distinguables que si l'ordre source montre
  // explicitement le recul de l'horloge (ex. 02:55 -> 02:00).
  // Sans cette preuve, on exclut les lignes ambiguës du résultat analytique :
  // l'archive source et les numéros de ligne restent conservés.
  const byLocalDay = new Map();
  for (const entry of parsedRows) {
    if (!entry.parts) continue;
    const key = `${entry.parts.year}-${entry.parts.month}-${entry.parts.day}`;
    const group = byLocalDay.get(key) ?? [];
    group.push(entry);
    byLocalDay.set(key, group);
  }
  const unresolved = new Set();
  for (const group of byLocalDay.values()) {
    let transitionIndex = -1;
    let sourceDirection = 0;
    for (let index = 1; index < group.length; index++) {
      const previous = group[index - 1], current = group[index];
      if (previous.parts.hour !== 2 || current.parts.hour !== 2 ||
          previous.candidates.length < 2 || current.candidates.length < 2) continue;
      const previousClock = previous.parts.hour * 3600 + previous.parts.minute * 60 + previous.parts.second;
      const currentClock = current.parts.hour * 3600 + current.parts.minute * 60 + current.parts.second;
      const stepDirection = Math.sign(currentClock - previousClock);
      if (stepDirection === 0) continue;
      if (sourceDirection === 0) {
        sourceDirection = stepDirection;
        continue;
      }
      if (stepDirection !== sourceDirection) {
        transitionIndex = index;
        break;
      }
    }
    for (let index = 0; index < group.length; index++) {
      const entry = group[index];
      if (entry.candidates.length < 2) continue;
      if (transitionIndex < 0) {
        unresolved.add(entry);
        result.unresolvedAmbiguousDateRows++;
        result.unresolvedAmbiguousSourceRows.push(
          Number.isSafeInteger(entry.record.sourceRow) ? entry.record.sourceRow : entry.index + 1
        );
        continue;
      }
      const isSecondOccurrence = sourceDirection === 1
        ? index >= transitionIndex
        : index < transitionIndex;
      entry.record.t = entry.candidates[isSecondOccurrence ? entry.candidates.length - 1 : 0];
      if (isSecondOccurrence) result.dstAdjustedRows++;
    }
  }
  result.records = parsedRows.filter(entry => !unresolved.has(entry)).map(entry => entry.record);

  const timestampGroups = new Map();
  for (const record of result.records) {
    const group = timestampGroups.get(record.t) ?? [];
    group.push(record);
    timestampGroups.set(record.t, group);
  }
  for (const group of timestampGroups.values()) {
    if (group.length < 2) continue;
    result.duplicateTimestampCount++;
    const signatures = new Set(group.map(record => JSON.stringify(
      Object.fromEntries(Object.entries(record).filter(([key]) => !['t', 'rk', 'sourceRow'].includes(key)))
    )));
    if (signatures.size > 1) {
      result.conflictingTimestampCount++;
      result.conflictingTimestamps.push(group[0].t);
    }
  }
  return result;
}

/**
 * Détecte une séquence de relevés strictement identique retrouvée à des dates
 * différentes dans deux archives distinctes. Cette détection ne choisit jamais
 * la date correcte et ne modifie aucun relevé.
 * @param {Partial<VmiRecord>[]} incomingRecords Relevés du fichier en cours d'import.
 * @param {Partial<VmiRecord>[]} existingRecords Historique déjà présent.
 * @param {{minimumMatches?:number}} [options] Seuil minimal de correspondances.
 * @returns {Array<{incomingArchiveId:string,existingArchiveId:string,incomingFileName:string|null,existingFileName:string|null,incomingDate:string,existingDate:string,matchingRecordCount:number,matchingTimes:string[]}>}
 */
export function detectCrossArchiveDateConflicts(incomingRecords, existingRecords, options = {}) {
  const minimumMatches = options.minimumMatches ?? 3;
  if (!Number.isInteger(minimumMatches) || minimumMatches <= 0) {
    throw new RangeError('minimumMatches doit être un entier strictement positif.');
  }
  const ignoredFields = new Set([
    't', 'rk', 'sourceRow', 'sourceArchiveId', 'sourceFileName',
    'fixed', 'factoryTest'
  ]);
  const signature = record => JSON.stringify(
    Object.keys(record).filter(key => !ignoredFields.has(key)).sort()
      .map(key => [key, record[key] ?? null])
  );
  const dayKey = timestamp => {
    const date = new Date(timestamp);
    if (!Number.isFinite(date.getTime())) return null;
    return [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0')
    ].join('-');
  };
  const clockKey = timestamp => {
    const date = new Date(timestamp);
    return [date.getHours(), date.getMinutes(), date.getSeconds()]
      .map(value => String(value).padStart(2, '0')).join(':');
  };
  const groupRecords = records => {
    const groups = new Map();
    for (const record of Array.isArray(records) ? records : []) {
      if (!Number.isFinite(record?.t) || typeof record.sourceArchiveId !== 'string' || !record.sourceArchiveId) continue;
      const date = dayKey(record.t);
      if (!date) continue;
      const key = record.sourceArchiveId + '|' + date;
      if (!groups.has(key)) groups.set(key, {
        archiveId: record.sourceArchiveId,
        fileName: typeof record.sourceFileName === 'string' ? record.sourceFileName : null,
        date,
        records: new Map(),
        ambiguousTimes: new Set()
      });
      const group = groups.get(key);
      const clock = clockKey(record.t);
      if (group.records.has(clock)) {
        group.records.delete(clock);
        group.ambiguousTimes.add(clock);
      } else if (!group.ambiguousTimes.has(clock)) {
        group.records.set(clock, record);
      }
    }
    return [...groups.values()];
  };
  const incomingGroups = groupRecords(incomingRecords);
  const existingGroups = groupRecords(existingRecords);
  const conflicts = [];
  for (const incoming of incomingGroups) {
    for (const existing of existingGroups) {
      if (incoming.archiveId === existing.archiveId || incoming.date === existing.date) continue;
      const sharedTimes = [...incoming.records.keys()].filter(time => existing.records.has(time));
      if (sharedTimes.length < minimumMatches) continue;
      const matchingTimes = sharedTimes.filter(time =>
        signature(incoming.records.get(time)) === signature(existing.records.get(time))
      );
      // Un seul écart parmi les heures communes suffit à rendre la séquence
      // non concluante : on préfère manquer une alerte plutôt que sursignaler.
      if (matchingTimes.length !== sharedTimes.length) continue;
      conflicts.push({
        incomingArchiveId: incoming.archiveId,
        existingArchiveId: existing.archiveId,
        incomingFileName: incoming.fileName,
        existingFileName: existing.fileName,
        incomingDate: incoming.date,
        existingDate: existing.date,
        matchingRecordCount: matchingTimes.length,
        matchingTimes: [...matchingTimes].sort()
      });
    }
  }
  return conflicts;
}

/** Sépare les relevés appartenant à des groupes d'horodatages contradictoires.
 * Les groupes contradictoires restent dans l'archive source mais ne doivent pas
 * être fusionnés dans l'historique normalisé.
 * @param {Partial<VmiRecord>[]} records Relevés parsés.
 * @param {number[]} conflictingTimestamps Horodatages des groupes contradictoires.
 * @returns {{acceptedRecords:Partial<VmiRecord>[],conflictingRecords:Partial<VmiRecord>[]}}
 */
export function partitionConflictingImportRecords(records, conflictingTimestamps = []) {
  const timestamps = new Set(Array.isArray(conflictingTimestamps) ? conflictingTimestamps : []);
  const acceptedRecords = [];
  const conflictingRecords = [];
  for (const record of (Array.isArray(records) ? records : [])) {
    (timestamps.has(record?.t) ? conflictingRecords : acceptedRecords).push(record);
  }
  return { acceptedRecords, conflictingRecords };
}

/** Sépare les relevés déjà admissibles par date de ceux bloqués par conflit source.
 * @param {Partial<VmiRecord>[]} eligibleRecords Relevés ayant passé le contrôle des dates.
 * @param {Partial<VmiRecord>[]|Set<Partial<VmiRecord>>} conflictingRecords Références des relevés conflictuels.
 * @returns {{importableRecords:Partial<VmiRecord>[],conflictingEligibleRecords:Partial<VmiRecord>[]}}
 */
export function partitionEligibleImportRecords(eligibleRecords, conflictingRecords = []) {
  const excluded = conflictingRecords instanceof Set
    ? conflictingRecords
    : new Set(Array.isArray(conflictingRecords) ? conflictingRecords : []);
  const importableRecords = [];
  const conflictingEligibleRecords = [];
  for (const record of (Array.isArray(eligibleRecords) ? eligibleRecords : [])) {
    (excluded.has(record) ? conflictingEligibleRecords : importableRecords).push(record);
  }
  return { importableRecords, conflictingEligibleRecords };
}

/** Parse un CSV délimité en respectant les champs entre guillemets et les guillemets doublés. */
/** Parse le texte CSV en lignes et cellules.
 * @param {string} text Contenu CSV.
 * @param {string|null} [delimiter] Séparateur explicite ou détection automatique.
 * @returns {string[][]} Lignes découpées.
 */
export function parseCsvRows(text, delimiter = null) {
  const source=String(text??'').replace(/^\uFEFF/,'');
  if(!delimiter){
    // Les exports VMI+ comportent plusieurs lignes de métadonnées avant
    // l'en-tête (4e ligne). Détecter sur plusieurs lignes évite qu'une
    // première ligne descriptive fausse le choix du séparateur.
    const sample=source.split(/\r\n|\n|\r/).filter(line=>line.trim()).slice(0,12);
    const countOutsideQuotes=(line,separator)=>{
      let count=0,quoted=false;
      for(let i=0;i<line.length;i++){
        const char=line[i];
        if(char==='"'&&quoted&&line[i+1]==='"'){i++;continue}
        if(char==='"'){quoted=!quoted;continue}
        if(!quoted&&char===separator)count++;
      }
      return count;
    };
    const headerLine=sample.find(line=>/^\s*"?date"?\s*[,;]/i.test(line));
    if(headerLine){
      delimiter=countOutsideQuotes(headerLine,';')>countOutsideQuotes(headerLine,',')?';':',';
    }else{
      const score=separator=>{
        const counts=sample.map(line=>countOutsideQuotes(line,separator));
        return Math.max(0,...counts)*100+counts.reduce((sum,value)=>sum+value,0);
      };
      delimiter=score(';')>score(',')?';':',';
    }
  }
  const rows=[];let row=[],field='',quoted=false,afterQuote=false;
  for(let i=0;i<source.length;i++){
    const char=source[i];
    if(quoted){
      if(char==='"'&&source[i+1]==='"'){field+='"';i++}
      else if(char==='"'){quoted=false;afterQuote=true}
      else field+=char;
    }else if(afterQuote){
      if(char===delimiter){row.push(field);field='';afterQuote=false}
      else if(char==='\n'||char==='\r'){
        if(char==='\r'&&source[i+1]==='\n')i++;
        row.push(field);field='';rows.push(row);row=[];afterQuote=false;
      }else if(char!==' '&&char!=='\t'){
        throw new SyntaxError('CSV invalide : caractère après la fermeture d’un champ entre guillemets.');
      }
    }else if(char==='"'){
      if(field==='')quoted=true;
      else throw new SyntaxError('CSV invalide : guillemet dans un champ non encadré.');
    }else if(char===delimiter){row.push(field);field=''}
    else if(char==='\n'||char==='\r'){
      if(char==='\r'&&source[i+1]==='\n')i++;
      row.push(field);field='';rows.push(row);row=[];
    }else field+=char;
  }
  if(quoted)throw new SyntaxError('CSV invalide : champ entre guillemets non terminé.');
  if(field!==''||row.length){row.push(field);rows.push(row)}
  return rows;
}
