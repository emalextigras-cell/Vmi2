import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { buildVmiAnalysisContext } from '../js/modules/analysis-context.js';
import { buildVmiAssistantSummary } from '../js/modules/assistant-summary.js';

const HOUR = 60 * 60 * 1000;

function makeHistory(count) {
  const start = new Date(2020, 0, 1, 0, 0, 0).getTime();
  const rows = new Array(count);
  for (let i = 0; i < count; i++) {
    const timestamp = start + i * HOUR;
    const hour = Math.floor(i % 24);
    const day = Math.floor(i / 24);
    rows[i] = {
      t: timestamp,
      st: 19 + Math.sin(i / 37) * 2,
      sh: 48 + Math.sin(i / 19) * 12,
      te: 8 + Math.sin(i / 53) * 7,
      he: 55 + Math.cos(i / 29) * 15,
      tExt: 7 + Math.sin(i / 47) * 8,
      debit: 110 + (day % 3) * 25 + Math.sin(i / 11) * 4,
      rpm: 1050 + (day % 3) * 130,
      volumeRaw: 337,
      vmiModeRaw: (Math.floor(hour / 8) % 3) + 1,
      vmiSpeedRaw: 5,
      consTmaxRaw: 20,
      seasonRaw: Math.floor((new Date(timestamp).getMonth()) / 3) + 1
    };
  }
  return rows;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function measure(fn, rounds = 3) {
  fn();
  const samples = [];
  for (let i = 0; i < rounds; i++) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  return { medianMs: Number(median(samples).toFixed(2)), samplesMs: samples.map(value => Number(value.toFixed(2))) };
}

test('benchmark synthèse VMI — 8 760 et 52 000 relevés synthétiques', () => {
  const results = [];
  for (const count of [8760, 52000]) {
    const rows = makeHistory(count);
    const contextStart = performance.now();
    const context = buildVmiAnalysisContext(rows, { targetRH: 50, minSamples: 10 });
    const contextMs = Number((performance.now() - contextStart).toFixed(2));
    const single = measure(() => buildVmiAssistantSummary(rows, { targetRH: 50, minSamples: 10 }, context));
    const double = measure(() => {
      buildVmiAssistantSummary(rows, { targetRH: 50, minSamples: 10 }, context);
      return buildVmiAssistantSummary(rows, { targetRH: 50, minSamples: 10 }, context);
    });
    const result = {
      count,
      contextMs,
      oneSummary: single,
      twoSummaries: double,
      estimatedSavedMs: Number((double.medianMs - single.medianMs).toFixed(2))
    };
    results.push(result);
    console.log('VMI_ASSISTANT_BENCHMARK ' + JSON.stringify(result));
    assert.ok(buildVmiAssistantSummary(rows, { targetRH: 50, minSamples: 10 }, context).status !== 'error');
  }
  assert.equal(results.length, 2);
});
