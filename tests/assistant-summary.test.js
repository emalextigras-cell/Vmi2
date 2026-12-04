import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVmiAssistantSummary } from '../js/modules/assistant-summary.js';

const HOUR = 3600000;
function makeHistory({ manualModes = true } = {}) {
  const start = new Date(2026, 10, 1, 0, 0, 0).getTime();
  const rows = [];
  for (let day = 0; day < 7; day++) {
    for (let hour = 0; hour < 24; hour++) {
      rows.push({
        t: start + day * 24 * HOUR + hour * HOUR,
        st: 20,
        sh: 60,
        te: 10,
        he: 50,
        tExt: 12,
        debit: 125,
        rpm: 1200,
        volumeRaw: 337,
        vmiModeRaw: manualModes ? (hour < 8 ? 1 : hour < 16 ? 2 : 3) : null,
        vmiSpeedRaw: 5,
        consTmaxRaw: 10,
        seasonRaw: 1
      });
    }
  }
  return rows;
}

test('retourne une consigne claire quand aucun historique n’est disponible', () => {
  const result = buildVmiAssistantSummary([]);
  assert.equal(result.status, 'no-data');
  assert.match(result.overview, /aucun relevé historique/i);
  assert.equal(result.sections.length, 0);
  assert.ok(result.recommendations.some(item => item.title === 'Charger un historique'));
});

test('synthétise les analyses existantes sans inventer de consommation mesurée', () => {
  const rows = makeHistory();
  const result = buildVmiAssistantSummary(rows, { targetRH: 50, minSamples: 10 });

  assert.equal(result.status, 'available');
  assert.equal(result.sampleCount, rows.length);
  for (const id of ['quality', 'hygrometry', 'time', 'speeds', 'airflow', 'seasonal', 'energy']) {
    assert.ok(result.sections.some(item => item.id === id), 'section manquante : ' + id);
  }

  const energy = result.sections.find(item => item.id === 'energy');
  assert.ok(energy.details.some(line => /kWh estimés/.test(line)));
  assert.ok(energy.details.some(line => /Cette énergie est estimée depuis le débit et la courbe constructeur/.test(line)));
  assert.ok(energy.details.some(line => /préchauffage et la consommation totale ne sont pas estimés/.test(line)));
  assert.ok(result.limits.some(line => /Aucune commande/.test(line)));
  assert.ok(!result.recommendations.some(item => /Examiner les comparaisons de vitesses/.test(item.title)));
  assert.ok(result.recommendations.some(item => item.title === 'Bilan simple de la période'));
  assert.match(result.recommendations.find(item => item.title === 'Bilan simple de la période').text, /Pas encore assez de recul pour départager les vitesses/); 
  assert.ok(!result.recommendations.some(item => /consommation réelle/i.test(item.title)));
});

test('ne confond pas le code brut Vitesse avec les modes manuels 1/2/3', () => {
  const result = buildVmiAssistantSummary(makeHistory({ manualModes: false }));
  const speedSection = result.sections.find(item => item.id === 'speeds');
  const airflowSection = result.sections.find(item => item.id === 'airflow');

  assert.match(speedSection.summary, /Aucune annotation de vitesse manuelle/);
  assert.ok(airflowSection.details.some(line => /codes « Vitesse » bruts/i.test(line)));
  assert.ok(!result.recommendations.some(item => /vitesses/i.test(item.title)));
});

test('ignore les anciens index de compteur et conserve uniquement l’estimation VMI', () => {
  const rows = makeHistory();
  const result = buildVmiAssistantSummary(rows, {
    energyReadings: [
      { id: 'legacy-meter-1', meterType: 'ventilation', t: rows[0].t, kwh: 100 },
      { id: 'legacy-meter-2', meterType: 'ventilation', t: rows.at(-1).t, kwh: 102 }
    ]
  });
  const energy = result.sections.find(item => item.id === 'energy');

  assert.ok(energy.details.some(line => /kWh estimés/.test(line)));
  assert.ok(!energy.details.some(line => /index|compteur|consommation mesurée/i.test(line)));
  assert.match(energy.title, /ventilateur/);
});

test('ne transforme pas un pic isolé plausible en conseil d’alerte', () => {
  const rows = makeHistory();
  rows[80].sh = 95;
  const result = buildVmiAssistantSummary(rows);
  assert.ok(!result.recommendations.some(item => /mesures inhabituelles|valeurs hors limites/i.test(item.title)));
  const quality = result.sections.find(item => item.id === 'quality');
  assert.ok(quality.details.some(line => /mesure\(s\) candidate\(s\) de pic isolé/.test(line)));
});

test('ne propose pas de comparer les vitesses sans comparaison horaire exploitable', () => {
  const rows = makeHistory();
  const oneDay = rows.slice(0, 24);
  const result = buildVmiAssistantSummary(oneDay);
  assert.ok(!result.recommendations.some(item => /comparaisons de vitesses/i.test(item.title)));
});


test('le bilan simple refuse de départager les vitesses avec moins de cinq jours communs', () => {
  const rows = makeHistory().slice(0, 4 * 24);
  const result = buildVmiAssistantSummary(rows);
  const balance = result.recommendations.find(item => item.title === 'Bilan simple de la période');
  assert.ok(balance);
  assert.match(balance.text, /Pas encore assez de recul pour départager les vitesses/);
  assert.ok(!result.recommendations.some(item => /Examiner les comparaisons de vitesses/.test(item.title)));
});


test('ignore un horodatage fini mais hors plage JavaScript dans la période de synthèse', () => {
  const rows = makeHistory();
  rows.push({
    t: Number.MAX_VALUE,
    st: 20,
    sh: 60,
    te: 10,
    he: 50,
    tExt: 12,
    debit: 125,
    rpm: 1200,
    vmiModeRaw: 1,
    vmiSpeedRaw: 5
  });
  const result = buildVmiAssistantSummary(rows);
  assert.equal(result.status, 'available');
  assert.match(result.period, /01\/11\/2026 au 07\/11\/2026/);
});

test('les états sans données et disponibles respectent le contrat AssistantViewModel', () => {
  const models = [
    buildVmiAssistantSummary([]),
    buildVmiAssistantSummary(makeHistory())
  ];

  for (const model of models) {
    assert.ok(['no-data', 'available', 'limited'].includes(model.status));
    assert.equal(typeof model.title, 'string');
    assert.equal(typeof model.overview, 'string');
    assert.equal(typeof model.confidence, 'string');
    assert.ok(Array.isArray(model.sections));
    assert.ok(Array.isArray(model.recommendations));
    assert.ok(Array.isArray(model.limits));
    for (const section of model.sections) {
      assert.equal(typeof section.id, 'string');
      assert.equal(typeof section.title, 'string');
      assert.equal(typeof section.status, 'string');
      assert.equal(typeof section.summary, 'string');
      assert.ok(Array.isArray(section.details));
    }
    for (const item of model.recommendations) {
      for (const key of ['priority', 'title', 'text', 'reason']) {
        assert.equal(typeof item[key], 'string');
      }
    }
  }
});


test('l’assistant distingue les mesures présentes, les trames de remplacement et les paires exploitables', () => {
  const rows = makeHistory().slice(0, 4);
  rows[0] = {
    ...rows[0],
    st: 20, sh: 50, te: 20, he: 50,
    t1: 20, h1: 50
  };
  const result = buildVmiAssistantSummary(rows);
  const quality = result.sections.find(item => item.id === 'quality');

  assert.ok(quality.details.some(line => /Mesures hygrométriques cœur présentes : 4\/4/.test(line)));
  assert.ok(quality.details.some(line => /Aucune mesure hygrométrique cœur manquante/.test(line)));
  assert.ok(quality.details.some(line => /1 trame\(s\) de remplacement/.test(line)));
  assert.ok(quality.details.some(line => /Paires hygrométriques réellement exploitables : 3\/4/.test(line)));
  assert.ok(quality.details.some(line => /Aucune valeur physiquement hors plage/.test(line)));
  assert.ok(!result.recommendations.some(item => item.title === 'Contrôler les valeurs hors limites'));
});

test('l’assistant déclenche le conseil hors plage uniquement pour les valeurs réellement invalides', () => {
  const rows = makeHistory().slice(0, 4);
  rows[0] = {
    ...rows[0],
    st: 20, sh: 50, te: 20, he: 50,
    t1: 20, h1: 50
  };
  rows[1].sh = 150;
  const result = buildVmiAssistantSummary(rows);
  const warning = result.recommendations.find(item => item.title === 'Contrôler les valeurs hors limites');

  assert.ok(warning);
  assert.match(warning.reason, /^1 relevé\(s\) contiennent/);
});


test('l’assistant ne recommande pas de comparer les modes avec moins de trois relevés par jour', () => {
  const rows = makeHistory();
  const result = buildVmiAssistantSummary(rows);
  const speeds = result.sections.find(item => item.id === 'speeds');
  assert.ok(speeds.details.some(line => /Aucune comparaison horaire entre vitesses ne satisfait/.test(line)));
  assert.ok(!result.recommendations.some(item => /Examiner les comparaisons de vitesses/.test(item.title)));
});

test('l’assistant expose les comparaisons lorsque deux créneaux ont cinq jours qualifiés', () => {
  const rows = [];
  for (let day = 0; day < 5; day++) {
    for (const hour of [6, 7, 8, 12, 13, 14]) {
      for (const mode of [1, 2]) {
        rows.push({
          t: new Date(2026, 10, 1 + day, hour, mode * 2).getTime(),
          st: 20, sh: 60 - mode, te: 12, he: 55,
          tExt: 12, debit: 120 + mode * 10, rpm: 1200 + mode * 100,
          vmiModeRaw: mode, vmiSpeedRaw: 5, consTmaxRaw: 25, seasonRaw: 1
        });
      }
    }
  }
  const result = buildVmiAssistantSummary(rows);
  const speeds = result.sections.find(item => item.id === 'speeds');
  assert.ok(speeds.details.some(line => /5 jours qualifiés/.test(line)));
  assert.ok(result.recommendations.some(item => /Examiner les comparaisons de vitesses/.test(item.title)));
});
