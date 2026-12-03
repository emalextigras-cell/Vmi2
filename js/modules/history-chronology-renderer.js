/**
 * Rendu de la chronologie de l'historique.
 * Les lignes de mesure restent repliées ; les événements et les provenances sont distincts.
 */

/** @param {Document} doc @param {string} tag @param {string} text */
function textElement(doc, tag, text) {
  const node = doc.createElement(tag);
  node.textContent = text;
  return node;
}

/** @param {number|null|undefined} value @param {(value:number)=>string} format @param {string} unit */
function valueUnit(value, format, unit) {
  return Number.isFinite(value) ? format(value) + ' ' + unit : '–';
}

/** @param {Document} doc @param {string[]} headings @param {string[][]} rows */
function table(doc, headings, rows) {
  const wrapper = doc.createElement('div');
  wrapper.className = 'chart-table-scroll';
  const tableNode = doc.createElement('table');
  const head = doc.createElement('thead');
  const header = doc.createElement('tr');
  headings.forEach(label => header.append(textElement(doc, 'th', label)));
  head.append(header);
  const body = doc.createElement('tbody');
  rows.forEach(values => {
    const row = doc.createElement('tr');
    values.forEach((value, index) => row.append(textElement(doc, index === 0 ? 'th' : 'td', value)));
    body.append(row);
  });
  tableNode.append(head, body);
  wrapper.append(tableNode);
  return wrapper;
}

function sourceLabel(item) {
  if (item.importedCount && item.unknownCount) return 'Import VMI+ et origine non documentée';
  if (item.importedCount) return 'Import VMI+';
  return 'Origine non documentée';
}

/**
 * @param {Document} doc
 * @param {Record<string, any>} item
 * @param {(timestamp:number)=>string} formatDate
 * @param {(value:number)=>string} formatNumber
 */
function renderHistoryDay(doc, item, formatDate, formatNumber) {
  const details = doc.createElement('details');
  details.className = 'history-day';
  const summary = [
    formatDate(item.timestamp),
    item.sampleCount + ' relevé(s)',
    sourceLabel(item),
    item.fixedCount ? item.fixedCount + ' date(s) corrigée(s)' : '',
    item.partialCount ? item.partialCount + ' transfert(s) partiel(s)' : ''
  ].filter(Boolean).join(' · ');
  details.append(textElement(doc, 'summary', summary));
  const latestRecord = item.records.reduce((latest, record) =>
    !latest || record.t > latest.t ? record : latest, null);
  const latestReadings = latestRecord ? [
    Number.isFinite(latestRecord.st) ? 'Salon ' + valueUnit(latestRecord.st, formatNumber, '°C') : '',
    Number.isFinite(latestRecord.sh) ? 'HR salon ' + valueUnit(latestRecord.sh, formatNumber, '%') : '',
    Number.isFinite(latestRecord.te) ? 'Air entrant ' + valueUnit(latestRecord.te, formatNumber, '°C') : '',
    Number.isFinite(latestRecord.he) ? 'HR entrant ' + valueUnit(latestRecord.he, formatNumber, '%') : ''
  ].filter(Boolean) : [];
  details.append(textElement(doc, 'p', latestReadings.length
    ? 'Dernier relevé du jour : ' + latestReadings.join(' · ') + '.'
    : 'Aucune mesure thermique ou hygrométrique disponible dans les lignes de cette journée.'));
  details.append(textElement(doc, 'p',
    'Période de la journée : ' + formatDate(item.firstAt) + ' → ' + formatDate(item.latestAt) +
    '. Les lignes sans archive source ne sont pas assimilées automatiquement à du Bluetooth.'));
  const rows = item.records.map(record => {
    const provenance = record.sourceArchiveId || record.sourceFileName
      ? 'Import VMI+ · ' + (record.sourceFileName || String(record.sourceArchiveId).slice(0, 12))
      : 'Origine non documentée';
    const dateInfo = record.fixed === true
      ? 'Date corrigée' + (record.rk ? ' · brute : ' + record.rk : '')
      : record.rk ? 'Date brute : ' + record.rk : 'Horodatage stocké';
    const state = [
      dateInfo,
      record.syncPartial === true ? 'Transfert partiel' : '',
      typeof record.boost === 'boolean' ? 'Boost ' + (record.boost ? 'actif' : 'arrêté') : ''
    ].filter(Boolean).join(' · ');
    return [
      formatDate(record.t), provenance,
      valueUnit(record.st, formatNumber, '°C'),
      valueUnit(record.sh, formatNumber, '%'),
      valueUnit(record.te, formatNumber, '°C'),
      valueUnit(record.he, formatNumber, '%'),
      Number.isFinite(record.vmiModeRaw) ? String(record.vmiModeRaw) : '–',
      Number.isFinite(record.vmiSpeedRaw) ? String(record.vmiSpeedRaw) : '–',
      state
    ];
  });
  details.append(table(doc,
    ['Date / heure', 'Provenance', 'T° salon', 'HR salon', 'T° air entrant', 'HR air entrant',
      'Mode manuel', 'Code vitesse brut', 'Horodatage / état'],
    rows));
  return details;
}

/**
 * @param {Document} doc
 * @param {Record<string, any>} item
 * @param {(timestamp:number)=>string} formatDate
 */
function renderEvent(doc, item, formatDate) {
  const article = doc.createElement('article');
  article.className = 'history-event history-event-' + item.type;
  const heading = doc.createElement('h4');
  const detail = doc.createElement('p');
  if (item.type === 'history-sync') {
    heading.textContent = 'Synchronisation de l’historique Bluetooth';
    detail.textContent = 'Dernière synchronisation enregistrée le ' + formatDate(item.timestamp) +
      '. Cet événement ne correspond pas à une capture de capteurs live.';
  } else if (item.type === 'source-import') {
    heading.textContent = 'Import VMI+ · ' + item.fileName;
    detail.textContent = item.format + ' · ' + item.importCount + ' importation(s) · ' +
      formatDate(item.timestamp) + (item.size == null ? '' : ' · ' + item.size + ' octets');
  } else if (item.type === 'live-session') {
    heading.textContent = 'Capture Bluetooth des capteurs · session ' + item.sessionId.slice(0, 8);
    detail.textContent = item.sampleCount + ' échantillon(s) à cadence prévue de 5 min · ' +
      formatDate(item.firstAt) + ' → ' + formatDate(item.latestAt) +
      '. Ces échantillons restent distincts de l’historique VMI+.';
  } else {
    heading.textContent = 'Transition d’état Bluetooth';
    detail.textContent = 'Code vitesse brut : ' + (item.rawSpeed == null ? '–' : item.rawSpeed) +
      ' · Renouvellement transmis : ' + (item.airChangesPerHour == null ? '–' : item.airChangesPerHour + ' vol/h') +
      ' · Débit théorique : ' + (item.airflowM3h == null ? '–' : item.airflowM3h + ' m³/h') +
      ' · ' + formatDate(item.timestamp) +
      '. Le code vitesse brut n’est pas assimilé au mode manuel 1, 2 ou 3.';
    if (item.fixedAirflow != null) detail.textContent += ' · Débit fixe : ' + (item.fixedAirflow ? 'oui' : 'non');
  }
  article.append(heading, detail);
  return article;
}

/**
 * @param {{items:Array<Record<string, any>>,totalCount:number}} chronology
 * @param {{documentRef?:Document,formatDate?:(timestamp:number)=>string,formatNumber?:(value:number)=>string}} [options]
 */
export function renderHistoryChronology(chronology, {
  documentRef = globalThis.document,
  formatDate = timestamp => new Date(timestamp).toLocaleString('fr-FR'),
  formatNumber = value => Number(value).toLocaleString('fr-FR', { maximumFractionDigits: 1 })
} = {}) {
  const container = documentRef.getElementById('historyChronology');
  if (!container) return;
  container.replaceChildren();
  container.append(textElement(documentRef, 'p',
    chronology.totalCount + ' élément(s) chronologique(s) · relevés journaliers repliés · sources séparées.'));
  if (!chronology.items.length) {
    container.append(textElement(documentRef, 'p', 'Aucun relevé ou événement pour cette période et ce filtre.'));
    return;
  }
  const visible = chronology.items.slice(0, 100);
  if (chronology.totalCount > visible.length) {
    container.append(textElement(documentRef, 'p',
      'Les 100 événements les plus récents sont affichés sur ' + chronology.totalCount +
      '. Réduis la période pour explorer les éléments plus anciens.'));
  }
  for (const item of visible) {
    container.append(item.type === 'history-day'
      ? renderHistoryDay(documentRef, item, formatDate, formatNumber)
      : renderEvent(documentRef, item, formatDate));
  }
}
