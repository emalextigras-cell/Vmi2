import test from 'node:test';
import assert from 'node:assert/strict';
import { renderVmiAssistant } from '../js/modules/assistant-renderer.js';
import { renderVmiRecommendationList, renderVmiContextualAssistant } from '../js/modules/assistant-view.js';

function makeElement() {
  return {
    className: '',
    textContent: '',
    children: [],
    replaceChildren() { this.children = []; },
    append(...items) { this.children.push(...items); }
  };
}

test('ne modifie rien lorsque les éléments de l’assistant sont absents', () => {
  assert.doesNotThrow(() => renderVmiAssistant([], {
    documentRef: { getElementById: () => null }
  }));
});

test('affiche un état explicite lorsque l’historique est vide', () => {
  const elements = new Map([
    'assistantStatus', 'assistantOverview', 'assistantRecommendations',
    'assistantSections', 'assistantLimits'
  ].map(id => [id, makeElement()]));
  const documentRef = {
    getElementById: id => elements.get(id),
    createElement: () => makeElement()
  };

  renderVmiAssistant([], { documentRef });

  assert.match(elements.get('assistantStatus').textContent, /aucun|historique|donnée/i);
  assert.ok(elements.get('assistantRecommendations').children.length > 0);
});


test('affiche une synthèse normale avec un historique non vide', () => {
  const elements = new Map([
    'assistantStatus', 'assistantOverview', 'assistantRecommendations',
    'assistantSections', 'assistantLimits'
  ].map(id => [id, makeElement()]));
  const documentRef = {
    getElementById: id => elements.get(id),
    createElement: () => makeElement()
  };
  const start = Date.UTC(2026, 0, 1, 8);
  const history = Array.from({ length: 12 }, (_, index) => ({
    t: start + index * 60 * 60 * 1000,
    st: 20,
    sh: 50,
    te: 10,
    he: 60,
    rpm: 1200,
    mode: 2
  }));

  assert.doesNotThrow(() => renderVmiAssistant(history, { documentRef }));
  assert.match(elements.get('assistantStatus').textContent, /Analyse|partielle/i);
  assert.notEqual(elements.get('assistantOverview').textContent, '');
});

test('affiche une erreur de synthèse et transmet le message à onError', () => {
  const elements = new Map([
    'assistantStatus', 'assistantOverview', 'assistantRecommendations',
    'assistantSections', 'assistantLimits'
  ].map(id => [id, makeElement()]));
  const documentRef = {
    getElementById: id => elements.get(id),
    createElement: () => makeElement()
  };
  const brokenHistory = new Proxy([], {
    get(target, property, receiver) {
      if (property === 'length') throw new Error('historique indisponible');
      return Reflect.get(target, property, receiver);
    }
  });
  const errors = [];

  renderVmiAssistant(brokenHistory, {
    documentRef,
    onError: message => errors.push(message)
  });

  assert.match(elements.get('assistantStatus').textContent, /n’a pas pu terminer/i);
  assert.match(elements.get('assistantOverview').textContent, /historique indisponible/);
  assert.deepEqual(errors, ['Assistant VMI : historique indisponible']);
});


test('réutilise la synthèse pré-calculée sans relire ni recalculer l’historique', () => {
  const elements = new Map([
    'assistantStatus', 'assistantOverview', 'assistantRecommendations',
    'assistantSections', 'assistantLimits'
  ].map(id => [id, makeElement()]));
  const documentRef = {
    getElementById: id => elements.get(id),
    createElement: () => makeElement()
  };
  const historyMustNotBeRead = new Proxy([], {
    get(target, property, receiver) {
      if (property === 'length') throw new Error('recalcul inattendu');
      return Reflect.get(target, property, receiver);
    }
  });
  const assistantSummary = {
    status: 'available',
    title: 'Synthèse partagée',
    overview: 'Calcul effectué une seule fois pendant ce rafraîchissement.',
    confidence: 'Confiance de test',
    recommendations: [],
    sections: [],
    limits: []
  };

  renderVmiAssistant(historyMustNotBeRead, { documentRef, assistantSummary });

  assert.match(elements.get('assistantStatus').textContent, /Synthèse partagée/);
  assert.match(elements.get('assistantOverview').textContent, /une seule fois/);
});


test('rend les recommandations avec leur justification en texte, sans interpréter le contenu comme du HTML', () => {
  const container = makeElement();
  const documentRef = { createElement: tag => ({ ...makeElement(), tag }) };
  renderVmiRecommendationList(container, [{
    priority: 'à vérifier',
    title: 'Contrôler la mesure',
    text: '<img src=x onerror=alert(1)>',
    reason: 'La couverture est limitée.'
  }], { documentRef });

  assert.equal(container.children.length, 1);
  const [article] = container.children;
  assert.match(article.className, /diagnosis-item/);
  assert.equal(article.children[1].textContent, 'Contrôler la mesure');
  assert.equal(article.children[2].textContent, '<img src=x onerror=alert(1)>');
  assert.equal(article.children[3].textContent, 'Pourquoi : La couverture est limitée.');
});


test('associe le constat à des détails complémentaires de la même analyse', () => {
  const container = makeElement();
  const documentRef = { createElement: () => makeElement() };
  const finding = { code: 'air-drying-potential', title: 'Conditions souvent favorables à l’assèchement' };
  const relatedFindings = [
    finding,
    { title: 'Signal hygrométrique secondaire' }
  ];
  const assistantSummary = {
    sections: [{
      id: 'hygrometry',
      title: 'Humidité et évolution intérieure',
      summary: 'Liste des constats de la période.',
      details: [
        finding.title + ' — détail déjà affiché dans le constat',
        'Signal hygrométrique secondaire — autre constat déjà affiché',
        'Écart médian salon − air entrant : +1,2 g/m³.',
        'Les durées observées ne représentent pas une mesure continue.'
      ]
    }]
  };

  renderVmiContextualAssistant(container, finding, assistantSummary, {
    documentRef,
    relatedFindings
  });

  assert.equal(container.children.length, 1);
  const panel = container.children[0];
  assert.equal(panel.className, 'diagnosis-context');
  assert.equal(panel.children[0].textContent, 'Approfondir avec l’assistant');
  assert.equal(panel.children.at(-1).children.length, 2);
  assert.match(panel.children.at(-1).children[0].textContent, /Écart médian/);
  assert.doesNotMatch(panel.children.at(-1).children.map(item => item.textContent).join(' '), /détail déjà affiché|autre constat déjà affiché/);
});

test('ne déclenche pas de second diagnostic si aucun détail contextuel n’existe', () => {
  const container = makeElement();
  const documentRef = { createElement: () => makeElement() };

  renderVmiContextualAssistant(container, {
    code: 'unknown-finding',
    title: 'Constat futur'
  }, { sections: [] }, { documentRef });

  assert.equal(container.children.length, 1);
  assert.match(container.children[0].children.at(-1).children[0].textContent, /Aucun détail complémentaire/);
});
