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
