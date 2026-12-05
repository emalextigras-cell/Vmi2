import test from 'node:test';
import assert from 'node:assert/strict';
import { renderHistoryChronology } from '../js/modules/history-chronology-renderer.js';

function node(tagName) {
  return {
    tagName, children: [], attributes: {}, textContent: '', className: '',
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    setAttribute(name, value) { this.attributes[name] = value; }
  };
}

function documentStub() {
  const container = node('div');
  return {
    container,
    documentRef: {
      getElementById: id => id === 'historyChronology' ? container : null,
      createElement: tag => node(tag)
    }
  };
}

test('le rendu expose les journées repliées et les événements de sources distinctes', () => {
  const { container, documentRef } = documentStub();
  const chronology = {
    totalCount: 2,
    items: [
      { type: 'live-session', timestamp: 2000, sessionId: 'session-123', sampleCount: 2, firstAt: 1500, latestAt: 2000 },
      {
        type: 'history-day', timestamp: 1000, date: '2026-12-01',
        sampleCount: 1, firstAt: 900, latestAt: 1000,
        importedCount: 0, unknownCount: 1, fixedCount: 1, partialCount: 0,
        records: [{ t: 1000, st: 20, sh: 55, te: 10, he: 45, fixed: true, rk: '01/12/2026 10:00:00' }]
      }
    ]
  };
  renderHistoryChronology(chronology, {
    documentRef,
    formatDate: timestamp => String(timestamp),
    formatNumber: value => String(value)
  });

  assert.equal(container.children.length, 3);
  assert.equal(container.children[1].tagName, 'article');
  assert.match(container.children[1].children[0].textContent, /Capture Bluetooth des capteurs/);
  assert.equal(container.children[2].tagName, 'details');
  assert.match(container.children[2].children[0].textContent, /Origine non documentée/);
  assert.match(container.children[2].children[1].textContent, /Dernier relevé du jour : Salon 20 °C · HR salon 55 %/);
  const tableWrapper = container.children[2].children[3];
  const table = tableWrapper.children[0];
  const body = table.children[1];
  assert.equal(body.children.length, 1);
  assert.match(body.children[0].children[8].textContent, /Date corrigée/);
});

test('le rendu indique explicitement une période vide', () => {
  const { container, documentRef } = documentStub();
  renderHistoryChronology({ totalCount: 0, items: [] }, { documentRef });
  assert.equal(container.children.length, 2);
  assert.match(container.children[1].textContent, /Aucun relevé ou événement/);
});


test('affiche les provenances importées et dates brutes comme texte, sans interprétation HTML', () => {
  const { container, documentRef } = documentStub();
  const fileName = '" onerror="alert(1)"><img src=x>';
  const rawDate = "' ><svg onload=alert(1)>";
  const chronology = {
    totalCount: 2,
    items: [
      {
        type: 'history-day', timestamp: 1000, date: '2026-12-01',
        sampleCount: 1, firstAt: 900, latestAt: 1000,
        importedCount: 1, unknownCount: 0, fixedCount: 1, partialCount: 0,
        records: [{
          t: 1000, st: 20, sh: 55, te: 10, he: 45, fixed: true,
          rk: rawDate, sourceArchiveId: 'archive-1', sourceFileName: fileName
        }]
      },
      {
        type: 'source-import', timestamp: 2000, fileName,
        format: 'CSV', importCount: 1, size: 12
      }
    ]
  };
  renderHistoryChronology(chronology, {
    documentRef,
    formatDate: timestamp => String(timestamp),
    formatNumber: value => String(value)
  });

  const dayTable = container.children[1].children[3].children[0];
  const row = dayTable.children[1].children[0];
  assert.equal(row.children[1].textContent, 'Import VMI+ · ' + fileName);
  assert.equal(row.children[8].textContent, 'Date corrigée · brute : ' + rawDate);
  assert.equal(container.children[2].children[0].textContent, 'Import VMI+ · ' + fileName);
  assert.equal(row.children[1].innerHTML, undefined);
  assert.equal(row.children[8].innerHTML, undefined);
});
