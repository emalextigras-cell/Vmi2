import test from 'node:test';
import assert from 'node:assert/strict';
import { renderTemporalAnalysisDetails } from '../js/modules/temporal-analysis-renderer.js';
import {
  analyzeHourlyProfile24h,
  summarizeDailyPairedHygrometry,
  summarizeSeasonalPairedHygrometry
} from '../js/modules/analysis.js';

function node(tagName) {
  return {
    tagName,
    namespaceURI: tagName === 'svg' ? 'http://www.w3.org/2000/svg' : undefined,
    children: [],
    attributes: {},
    textContent: '',
    className: '',
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    setAttribute(name, value) { this.attributes[name] = value; }
  };
}

function documentStub() {
  const elements = new Map([
    ['hourlyProfile24h', node('div')],
    ['dailyPairedHygrometry', node('div')],
    ['seasonalPairedHygrometry', node('div')]
  ]);
  return {
    elements,
    documentRef: {
      getElementById: id => elements.get(id) || null,
      createElement: tag => node(tag),
      createElementNS: (namespace, tag) => {
        const created = node(tag);
        created.namespaceURI = namespace;
        return created;
      }
    }
  };
}

const sample = (month, day, hour, minute = 0) => ({
  t: new Date(2026, month - 1, day, hour, minute).getTime(),
  st: 20, sh: 60, te: 10, he: 40
});

test('le rendu temporel produit un graphique SVG et les tableaux horaires, journaliers et saisonniers', () => {
  const rows = [];
  for (const [month, day] of [[1, 10], [1, 11], [4, 10], [4, 11], [7, 10], [7, 11], [10, 10], [10, 11]]) {
    for (let hour = 0; hour < 24; hour++) {
      rows.push(sample(month, day, hour));
    }
  }
  const context = {
    hourlyProfile24h: analyzeHourlyProfile24h(rows),
    dailyPairedHygrometry: summarizeDailyPairedHygrometry(rows),
    seasonalPairedHygrometry: summarizeSeasonalPairedHygrometry(rows)
  };
  const { elements, documentRef } = documentStub();

  renderTemporalAnalysisDetails(context, { documentRef, format: value => String(value) });

  const hourlyChildren = elements.get('hourlyProfile24h').children;
  assert.ok(hourlyChildren.some(child => child.tagName === 'svg'));
  assert.ok(hourlyChildren.some(child => child.tagName === 'details'));
  assert.match(hourlyChildren[0].textContent, /Période commune/);
  const dailyChildren = elements.get('dailyPairedHygrometry').children;
  const seasonalChildren = elements.get('seasonalPairedHygrometry').children;
  assert.ok(dailyChildren.some(child => child.tagName === 'div'));
  assert.ok(seasonalChildren.some(child => child.tagName === 'div'));
  assert.match(dailyChildren[0].textContent, /Période commune/);
  assert.match(seasonalChildren[0].textContent, /Période commune/);
  const seasonalWrapper = seasonalChildren.find(child => child.tagName === 'div');
  const seasonalTable = seasonalWrapper.children[0];
  assert.equal(seasonalTable.children[1].children.length, 4);
});


test('le profil 24 h expose la période et la couverture en excluant les trous de plus de deux heures', () => {
  const rows = [
    sample(11, 10, 8),
    sample(11, 10, 9),
    sample(11, 10, 12),
    sample(11, 10, 13)
  ];
  const { coverage } = analyzeHourlyProfile24h(rows);

  assert.equal(coverage.sampleCount, 4);
  assert.equal(coverage.dayCount, 1);
  assert.equal(coverage.daysWithAtLeastThreeSamples, 1);
  assert.equal(coverage.observedHours, 2);
  assert.equal(coverage.spanHours, 5);
  assert.equal(coverage.coveragePercent, 40);
  assert.equal(coverage.excludedGapCount, 1);
  assert.equal(coverage.maxGapHours, 2);
});

test('le rendu reste explicite lorsque les données temporelles sont absentes', () => {
  const { elements, documentRef } = documentStub();
  const empty = {
    hourlyProfile24h: analyzeHourlyProfile24h([]),
    dailyPairedHygrometry: summarizeDailyPairedHygrometry([]),
    seasonalPairedHygrometry: summarizeSeasonalPairedHygrometry([])
  };

  renderTemporalAnalysisDetails(empty, { documentRef });
  assert.ok(elements.get('hourlyProfile24h').children.length > 0);
  assert.ok(elements.get('dailyPairedHygrometry').children.length > 0);
  assert.ok(elements.get('seasonalPairedHygrometry').children.length > 0);
});
