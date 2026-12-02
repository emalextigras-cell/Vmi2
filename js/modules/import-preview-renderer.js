/**
 * Affiche un aperçu VMI+ avant toute intégration dans l'historique normalisé.
 * Le fichier source est déjà archivé ; ce rendu ne déclenche aucune écriture de relevés.
 */

/** @param {Document} doc @param {string} tag @param {string} text */
function nodeText(doc, tag, text) {
  const node = doc.createElement(tag);
  node.textContent = text;
  return node;
}

/** @param {Document} doc @param {string} title @param {string[]} lines */
function appendList(doc, container, title, lines) {
  const section = doc.createElement('section');
  section.className = 'import-preview-group';
  section.append(nodeText(doc, 'h4', title));
  if (!lines.length) {
    section.append(nodeText(doc, 'p', 'Aucun élément détecté.'));
  } else {
    const list = doc.createElement('ul');
    lines.forEach(line => list.append(nodeText(doc, 'li', line)));
    section.append(list);
  }
  container.append(section);
}

/**
 * @param {Record<string, any>|null} preview
 * @param {{documentRef?:Document}} [options]
 */
export function renderImportPreview(preview, { documentRef = globalThis.document } = {}) {
  const container = documentRef.getElementById('importPreview');
  const confirmButton = /** @type {HTMLButtonElement|null} */ (documentRef.getElementById('confirmImport'));
  const cancelButton = /** @type {HTMLButtonElement|null} */ (documentRef.getElementById('cancelImport'));
  if (!container || !confirmButton || !cancelButton) return;

  container.replaceChildren();
  if (!preview) {
    container.hidden = true;
    confirmButton.hidden = true;
    confirmButton.disabled = true;
    cancelButton.hidden = true;
    return;
  }

  container.hidden = false;
  confirmButton.hidden = false;
  cancelButton.hidden = false;
  confirmButton.disabled = !Array.isArray(preview.parsed?.records) || preview.parsed.records.length === 0;

  const archive = preview.archive || {};
  const parsed = preview.parsed || {};
  const description = preview.columnDescription || {};
  container.append(nodeText(documentRef, 'h3', 'Aperçu du fichier archivé'));
  container.append(nodeText(documentRef, 'p',
    String(archive.fileName || 'Fichier sans nom') + ' · ' +
    String(archive.format || 'format inconnu').toUpperCase() + ' · ' +
    Number(archive.size || 0).toLocaleString('fr-FR') + ' octets · SHA-256 ' +
    String(archive.id || '').slice(0, 16) + '…'));
  container.append(nodeText(documentRef, 'p',
    'En-tête détecté à la ligne ' + (Number.isInteger(preview.headerIndex) ? preview.headerIndex + 1 : 'inconnue') +
    ' · ' + (description.headerColumnCount || 0) + ' colonnes.'));
  const range = preview.dateRange;
  container.append(nodeText(documentRef, 'p',
    range?.firstAt != null && range?.latestAt != null
      ? 'Période des dates analysables : ' + new Date(range.firstAt).toLocaleString('fr-FR') +
        ' → ' + new Date(range.latestAt).toLocaleString('fr-FR') + '.'
      : 'Aucune date exploitable pour établir une période.'));

  appendList(documentRef, container, 'Comptage du fichier', [
    (parsed.rowCount || 0) + ' ligne(s) après l’en-tête',
    (parsed.records?.length || 0) + ' relevé(s) parsé(s), avant contrôle d’admissibilité',
    (parsed.blankRows || 0) + ' ligne(s) vide(s)',
    (parsed.invalidDateRows || 0) + ' date(s) invalides',
    (parsed.noMeasurementRows || 0) + ' ligne(s) sans mesure'
  ]);

  const recognized = (description.recognized || []).map(column =>
    column.label + ' · colonne ' + (column.index + 1) + ' (' + column.header + ', ' +
    (column.source === 'group' ? 'ligne de groupe' : 'nom d’en-tête') + ')');
  appendList(documentRef, container, 'Colonnes reconnues explicitement', recognized);

  const fallback = (description.fallback || []).slice(0, 15).map(column =>
    column.label + ' · colonne ' + (column.index + 1) +
    (column.header ? ' (' + column.header + ')' : ' (en-tête vide)'));
  if ((description.fallback || []).length > 15) {
    fallback.push((description.fallback.length - 15) + ' autre(s) position(s) de secours non affichée(s).');
  }
  appendList(documentRef, container, 'Positions de secours utilisées', fallback);

  const duplicates = (description.duplicateHeaders || []).map(column =>
    '« ' + column.header + ' » · colonnes ' + column.indices.map(index => index + 1).join(', ') +
    (column.disambiguatedByGroups
      ? ' · groupes : ' + column.groupLabels.join(' / ')
      : ' · aucune ligne de groupe pour lever l’ambiguïté'));
  appendList(documentRef, container, 'En-têtes répétés à vérifier', duplicates);

  const conflicts = parsed.conflictingTimestampCount || 0;
  container.append(nodeText(documentRef, 'p',
    (parsed.duplicateTimestampCount || 0) + ' groupe(s) d’horodatages répétés, dont ' +
    conflicts + ' contradictoire(s) (' + (preview.conflictingRecordCount || 0) +
    ' ligne(s)). Les groupes contradictoires ne seront pas fusionnés dans l’historique.'));
  container.append(nodeText(documentRef, 'p',
    'Aucun relevé n’a encore été ajouté à l’historique. Le fichier original est archivé et reste disponible, même si tu annules cet import.'));
}
