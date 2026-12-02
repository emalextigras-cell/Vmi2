import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  LIVE_SENSOR_CAPTURE_INTERVAL_MS, getLiveSensorCaptureReadiness,
  createLiveSensorSample, normalizeLiveSensorSamples, appendLiveSensorSample,
  mergeLiveSensorSamples, escapeLiveSensorCsvCell
} from '../js/modules/live-sensor-capture.js';

const now = Date.UTC(2026, 11, 2, 10);
const cur = {
  sal_t:20.1,sal_h:51.2,sal_t_raw:20.2,sal_h_raw:51.4,s1_t:19.8,s1_h:60.1,s1_t_raw:19.9,s1_h_raw:60.2,s2_t:17.4,s2_h:72.3,s2_t_raw:17.5,s2_h_raw:72.4,
  vit:2,boost:false,hol:false,renewal:360,airChangesPerHour:0.36,
  airflowM3h:121,fixedAirflow:false
};
const lastSeen = {salon:now-1000,probes:now-2000,state:now-3000};

test('capture à une cadence de cinq minutes',()=>{
  assert.equal(LIVE_SENSOR_CAPTURE_INTERVAL_MS,300000);
});

test('exige des mesures salon, sondes et état VMI récentes',()=>{
  assert.deepEqual(getLiveSensorCaptureReadiness({now,cur,lastSeen}),{ready:true,reasons:[]});
  const stale=getLiveSensorCaptureReadiness({now,cur,lastSeen:{...lastSeen,probes:now-36000}});
  assert.equal(stale.ready,false);
  assert.match(stale.reasons.join(' '),/sondes absentes ou trop anciennes/);
  assert.equal(createLiveSensorSample({now,sessionId:'session-1',cur,lastSeen:{...lastSeen,state:now-36000}}),null);
});

test('construit un échantillon brut avec provenance et état observé',()=>{
  const sample=createLiveSensorSample({now,sessionId:'session-1',cur,lastSeen});
  assert.equal(sample.t,now);
  assert.equal(sample.st,20.1);
  assert.equal(sample.te,17.4);
  assert.equal(sample.stRaw,20.2);
  assert.equal(sample.teRaw,17.5);
  assert.equal(sample.rawSpeed,1);
  assert.deepEqual(sample.sourceTimestamps,lastSeen);
  assert.equal(sample.quality.inletValid,true);
  assert.equal(sample.quality.resistanceProbeValid,true);
});

test('refuse les valeurs requises hors plage sans modifier les mesures reçues',()=>{
  const invalid={...cur,sal_h:120};
  assert.equal(createLiveSensorSample({now,sessionId:'session-1',cur:invalid,lastSeen}),null);
  assert.equal(invalid.sal_h,120);
});

test('normalise, trie et dédoublonne les échantillons par session et horodatage',()=>{
  const first=createLiveSensorSample({now,sessionId:'session-1',cur,lastSeen});
  const secondNow=now+300000;
  const second=createLiveSensorSample({now:secondNow,sessionId:'session-1',cur,lastSeen:{salon:secondNow-1000,probes:secondNow-2000,state:secondNow-3000}});
  assert.deepEqual(appendLiveSensorSample([second],first).map(row=>row.t),[now,now+300000]);
  assert.equal(appendLiveSensorSample([first],first).length,1);
  assert.equal(normalizeLiveSensorSamples([first,{...first,st:NaN}]).length,1);
});

test('rejette un échantillon dont un horodatage source est incohérent',()=>{
  const sample=createLiveSensorSample({now,sessionId:'session-1',cur,lastSeen});
  const invalid={...sample,sourceTimestamps:{...sample.sourceTimestamps,probes:now+1}};
  assert.equal(normalizeLiveSensorSamples([invalid]).length,0);
});

test('fusionne les sessions et écarte les dates futures',()=>{
  const a=createLiveSensorSample({now,sessionId:'a',cur,lastSeen});
  const b=createLiveSensorSample({now:now+300000,sessionId:'b',cur,lastSeen});
  assert.deepEqual(mergeLiveSensorSamples([a],[b],now).map(row=>row.sessionId),['a']);
});


test('protège les identifiants texte contre les formules CSV sans convertir les nombres',()=>{
  assert.equal(escapeLiveSensorCsvCell('=1+1'),"'=1+1");
  assert.equal(escapeLiveSensorCsvCell('  @SUM(A1:A2)'),"'  @SUM(A1:A2)");
  assert.equal(escapeLiveSensorCsvCell('session-1'),'session-1');
  assert.equal(escapeLiveSensorCsvCell('session;1'),'"session;1"');
  assert.equal(escapeLiveSensorCsvCell(-1),'-1');
  assert.equal(escapeLiveSensorCsvCell(20.5),'20,5');
});

test('un redémarrage attend la fin de la persistance avant de créer une nouvelle session',async()=>{
  const app=await readFile(new URL('../js/app.js',import.meta.url),'utf8');
  const start=app.slice(app.indexOf('async function startLiveSensorCapture'),app.indexOf('async function tickLiveSensorCapture'));
  assert.ok(start.includes('await liveSampleWrite'));
  assert.ok(start.indexOf('await liveSampleWrite')<start.indexOf('liveCaptureState={active:true'));
  assert.ok(start.includes('liveCaptureStartPending'));
});
