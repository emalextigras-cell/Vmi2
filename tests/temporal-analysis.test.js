import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeDailyTrends, analyzeHourlyPatterns, detectRapidChanges } from '../js/modules/analysis.js';

const day = (n,h=12) => new Date(2026,10,n,h,0,0).getTime();
const row = (t,st=20,sh=60,te=10,he=40) => ({t,st,sh,te,he});

test('regroupe les relevés par jour civil local et calcule les médianes',()=>{
 const result=summarizeDailyTrends([row(day(10),20,50),row(day(10,13),22,60),row(day(10,14),21,55),row(day(11),21,70),row(day(11,13),21,70),row(day(11,14),21,70)]);
 assert.equal(result.days.length,2);
 assert.equal(result.days[0].sampleCount,3);
 assert.equal(result.days[0].medianRH,55);
 assert.equal(result.latest.date,'2026-11-11');
 assert.equal(result.changeRH,15);
});

test('ignore les journées avec moins de trois relevés pour les comparaisons',()=>{
 const result=summarizeDailyTrends([row(day(10)),row(day(11)),row(day(11,13)),row(day(11,14))]);
 assert.equal(result.sampledDays,1);
 assert.equal(result.previous,null);
 assert.equal(result.changeRH,null);
});

test('construit quatre profils horaires et exige un minimum de mesures',()=>{
 const result=analyzeHourlyPatterns([
  row(day(10,1),20,50),row(day(10,2),20,52),row(day(10,3),20,54),
  row(day(10,7),20,60),row(day(10,8),20,62),row(day(10,9),20,64)
 ]);
 assert.equal(result.buckets.length,4);
 assert.equal(result.buckets[0].sampleCount,3);
 assert.equal(result.buckets[0].medianRH,52);
 assert.equal(result.buckets[1].medianRH,62);
 assert.equal(result.buckets[2].medianRH,null);
});

test('détecte une variation rapide de HR et humidité absolue',()=>{
 const events=detectRapidChanges([row(day(10),20,40),row(day(10,13),20,65)]);
 assert.equal(events.length,1);
 assert.ok(events[0].reasons.includes('relative-humidity'));
 assert.equal(events[0].deltaRH,25);
});

test('ne signale pas les variations faibles ni les trous de plus de deux heures',()=>{
 const events=detectRapidChanges([row(day(10),20,50),row(day(10,1),20,52),row(day(10,5),20,85)]);
 assert.equal(events.length,0);
});

test('les mesures invalides et les horodatages identiques ne créent pas d’anomalies',()=>{
 const events=detectRapidChanges([row(day(10),20,50),row(day(10),20,90),row(day(10,1),20,150)]);
 assert.equal(events.length,0);
});

import { analyzeSpeedLevels, summarizeEnergyReadiness } from '../js/modules/analysis.js';

test('compare les niveaux manuels sans inventer un niveau à partir du code VMI+ brut',()=>{
 const rows=[
  {vmiModeRaw:1,vit:99,t:1000,st:20,sh:55,te:10,he:45,rpm:1200},
  {vmiModeRaw:1,vit:99,t:2000,st:20,sh:54,te:10,he:45,rpm:1210},
  {vmiModeRaw:2,vit:99,t:3000,st:20,sh:52,te:10,he:45,rpm:1400},
  {vmiSpeedRaw:3,st:20,sh:40}
 ];
 const result=analyzeSpeedLevels(rows,2,50);
 assert.equal(result.status,'comparison-ready');
 assert.equal(result.groups[0].n,2);
 assert.equal(result.groups[0].rpm,1205);
 assert.equal(result.groups[0].rpmSamples,2);
 assert.equal(result.groups[0].dryingShare,1);
 assert.equal(result.groups[0].spanHours,1000/3600000);
 assert.equal(result.groups[1].n,1);
 assert.equal(result.groups[2].n,0);
 assert.equal(result.bestSpeed,null);
});

test('inventorie les champs énergétiques sans inventer d’unité ni de kWh',()=>{
 const result=summarizeEnergyReadiness([
  {rpm:1300,debit:121,vmiSpeedRaw:3,vmiPwmRaw:348,consDpRaw:112},
  {rpm:1400,debit:120,vmiSpeedRaw:3,vmiPwmRaw:350,consDpRaw:110}
 ]);
 assert.equal(result.total,2);
 assert.equal(result.fields.find(f=>f.key==='rpm').count,2);
 assert.equal(result.fields.find(f=>f.key==='debit').min,120);
 assert.equal(result.hasVerifiedElectricalEnergy,false);
 assert.match(result.message,/watts ou kWh/);
});


import {
  analyzeHourlyProfile24h,
  summarizeDailyPairedHygrometry,
  summarizeSeasonalPairedHygrometry
} from '../js/modules/analysis.js';

function pairedRow(year, month, day, hour, minute = 0, overrides = {}) {
  return {
    t: new Date(year, month - 1, day, hour, minute).getTime(),
    st: 20, sh: 60, te: 10, he: 40,
    ...overrides
  };
}

test('le profil 24 h expose les 24 heures et conserve les effectifs sous le minimum', () => {
  const rows = [
    pairedRow(2026, 1, 2, 0, 0),
    pairedRow(2026, 1, 2, 0, 20),
    pairedRow(2026, 1, 2, 0, 40),
    pairedRow(2026, 1, 2, 1, 0),
    pairedRow(2026, 1, 2, 1, 20)
  ];
  const result = analyzeHourlyProfile24h(rows);

  assert.equal(result.buckets.length, 24);
  assert.equal(result.buckets[0].label, '00 h');
  assert.equal(result.buckets[0].sampleCount, 3);
  assert.equal(result.buckets[0].enough, true);
  assert.ok(Number.isFinite(result.buckets[0].medianDeltaHA));
  assert.equal(result.buckets[1].sampleCount, 2);
  assert.equal(result.buckets[1].medianDeltaHA, null);
  assert.equal(result.buckets[1].medianIndoorRH, null);
  assert.ok(result.buckets.slice(2).every(bucket => bucket.sampleCount === 0 && bucket.medianDeltaHA === null));
});

test('les profils 24 h écartent les mesures incomplètes et les horodatages contradictoires', () => {
  const conflictAt = pairedRow(2026, 1, 2, 2, 0);
  const rows = [
    pairedRow(2026, 1, 2, 2, 10),
    pairedRow(2026, 1, 2, 2, 20),
    pairedRow(2026, 1, 2, 2, 30),
    conflictAt,
    { ...conflictAt, sh: 65 },
    pairedRow(2026, 1, 2, 2, 40, { he: undefined })
  ];
  const result = analyzeHourlyProfile24h(rows);
  assert.equal(result.buckets[2].sampleCount, 3);
  assert.ok(Number.isFinite(result.buckets[2].medianDeltaHA));
});

test('les médianes journalières appariées gardent les jours incomplets visibles', () => {
  const rows = [
    pairedRow(2026, 1, 2, 8),
    pairedRow(2026, 1, 2, 9),
    pairedRow(2026, 1, 3, 8),
    pairedRow(2026, 1, 3, 9),
    pairedRow(2026, 1, 3, 10)
  ];
  const result = summarizeDailyPairedHygrometry(rows);
  assert.equal(result.days.length, 2);
  assert.equal(result.days[0].date, '2026-01-02');
  assert.equal(result.days[0].sampleCount, 2);
  assert.equal(result.days[0].medianDeltaHA, null);
  assert.equal(result.days[1].sampleCount, 3);
  assert.ok(Number.isFinite(result.days[1].medianIndoorHA));
  assert.ok(Number.isFinite(result.days[1].medianIncomingHA));
  assert.ok(Number.isFinite(result.days[1].medianDeltaHA));
});

test('la synthèse saisonnière distingue les quatre saisons météorologiques', () => {
  const rows = [];
  for (const [month, day] of [[1, 10], [4, 10], [7, 10], [10, 10]]) {
    for (let offset = 0; offset < 2; offset++) {
      for (let sample = 0; sample < 3; sample++) {
        rows.push(pairedRow(2026, month, day + offset, 8 + sample));
      }
    }
  }
  const result = summarizeSeasonalPairedHygrometry(rows);
  assert.deepEqual(result.seasons.map(season => season.season), ['hiver', 'printemps', 'été', 'automne']);
  assert.ok(result.seasons.every(season => season.sufficient));
  assert.ok(result.seasons.every(season => season.representativeDayCount === 2));
  assert.ok(result.seasons.every(season => Number.isFinite(season.medianDeltaHA)));
});

test('une saison non représentative affiche les effectifs mais pas de médiane', () => {
  const rows = [pairedRow(2026, 4, 10, 8), pairedRow(2026, 4, 10, 9), pairedRow(2026, 4, 10, 10)];
  const result = summarizeSeasonalPairedHygrometry(rows);
  const spring = result.seasons.find(season => season.season === 'printemps');
  assert.equal(spring.sampleCount, 3);
  assert.equal(spring.dayCount, 1);
  assert.equal(spring.representativeDayCount, 1);
  assert.equal(spring.sufficient, false);
  assert.equal(spring.medianDeltaHA, null);
});

test('les seuils de couverture temporelle invalides sont refusés', () => {
  assert.throws(() => analyzeHourlyProfile24h([], 0), RangeError);
  assert.throws(() => summarizeDailyPairedHygrometry([], -1), RangeError);
  assert.throws(() => summarizeSeasonalPairedHygrometry([], { minSamplesPerDay: 0 }), RangeError);
  assert.throws(() => summarizeSeasonalPairedHygrometry([], { minDays: 1.5 }), RangeError);
});
