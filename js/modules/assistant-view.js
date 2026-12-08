/** @typedef {import('../types/vmi-types.js').AssistantSummary} AssistantSummary */

/**
 * Rend une liste de recommandations avec leur justification.
 * Les contenus dynamiques sont toujours insérés via textContent.
 * @param {HTMLElement|null} container Conteneur cible.
 * @param {Array<{priority:string,title:string,text:string,reason:string}>} items Recommandations calculées.
 * @param {{documentRef?:Document}} [options] Document cible injectable pour les tests.
 */
export function renderVmiRecommendationList(container, items, { documentRef = globalThis.document } = {}) {
  if (!container || !documentRef?.createElement) return;
  container.replaceChildren();
  (Array.isArray(items) ? items : []).forEach(item => {
    if (!item || typeof item !== 'object') return;
    const article = documentRef.createElement('article');
    const tag = documentRef.createElement('span');
    const heading = documentRef.createElement('h4');
    const detail = documentRef.createElement('p');
    const reason = documentRef.createElement('p');
    article.className = 'diagnosis-item ' +
      (item.priority === 'prioritaire' ? 'diagnosis-caution'
        : item.priority === 'favorable' ? 'diagnosis-positive' : '');
    tag.className = 'diagnosis-tag';
    tag.textContent = String(item.priority || 'information');
    heading.textContent = String(item.title || 'Recommandation');
    detail.textContent = String(item.text || 'Détail non disponible.');
    reason.className = 'diagnosis-action';
    reason.textContent = 'Pourquoi : ' + String(item.reason || 'Justification non disponible.');
    article.append(tag, heading, detail, reason);
    container.append(article);
  });
}

// Mapping explicite : un nouveau code de constat doit être associé volontairement à un contexte.
const ASSISTANT_SECTION_BY_FINDING_CODE = Object.freeze({
  'coverage-limited': 'quality',
  'air-drying-potential': 'hygrometry',
  'air-moisture-potential': 'hygrometry',
  'mixed-air-conditions': 'hygrometry',
  'hourly-comparison-limited': 'time',
  'trend-insufficient-data': 'hygrometry',
  'trend-calendar-span-limited': 'hygrometry',
  'indoor-moisture-rising': 'hygrometry',
  'indoor-moisture-falling': 'hygrometry',
  'trend-not-sustained': 'hygrometry',
  'favorable-time-window': 'time'
});

/**
 * Affiche un approfondissement lié au constat, depuis les détails déjà calculés
 * pour la même période. Aucun second diagnostic ni commande VMI n'est déclenché.
 * @param {HTMLElement|null} container Carte de constat.
 * @param {{code?:string,title?:string}} finding Constat sélectionné.
 * @param {{sections?:Array<{id:string,title:string,summary:string,details:string[]}>}|null} assistantSummary Synthèse locale déjà calculée.
 * @param {{documentRef?:Document,relatedFindings?:Array<{title?:string}>}} [options]
 */
export function renderVmiContextualAssistant(container, finding, assistantSummary, {
  documentRef = globalThis.document,
  relatedFindings = []
} = {}) {
  if (!container || !finding || !documentRef?.createElement) return;

  const sectionId = ASSISTANT_SECTION_BY_FINDING_CODE[finding.code];
  const section = Array.isArray(assistantSummary?.sections)
    ? assistantSummary.sections.find(item => item?.id === sectionId)
    : null;
  const details = documentRef.createElement('details');
  const summary = documentRef.createElement('summary');
  const intro = documentRef.createElement('p');
  const heading = documentRef.createElement('h5');
  const list = documentRef.createElement('ul');
  details.className = 'diagnosis-context';
  summary.textContent = 'Approfondir avec l’assistant';
  intro.textContent = 'Éléments complémentaires issus des mêmes résultats et de la même période. Aucun second diagnostic n’est calculé.';
  heading.textContent = section?.title || 'Contexte complémentaire';

  const findingTitles = new Set(
    [finding, ...(Array.isArray(relatedFindings) ? relatedFindings : [])]
      .map(item => item?.title)
      .filter(title => typeof title === 'string' && title.length)
  );
  const supplementalDetails = Array.isArray(section?.details)
    ? section.details.filter(line => typeof line === 'string' &&
      ![...findingTitles].some(title => line.startsWith(title + ' — ')))
    : [];

  if (section?.summary && section.id !== 'hygrometry' &&
      ![...findingTitles].some(title => section.summary.includes(title))) {
    const sectionSummary = documentRef.createElement('p');
    sectionSummary.textContent = section.summary;
    details.append(summary, intro, heading, sectionSummary);
  } else {
    details.append(summary, intro, heading);
  }

  if (supplementalDetails.length) {
    supplementalDetails.forEach(line => {
      const item = documentRef.createElement('li');
      item.textContent = line;
      list.append(item);
    });
  } else {
    const empty = documentRef.createElement('li');
    empty.textContent = 'Aucun détail complémentaire n’est disponible pour ce constat dans cette période.';
    list.append(empty);
  }
  details.append(list);
  container.append(details);
}

/**
 * Projection pure du résultat de l'assistant vers le DOM.
 * Ce module ne calcule aucun diagnostic et ne dépend ni du Bluetooth ni du stockage.
 * @param {Omit<AssistantSummary, 'status'> & {status:string}} result Résultat métier déjà calculé.
 * @param {{documentRef?: Document}} [options] Document cible, injectable pour les tests.
 * @returns {void}
 */
export function renderVmiAssistantView(result, { documentRef = globalThis.document } = {}) {
  const get = id => documentRef?.getElementById?.(id);
  const status = get('assistantStatus');
  const overview = get('assistantOverview');
  const recommendations = get('assistantRecommendations');
  const sections = get('assistantSections');
  const limits = get('assistantLimits');
  if (!status || !overview || !recommendations || !sections || !limits) return;

  status.className = result.status === 'available'
    ? 'advice good'
    : result.status === 'no-data' || result.status === 'error' ? 'advice warn' : 'advice';
  status.textContent = result.title + (result.confidence ? ' · ' + result.confidence : '');
  overview.textContent = result.overview;

  renderVmiRecommendationList(recommendations, result.recommendations, { documentRef });

  sections.replaceChildren();
  (result.sections || []).forEach(item => {
    const details = documentRef.createElement('details');
    const summary = documentRef.createElement('summary');
    const paragraph = documentRef.createElement('p');
    const list = documentRef.createElement('ul');
    details.className = 'assistant-detail';
    summary.textContent = item.title + ' · ' + item.status;
    paragraph.textContent = item.summary;
    (item.details || []).forEach(line => {
      const li = documentRef.createElement('li');
      li.textContent = line;
      list.append(li);
    });
    details.append(summary, paragraph, list);
    sections.append(details);
  });

  limits.replaceChildren();
  (result.limits || []).forEach(line => {
    const li = documentRef.createElement('li');
    li.textContent = line;
    limits.append(li);
  });
}
