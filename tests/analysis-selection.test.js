import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { selectAnalysisRange } from '../js/modules/analysis-selection.js';

const HOUR = 60 * 60 * 1000;

function makeHistory(days = 20) {
  const start = new Date(2026, 0, 1, 12).getTime();
  return Array.from({ length: days }, (_, day) => ({
    t: start + day * 24 * HOUR,
    st: 20,
    sh: 55,
    te: 10,
    he: 45
  }));
}

test('la période des analyses est indépendante et vaut 7 jours par défaut', () => {
  const history = makeHistory();
  const latest = history.at(-1).t;
  const analysis = selectAnalysisRange(history, { maxTimestamp: latest });

  assert.ok(analysis.length < history.length);
  assert.equal(analysis.at(-1).t, latest);
  assert.ok(analysis[0].t >= latest - 7 * 24 * HOUR);
  assert.ok(analysis[0].t < latest - 6 * 24 * HOUR);
});

test('les fenêtres 24 h, 7 jours et 30 jours sont ancrées sur le dernier relevé', () => {
  const history = makeHistory(40);
  const latest = history.at(-1).t;

  for (const [period, days] of [['24h', 1], ['7d', 7], ['30d', 30]]) {
    const rows = selectAnalysisRange(history, { period, maxTimestamp: latest });
    assert.ok(rows.length > 0);
    assert.equal(rows.at(-1).t, latest);
    assert.ok(rows[0].t >= latest - days * 24 * HOUR);
    assert.ok(rows[0].t < latest - (days - 1) * 24 * HOUR);
  }
});

test('la vue saisonnière conserve tout l’historique admissible', () => {
  const history = makeHistory();
  const rows = selectAnalysisRange(history, { period: 'season', maxTimestamp: history.at(-1).t });
  assert.equal(rows.length, history.length);
});

test('la période personnalisée inclut les journées de début et de fin', () => {
  const history = makeHistory(10);
  const rows = selectAnalysisRange(history, {
    period: 'custom',
    customStart: '2026-01-03',
    customEnd: '2026-01-05',
    maxTimestamp: history.at(-1).t
  });
  assert.deepEqual(rows.map(row => new Date(row.t).getDate()), [3, 4, 5]);
});

test('une plage personnalisée invalide ou inversée ne sélectionne aucun relevé', () => {
  const history = makeHistory();
  assert.deepEqual(selectAnalysisRange(history, {
    period: 'custom', customStart: '2026-02-30', customEnd: '2026-03-01',
    maxTimestamp: history.at(-1).t
  }), []);
  assert.deepEqual(selectAnalysisRange(history, {
    period: 'custom', customStart: '2026-01-06', customEnd: '2026-01-05',
    maxTimestamp: history.at(-1).t
  }), []);
});


const QUARANTINED_ARCHIVE_ID = '6192a3f4e9f5a0b4abbecaeb8e784155c9b9d4f914093073a97ebe51de6d016a';
const QUARANTINED_FILE = '00_A0_50_48_B4_A3-2026-11-08-21_06.xlsx';

function makeQuarantineRecord(sourceRow, overrides = {}) {
  const minuteOffset = sourceRow - 5;
  const date = new Date(Date.UTC(2026, 5, 11, 0, 47 + minuteOffset, 33));
  const pad = value => String(value).padStart(2, '0');
  return {
    t: date.getTime(),
    rk: `11/06/2026 ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`,
    sourceArchiveId: QUARANTINED_ARCHIVE_ID,
    sourceFileName: QUARANTINED_FILE,
    sourceRow,
    ...overrides
  };
}

test('exclut analytiquement les seules lignes 5 à 81 de l’archive XLSX identifiée', () => {
  const quarantined = makeQuarantineRecord(5);
  const afterRange = makeQuarantineRecord(82);
  const otherArchive = makeQuarantineRecord(5, {
    sourceArchiveId: 'another-archive',
    sourceFileName: 'another.csv'
  });
  const sameHashDifferentName = makeQuarantineRecord(5, {
    sourceFileName: 'renamed.xlsx'
  });
  const rows = [quarantined, afterRange, otherArchive, sameHashDifferentName];

  const selected = selectAnalysisRange(rows, {
    period: 'season',
    maxTimestamp: Date.UTC(2026, 11, 31)
  });

  assert.equal(selected.length, 3);
  assert.ok(selected.includes(afterRange));
  assert.ok(selected.includes(otherArchive));
  assert.ok(selected.includes(sameHashDifferentName));
  assert.equal(rows.length, 4);
  assert.equal(Object.hasOwn(quarantined, 'analysisExcluded'), false);
});

test('résume les 77 lignes quarantainées sans modifier les relevés', async () => {
  const { summarizeKnownAnalysisExclusions } = await import('../js/modules/analysis-exclusions.js');
  const rows = Array.from({ length: 77 }, (_, index) => makeQuarantineRecord(index + 5));
  const before = rows.map(row => ({ ...row }));

  const summary = summarizeKnownAnalysisExclusions(rows);

  assert.equal(summary.count, 77);
  assert.deepEqual(summary.archives, [{
    fileName: QUARANTINED_FILE,
    firstSourceRow: 5,
    lastSourceRow: 81,
    reason: 'duplicate-cross-archive-sequence',
    description: 'Séquence strictement identique retrouvée dans une archive CSV à une date calendaire différente.',
    count: 77
  }]);
  assert.deepEqual(rows, before);
});


test('la quarantaine analytique est aussi appliquée aux graphiques et à l’export CSV, sans retirer les lignes de l’historique', async () => {
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');

  assert.match(app, /history:data,sourceArchives,liveSamples,stateTelemetry,metadata:meta/);
  assert.match(app, /renderCharts\(filterAnalyticallyEligibleRecords\(data\),selectedDate,\$\);/);
  assert.match(app, /const dateOrder=isCsvFile\(sourceFile\.name\)\?'day-first':'month-first';/);
  assert.match(app, /parseVmiImportRows\(rows\.slice\(headerIndex\+1\),spreadsheet,columnMapping,\{sourceRowOffset:headerIndex\+2,dateOrder\}\)/);

  const exportStart = app.indexOf("$('expHist').onclick=");
  const exportEnd = app.indexOf('async function exportBackup()', exportStart);
  assert.ok(exportStart >= 0 && exportEnd > exportStart);
  const exportHandler = app.slice(exportStart, exportEnd);
  assert.match(exportHandler, /const eligibleRows=filterRawDateHistory\(hist,MIN_VALID\)/);
  assert.match(exportHandler, /const rows=filterAnalyticallyEligibleRecords\(eligibleRows\)/);
  assert.match(exportHandler, /const excludedCount=eligibleRows\.length-rows\.length/);
});

test('ancre les fenêtres relatives sur le dernier relevé non quarantainé', () => {
  const legitimate = makeHistory(10);
  const quarantinedLatest = makeQuarantineRecord(5, {
    t: new Date(2026, 11, 30, 12).getTime()
  });
  const history = [...legitimate, quarantinedLatest];
  const rows = selectAnalysisRange(history, {
    period: '7d',
    maxTimestamp: new Date(2026, 11, 31, 23, 59, 59).getTime()
  });

  assert.equal(rows.length, 7);
  assert.equal(rows.at(-1), legitimate.at(-1));
  assert.ok(rows.every(row => legitimate.includes(row)));
  assert.equal(history.length, 11);
});
