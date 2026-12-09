const wiredDocuments = new WeakSet();

function closeTooltip(details) {
  details.open = false;
  const trigger = details.querySelector('summary');
  if (trigger) {
    trigger.setAttribute('aria-label', 'Afficher l’explication');
    trigger.title = 'Afficher l’explication';
  }
}

function bindTooltipDismissal(documentRef) {
  if (wiredDocuments.has(documentRef)) return;
  wiredDocuments.add(documentRef);

  documentRef.addEventListener('click', event => {
    documentRef.querySelectorAll('details.info-tooltip[open]').forEach(details => {
      if (!details.contains(event.target)) closeTooltip(details);
    });
  });

  documentRef.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const openTooltips = [...documentRef.querySelectorAll('details.info-tooltip[open]')];
    if (!openTooltips.length) return;
    openTooltips.forEach(closeTooltip);
    openTooltips.at(-1).querySelector('summary')?.focus();
  });

  const MutationObserverClass = documentRef.defaultView?.MutationObserver;
  if (MutationObserverClass && documentRef.documentElement) {
    const observer = new MutationObserverClass(() => {
      if (documentRef.querySelector('[data-info-tooltip]')) enhanceInfoTooltips(documentRef);
    });
    observer.observe(documentRef.documentElement, { childList: true, subtree: true });
  }
}

/**
 * Replaces explicitly marked explanatory paragraphs with accessible, tap-to-open help.
 * Results, statuses and warnings remain untouched unless explicitly marked in the HTML.
 * @param {Document} documentRef
 * @returns {number} Number of explanatory paragraphs converted.
 */
export function enhanceInfoTooltips(documentRef = document) {
  if (!documentRef?.querySelectorAll) return 0;
  bindTooltipDismissal(documentRef);

  const targets = Array.from(documentRef.getElementsByTagName('*')).filter(target => target.hasAttribute('data-info-tooltip'));
  targets.forEach(target => {
    const details = documentRef.createElement('details');
    details.className = 'info-tooltip';

    const trigger = documentRef.createElement('summary');
    trigger.className = 'info-tooltip-trigger';
    trigger.textContent = 'i';
    trigger.setAttribute('aria-label', 'Afficher l’explication');
    trigger.title = 'Afficher l’explication';

    const content = documentRef.createElement('div');
    content.className = 'info-tooltip-content';
    const parent = target.parentNode;
    if (!parent) return;

    target.removeAttribute('data-info-tooltip');
    parent.replaceChild(details, target);
    content.append(target);
    details.append(trigger, content);

    details.addEventListener('toggle', () => {
      const label = details.open ? 'Masquer l’explication' : 'Afficher l’explication';
      trigger.setAttribute('aria-label', label);
      trigger.title = label;
    });
  });

  return targets.length;
}
