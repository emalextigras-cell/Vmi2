/**
 * Construit une chronologie à partir des sources persistées séparément.
 * Les relevés sans marqueur d'archive gardent une provenance « non documentée » :
 * ils ne sont pas assimilés automatiquement à un historique Bluetooth.
 */

const inRange = (timestamp, start, end) =>
  Number.isFinite(timestamp) && timestamp >= start && timestamp <= end;

const dateKey = timestamp => {
  const date = new Date(timestamp);
  return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') +
    '-' + String(date.getDate()).padStart(2, '0');
};

/** @param {Record<string, any>} record */
const archiveSource = record => Boolean(record?.sourceArchiveId || record?.sourceFileName);

/**
 * @param {{
 *  history?:Array<Record<string, any>>,sourceArchives?:Array<Record<string, any>>,liveSamples?:Array<Record<string, any>>,
 *  stateTelemetry?:Array<Record<string, any>>,metadata?:{lastSync?:number|null},sourceFilter?:'all'|'imports'|'history'|'live'|'telemetry',
 *  periodStart?:number,periodEnd?:number
 * }} [options]
 * @returns {{items:Array<Record<string, any>>,totalCount:number,sourceFilter:string,periodStart:number,periodEnd:number}}
 */
export function buildHistoryChronology({
  history = [],
  sourceArchives = [],
  liveSamples = [],
  stateTelemetry = [],
  metadata = {},
  sourceFilter = 'all',
  periodStart = 0,
  periodEnd = Date.now()
} = {}) {
  const items = [];
  const rows = (Array.isArray(history) ? history : [])
    .filter(row => inRange(row?.t, periodStart, periodEnd))
    .filter(row => sourceFilter === 'all' ||
      (sourceFilter === 'imports' && archiveSource(row)) ||
      (sourceFilter === 'history' && !archiveSource(row)))
    .sort((a, b) => a.t - b.t);

  const groups = new Map();
  for (const row of rows) {
    const key = dateKey(row.t);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  for (const [date, dayRows] of groups) {
    const importedCount = dayRows.filter(archiveSource).length;
    const unknownCount = dayRows.length - importedCount;
    const fixedCount = dayRows.filter(row => row.fixed === true).length;
    const partialCount = dayRows.filter(row => row.syncPartial === true).length;
    items.push({
      type: 'history-day',
      timestamp: dayRows[dayRows.length - 1].t,
      date,
      sampleCount: dayRows.length,
      firstAt: dayRows[0].t,
      latestAt: dayRows[dayRows.length - 1].t,
      importedCount,
      unknownCount,
      fixedCount,
      partialCount,
      records: [...dayRows].sort((a, b) => b.t - a.t)
    });
  }

  if ((sourceFilter === 'all' || sourceFilter === 'history') &&
      inRange(metadata?.lastSync, periodStart, periodEnd)) {
    items.push({
      type: 'history-sync',
      timestamp: metadata.lastSync,
      label: 'Synchronisation de l’historique Bluetooth',
      details: 'Dernière synchronisation enregistrée par l’application.'
    });
  }

  if (sourceFilter === 'all' || sourceFilter === 'imports') {
    for (const archive of Array.isArray(sourceArchives) ? sourceArchives : []) {
      const timestamp = Date.parse(archive?.lastImportedAt || archive?.importedAt || '');
      if (!inRange(timestamp, periodStart, periodEnd)) continue;
      items.push({
        type: 'source-import',
        timestamp,
        fileName: String(archive.fileName || 'Fichier source sans nom'),
        format: String(archive.format || 'inconnu').toUpperCase(),
        importCount: Number.isSafeInteger(archive.importCount) ? archive.importCount : 1,
        size: Number.isFinite(archive.size) ? archive.size : null
      });
    }
  }

  if (sourceFilter === 'all' || sourceFilter === 'live') {
    const sessions = new Map();
    for (const sample of Array.isArray(liveSamples) ? liveSamples : []) {
      if (!inRange(sample?.t, periodStart, periodEnd) || typeof sample.sessionId !== 'string') continue;
      if (!sessions.has(sample.sessionId)) sessions.set(sample.sessionId, []);
      sessions.get(sample.sessionId).push(sample);
    }
    for (const [sessionId, samples] of sessions) {
      samples.sort((a, b) => a.t - b.t);
      items.push({
        type: 'live-session',
        timestamp: samples[samples.length - 1].t,
        sessionId,
        sampleCount: samples.length,
        firstAt: samples[0].t,
        latestAt: samples[samples.length - 1].t
      });
    }
  }

  if (sourceFilter === 'all' || sourceFilter === 'telemetry') {
    for (const record of Array.isArray(stateTelemetry) ? stateTelemetry : []) {
      if (!inRange(record?.t, periodStart, periodEnd)) continue;
      items.push({
        type: 'state-telemetry',
        timestamp: record.t,
        rawSpeed: Number.isFinite(record.rawSpeed) ? record.rawSpeed : null,
        airChangesPerHour: Number.isFinite(record.airChangesPerHour) ? record.airChangesPerHour : null,
        airflowM3h: Number.isFinite(record.airflowM3h) ? record.airflowM3h : null,
        fixedAirflow: typeof record.fixedAirflow === 'boolean' ? record.fixedAirflow : null
      });
    }
  }

  items.sort((a, b) => b.timestamp - a.timestamp);
  return { items, totalCount: items.length, sourceFilter, periodStart, periodEnd };
}
