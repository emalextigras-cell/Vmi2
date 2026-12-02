import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHygrometricDiagnosis, analyzeHygrometricPeriods } from '../js/modules/analysis.js';
import { absoluteHumidity } from '../js/modules/psychrometry.js';

function makeRows({days=3,perDay=10,indoorRH=65,incomingRH=40,indoorTemp=20,incomingTemp=10}={}) {
  const rows=[];
  for(let d=0;d<days;d++){
    for(let i=0;i<perDay;i++){
      rows.push({
        t:new Date(2026,10,10+d,7, i*30,0).getTime(),
        st:indoorTemp,sh:indoorRH,te:incomingTemp,he:incomingRH
      });
    }
  }
  return rows;
}
function makeHourlyRows(groups) {
 const rows=[];
 for(const group of groups){
  const {day,hour}=group;
  for(let i=0;i<6;i++){
   rows.push({
    t:new Date(2026,10,10+day,hour, i*30,0).getTime(),
    st:20,sh:group.indoorRH??65,te:10,he:group.incomingRH??40
   });
  }
 }
 return rows;
}

function makeUnevenHourlyRows(groups) {
 const rows=[];
 for(const group of groups){
  for(let i=0;i<group.count;i++){
   rows.push({
    t:new Date(2026,10,10+group.day,group.hour, i*(60/group.count),0).getTime(),
    st:20,sh:65,te:10,he:group.incomingRH
   });
  }
 }
 return rows;
}


test('diagnostic exposes its thresholds and the measured basis of each finding',()=>{
 const result=buildHygrometricDiagnosis(makeRows());
 assert.deepEqual(result.methodology,{
  version:'hygrometric-diagnostic-v8',
  dryDeltaThreshold:1,
  dryDeltaThresholdKind:'heuristic',
  dominantDurationShareKind:'heuristic',
  trendDeltaThreshold:0.8,
  trendMinimumDailySamples:3,
  trendMinimumDays:6,
  trendWindowDays:3,
  trendLookbackDays:14,
  trendMinimumDirectionalDays:2,
  trendMaximumWindowSpanDays:4,
  trendMaximumComparisonSpanDays:14,
  minimumSamples:12,
  minimumDistinctDays:2,
  minimumObservedHours:3,
  dominantDurationShare:0.6,
  maximumGapHours:2,
  hourlyBucketHours:6,
  hourlyMinimumSamples:5,
  hourlyMinimumDistinctDays:2,
  hourlyMinimumSharedDays:2,
  hourlyMinimumDailySamples:3,
  minimumDailySamplesForConfidence:3,
  moderateCoveragePercent:20,
  highCoveragePercent:50,
  moderateAcceptedShare:0.7,
  highAcceptedShare:0.9
 });
 const finding=result.observations.find(x=>x.code==='air-drying-potential');
 assert.ok(finding);
 assert.equal(finding.basis.unit,'g/m³');
 assert.equal(finding.basis.threshold,1);
 assert.ok(finding.basis.medianIndoorMinusIncomingHA>1);
 assert.ok(finding.basis.durationShare>=finding.basis.requiredDurationShare);
});

test('hourly window is not selected when candidate windows have no common days',()=>{
 const rows=makeHourlyRows([
  {day:0,hour:7},{day:1,hour:7},
  {day:2,hour:13},{day:3,hour:13}
 ]);
 const result=buildHygrometricDiagnosis(rows);
 assert.equal(result.status,'analysis-available');
 assert.equal(result.bestWindow,null);
 assert.ok(!result.observations.some(x=>x.code==='favorable-time-window'));
});

test('hourly window comparison requires and reports shared calendar days',()=>{
 const rows=makeHourlyRows([
  {day:0,hour:7},{day:0,hour:13},
  {day:1,hour:7},{day:1,hour:13}
 ]);
 const result=buildHygrometricDiagnosis(rows);
 const finding=result.observations.find(x=>x.code==='favorable-time-window');
 assert.ok(finding);
 assert.equal(finding.basis.dayCount,2);
 assert.equal(finding.basis.sharedDayCount,2);
 assert.ok(['06–11 h','12–17 h'].includes(finding.basis.comparisonWindow));
 assert.notEqual(finding.basis.timeWindow,finding.basis.comparisonWindow);
 assert.equal(finding.basis.sampleCount,12);
 assert.equal(finding.basis.comparisonSampleCount,12);
 assert.match(finding.detail,/2 jours calendaires/);
});


test('hourly comparison rejects a false overlap spread across three different pairs',()=>{
 const rows=makeHourlyRows([
  {day:0,hour:7},{day:1,hour:7},
  {day:0,hour:13},{day:2,hour:13},
  {day:1,hour:19},{day:2,hour:19}
 ]);
 const result=buildHygrometricDiagnosis(rows);
 assert.equal(result.bestWindow,null);
 assert.ok(!result.observations.some(x=>x.code==='favorable-time-window'));
});

test('hourly comparison recalculates both medians on exactly the same shared days',()=>{
 const rows=makeHourlyRows([
  {day:0,hour:7,incomingRH:25},{day:1,hour:7,incomingRH:25},
  {day:2,hour:7,incomingRH:5},
  {day:0,hour:13,incomingRH:50},{day:1,hour:13,incomingRH:50},
  {day:3,hour:13,incomingRH:95}
 ]);
 const result=buildHygrometricDiagnosis(rows);
 const finding=result.observations.find(x=>x.code==='favorable-time-window');
 assert.ok(finding);
 assert.equal(finding.basis.timeWindow,'06–11 h');
 assert.equal(finding.basis.comparisonWindow,'12–17 h');
 assert.equal(finding.basis.sharedDayCount,2);
 assert.equal(finding.basis.sampleCount,12);
 assert.equal(finding.basis.comparisonSampleCount,12);
 const expected=absoluteHumidity(20,65)-absoluteHumidity(10,25);
 assert.ok(Math.abs(finding.basis.medianDelta-expected)<0.001);
 assert.match(finding.detail,/mêmes 2 jours calendaires/);
});

test('hourly comparison gives every shared day equal weight when sample counts differ',()=>{
 const rows=makeUnevenHourlyRows([
  {day:0,hour:7,count:6,incomingRH:20},
  {day:1,hour:7,count:60,incomingRH:80},
  {day:0,hour:13,count:6,incomingRH:80},
  {day:1,hour:13,count:60,incomingRH:20}
 ]);
 const result=buildHygrometricDiagnosis(rows);
 const finding=result.observations.find(x=>x.code==='favorable-time-window');
 assert.ok(finding);
 // Les médianes journalières sont les mêmes pour les deux créneaux :
 // l'ordre stable départage l'égalité. Une médiane globale brute aurait favorisé l'après-midi.
 assert.equal(finding.basis.timeWindow,'06–11 h');
 assert.equal(finding.basis.comparisonWindow,'12–17 h');
 assert.equal(finding.basis.sampleCount,66);
 assert.equal(finding.basis.comparisonSampleCount,66);
 assert.equal(finding.basis.aggregationMethod,'Médiane des médianes journalières, avec un poids égal par date');
 const dayA=absoluteHumidity(20,65)-absoluteHumidity(10,20);
 const dayB=absoluteHumidity(20,65)-absoluteHumidity(10,80);
 const expected=(dayA+dayB)/2;
 assert.ok(Math.abs(finding.basis.medianDelta-expected)<0.001);
 assert.ok(Math.abs(finding.basis.comparisonMedianDelta-expected)<0.001);
 assert.match(finding.detail,/chaque jour ayant le même poids/);
});

test('diagnostic reports the actual custom thresholds used',()=>{
 const result=buildHygrometricDiagnosis(makeRows(),{
  dryDelta:1.5,trendDelta:1.1,minSamples:15,maxGapHours:1.5
 });
 assert.equal(result.methodology.dryDeltaThreshold,1.5);
 assert.equal(result.methodology.trendDeltaThreshold,1.1);
 assert.equal(result.methodology.minimumSamples,15);
 assert.equal(result.methodology.maximumGapHours,1.5);
 const finding=result.observations.find(x=>x.code==='air-drying-potential');
 assert.equal(finding.basis.threshold,1.5);
});

test('diagnostic identifies a sustained favourable drying potential with moderate confidence',()=>{
 const result=buildHygrometricDiagnosis(makeRows());
 assert.equal(result.status,'analysis-available');
 assert.equal(result.coverageLevel,'modérée');
 assert.equal(result.sampleCount,30);
 assert.equal(result.dayCount,3);
 assert.equal(result.confidenceBasis.daysWithAtLeastThreeSamples,3);
 assert.equal(result.confidenceBasis.acceptedSampleShare,1);
 assert.ok(Math.abs(result.confidenceBasis.observedCoveragePercent-(13.5/52.5*100))<0.1);
 assert.ok(result.dryShare>0.9);
 assert.ok(result.observations.some(x=>x.code==='air-drying-potential'));
 assert.ok(result.medianIndoorDewPoint>0);
 assert.ok(result.limits.some(x=>x.includes('température de paroi')));
});

test('diagnostic warns when incoming air is consistently wetter in absolute humidity',()=>{
 const result=buildHygrometricDiagnosis(makeRows({
  indoorRH:40,incomingRH:90,indoorTemp:20,incomingTemp:25
 }));
 assert.equal(result.status,'analysis-available');
 assert.ok(result.humidShare>0.9);
 assert.ok(result.observations.some(x=>x.code==='air-moisture-potential'));
});

test('diagnostic marks short histories as insufficient and does not invent conclusions',()=>{
 const result=buildHygrometricDiagnosis(makeRows({days:1,perDay:4}));
 assert.equal(result.status,'insufficient-data');
 assert.equal(result.coverageLevel,'faible');
 assert.ok(result.observations.some(x=>x.code==='coverage-limited'));
});

test('diagnostic deduplicates timestamps and ignores invalid sensor rows',()=>{
 const rows=makeRows({days:3,perDay:10});
 rows.push({...rows[0],sh:150});
 rows.push({...rows[1],t:rows[1].t+1,he:140});
 const result=buildHygrometricDiagnosis(rows);
 assert.equal(result.sampleCount,30);
});

test('diagnostic does not infer condensation risk or a best fan speed',()=>{
 const result=buildHygrometricDiagnosis(makeRows());
 assert.equal(result.bestSpeed,undefined);
 assert.ok(result.limits.some(x=>x.includes('aucun risque de condensation')));
 assert.ok(!result.observations.some(x=>/condensation|vitesse optimale/i.test(x.title)));
});

test('diagnostic quantifies sampling intervals and excludes long data gaps',()=>{
 const result=buildHygrometricDiagnosis(makeRows({days:3,perDay:10}));
 assert.equal(result.medianSampleIntervalMinutes,30);
 assert.equal(result.excludedGapCount,2);
 assert.ok(result.largestExcludedGapHours>2);
 assert.ok(result.coverageSpanHours>24);
 assert.equal(result.maxGapHours,2);
});

test('diagnostic reports the share of the first-to-last period covered by usable intervals',()=>{
 const result=buildHygrometricDiagnosis(makeRows({days:3,perDay:10}));
 assert.equal(result.observedHours,13.5);
 assert.equal(result.coverageSpanHours,52.5);
 assert.ok(Math.abs(result.observedCoveragePercent-(13.5/52.5*100))<0.1);
});

test('diagnostic leaves temporal coverage undefined when there is no elapsed span',()=>{
 const row=makeRows({days:1,perDay:1});
 const result=buildHygrometricDiagnosis(row);
 assert.equal(result.coverageSpanHours,0);
 assert.equal(result.observedCoveragePercent,null);
});

test('les durées sont découpées au franchissement des seuils hygrométriques',()=>{
 const base=absoluteHumidity(20,50);
 const rows=[3,-3].map((delta,index)=>({
  t:index*3600000,st:20,sh:50+delta*50/base,te:20,he:50
 }));
 const result=analyzeHygrometricPeriods(rows,{threshold:1,maxGapHours:2});
 assert.equal(result.observedDurationMs,3600000);
 assert.ok(Math.abs(result.dryDurationMs-1200000)<1);
 assert.ok(Math.abs(result.neutralDurationMs-1200000)<1);
 assert.ok(Math.abs(result.humidDurationMs-1200000)<1);
 assert.ok(Math.abs(result.dryDurationMs+result.neutralDurationMs+result.humidDurationMs-result.observedDurationMs)<1);
});


test('diagnostic quantifies missing, implausible and duplicate input rows',()=>{
 const rows=[
  {t:0,st:20,sh:55,te:12,he:60},
  {t:1,st:20,sh:55,te:12},
  {t:2,st:20,sh:150,te:12,he:60},
  {t:0,st:21,sh:56,te:13,he:61},
  {st:20,sh:55,te:12,he:60}
 ];
 const before=JSON.stringify(rows);
 const result=buildHygrometricDiagnosis(rows);
 assert.deepEqual(result.inputQuality,{
  inputSampleCount:5,
  acceptedSampleCount:0,
  missingTimestampCount:1,
  incompleteSensorRecordCount:1,
  implausibleSensorRecordCount:1,
  placeholderSensorRecordCount:0,
  transientSpikeRecordCount:0,
  duplicateTimestampCount:1,
  conflictingTimestampCount:1,
  excludedSampleCount:5
 });
 assert.equal(result.sampleCount,0);
 assert.equal(JSON.stringify(rows),before);
});

test('diagnostic écarte un horodatage si plusieurs mesures valides se contredisent',()=>{
 const rows=makeRows({days:3,perDay:10});
 const timestamp=rows[0].t;
 rows.push({...rows[0],st:rows[0].st+2});
 const result=buildHygrometricDiagnosis(rows);
 assert.equal(result.sampleCount,29);
 assert.equal(result.inputQuality.duplicateTimestampCount,1);
 assert.equal(result.inputQuality.conflictingTimestampCount,1);
 assert.equal(result.inputQuality.acceptedSampleCount,29);
 assert.equal(result.inputQuality.excludedSampleCount,2);
 assert.ok(!result.observations.some(item=>item.code==='air-drying-potential'&&item.basis.sampleCount===30));
 assert.equal(rows.filter(row=>row.t===timestamp).length,2);
});

test('diagnostic conserve un horodatage dupliqué lorsque les mesures sont identiques',()=>{
 const rows=makeRows({days:3,perDay:10});
 rows.push({...rows[0]});
 const result=buildHygrometricDiagnosis(rows);
 assert.equal(result.sampleCount,30);
 assert.equal(result.inputQuality.duplicateTimestampCount,1);
 assert.equal(result.inputQuality.conflictingTimestampCount,0);
 assert.equal(result.inputQuality.acceptedSampleCount,30);
});

test('diagnostic reports empty input quality without inventing excluded rows',()=>{
 const result=buildHygrometricDiagnosis([]);
 assert.deepEqual(result.inputQuality,{
  inputSampleCount:0,
  acceptedSampleCount:0,
  missingTimestampCount:0,
  incompleteSensorRecordCount:0,
  implausibleSensorRecordCount:0,
  placeholderSensorRecordCount:0,
  transientSpikeRecordCount:0,
  duplicateTimestampCount:0,
  conflictingTimestampCount:0,
  excludedSampleCount:0
 });
});


test('diagnostic states the configured maximum gap instead of a fixed duration',()=>{
 const result=buildHygrometricDiagnosis(makeRows(),{maxGapHours:1.5});
 assert.equal(result.methodology.maximumGapHours,1.5);
 assert.ok(result.limits.some(text=>text.includes('1.5 heure(s)')));
 assert.ok(!result.limits.some(text=>text.includes('2 heures')));
});


test('niveau de couverture faible si trop de lignes sont rejetées',()=>{
 const valid=makeRows({days:3,perDay:10});
 const rejected=Array.from({length:20},(_,i)=>({t:Date.now()+i,st:20,sh:150,te:10,he:40}));
 const result=buildHygrometricDiagnosis([...valid,...rejected]);
 assert.equal(result.status,'analysis-available');
 assert.equal(result.coverageLevel,'faible');
 assert.ok(result.confidenceBasis.acceptedSampleShare<0.7);
});

test('couverture élevée exige une couverture temporelle dense',()=>{
 const start=new Date(2026,10,10,0,0,0).getTime();
 const rows=Array.from({length:241},(_,i)=>({
  t:start+i*30*60*1000,st:20,sh:60,te:10,he:40
 }));
 const result=buildHygrometricDiagnosis(rows);
 assert.equal(result.status,'analysis-available');
 assert.equal(result.coverageLevel,'élevée');
 assert.ok(result.confidenceBasis.observedCoveragePercent>=99);
});

test('une couverture temporelle partielle limite le niveau même avec beaucoup de relevés',()=>{
 const rows=makeRows({days:5,perDay:15});
 const result=buildHygrometricDiagnosis(rows);
 assert.equal(result.status,'analysis-available');
 assert.equal(result.coverageLevel,'modérée');
 assert.ok(result.confidenceBasis.observedCoveragePercent<50);
});


test('hourly comparison excludes shared days with fewer than three samples in either window',()=>{
 const rows=makeUnevenHourlyRows([
  {day:0,hour:7,count:6,incomingRH:20},
  {day:1,hour:7,count:2,incomingRH:80},
  {day:0,hour:13,count:6,incomingRH:80},
  {day:1,hour:13,count:2,incomingRH:20}
 ]);
 // Ces relevés assurent un historique exploitable sans rendre les deux
 // créneaux comparés suffisamment échantillonnés sur la deuxième date.
 for(let day=0;day<2;day++){
  for(const hour of [18,19,20]){
   rows.push({t:new Date(2026,10,10+day,hour,0,0).getTime(),st:20,sh:65,te:10,he:40});
  }
 }
 const result=buildHygrometricDiagnosis(rows);
 assert.equal(result.status,'analysis-available');
 assert.equal(result.bestWindow,null);
 assert.ok(!result.observations.some(x=>x.code==='favorable-time-window'));
 const limitation=result.observations.find(x=>x.code==='hourly-comparison-limited');
 assert.ok(limitation);
 assert.ok(result.hourlyComparisonDiagnostics.pairsWithTwoCommonDays>=1);
 assert.equal(result.hourlyComparisonDiagnostics.pairsMeetingDailyMinimum,0);
 assert.match(limitation.detail,/minimum de trois relevés/);
});


test('diagnostic explains when hourly comparison lacks two eligible windows',()=>{
 const rows=makeHourlyRows([{day:0,hour:7},{day:1,hour:7}]);
 const result=buildHygrometricDiagnosis(rows);
 const finding=result.observations.find(item=>item.code==='hourly-comparison-limited');
 assert.ok(finding);
 assert.equal(result.hourlyComparisonDiagnostics.candidateWindowCount,1);
 assert.equal(result.hourlyComparisonDiagnostics.candidatePairCount,0);
 assert.match(finding.detail,/Moins de deux tranches horaires/);
});

test('diagnostic explains when eligible hourly windows have no common days',()=>{
 const rows=makeHourlyRows([
  {day:0,hour:7},{day:1,hour:7},
  {day:2,hour:13},{day:3,hour:13}
 ]);
 const result=buildHygrometricDiagnosis(rows);
 const finding=result.observations.find(item=>item.code==='hourly-comparison-limited');
 assert.ok(finding);
 assert.equal(result.hourlyComparisonDiagnostics.candidatePairCount,1);
 assert.equal(result.hourlyComparisonDiagnostics.pairsWithTwoCommonDays,0);
 assert.match(finding.detail,/ne partagent pas au moins deux/);
});


function makeTrendRows(dailyValues) {
 const rows=[];
 dailyValues.forEach((value,day)=>{
  for(let i=0;i<4;i++){
   rows.push({
    t:new Date(2026,10,1+day,8,i*30,0).getTime(),
    st:20,sh:60,te:10,he:40,
    // Adjust indoor temperature/RH together to obtain a controlled HA signal.
    ...(value==null?{}:{st:20,sh:value})
   });
  }
 });
 return rows;
}

test('trend requires six adequately sampled days and compares non-overlapping three-day windows',()=>{
 const short=buildHygrometricDiagnosis(makeTrendRows([55,55,55,60,60]));
 assert.ok(short.observations.some(item=>item.code==='trend-insufficient-data'));
 const long=buildHygrometricDiagnosis(makeTrendRows([45,45,45,65,65,65]));
 const finding=long.observations.find(item=>item.code==='indoor-moisture-rising');
 assert.ok(finding);
 assert.equal(finding.basis.daysPerWindow,3);
 assert.equal(finding.basis.risingDays,3);
 assert.equal(finding.basis.eligibleDays,6);
});

test('one isolated high-humidity day is not reported as a durable trend',()=>{
 const result=buildHygrometricDiagnosis(makeTrendRows([50,50,50,50,50,85]));
 assert.ok(result.observations.some(item=>item.code==='trend-not-sustained'));
 assert.ok(!result.observations.some(item=>item.code==='indoor-moisture-rising'));
});

test('a durable falling trend requires persistence across at least two recent days',()=>{
 const result=buildHygrometricDiagnosis(makeTrendRows([75,75,75,55,55,55]));
 const finding=result.observations.find(item=>item.code==='indoor-moisture-falling');
 assert.ok(finding);
 assert.equal(finding.basis.fallingDays,3);
});


test('trend ignores historical days outside the automatic fourteen-day lookback',()=>{
 const rows=[];
 [1,2,3,20,21,22].forEach((day,index)=>{
  for(let i=0;i<4;i++) rows.push({
   t:new Date(2026,10,day,8,i*30,0).getTime(),
   st:20,sh:index<3?45:75,te:10,he:40
  });
 });
 const result=buildHygrometricDiagnosis(rows);
 const finding=result.observations.find(item=>item.code==='trend-insufficient-data');
 assert.ok(finding);
 assert.equal(finding.basis.eligibleDays,3);
 assert.equal(finding.basis.eligibleDaysBeforeLookback,3);
 assert.equal(finding.basis.lookbackStartDate,'2026-11-09');
 assert.equal(finding.basis.lookbackEndDate,'2026-11-22');
 assert.ok(!result.observations.some(item=>item.code==='trend-calendar-span-limited'));
 assert.ok(!result.observations.some(item=>item.code==='indoor-moisture-rising'));
});

test('trend remains eligible when both windows and their comparison fit calendar limits',()=>{
 const rows=[];
 [1,2,3,5,6,7].forEach((day,index)=>{
  for(let i=0;i<4;i++) rows.push({
   t:new Date(2026,10,day,8,i*30,0).getTime(),
   st:20,sh:index<3?45:75,te:10,he:40
  });
 });
 const result=buildHygrometricDiagnosis(rows);
 assert.ok(result.observations.some(item=>item.code==='indoor-moisture-rising'));
 assert.ok(!result.observations.some(item=>item.code==='trend-calendar-span-limited'));
});


test('durable trend evidence identifies both calendar windows and their medians',()=>{
 const rows=[];
 [1,2,3,5,6,7].forEach((day,index)=>{
  for(let i=0;i<4;i++) rows.push({
   t:new Date(2026,10,day,8,i*30,0).getTime(),
   st:20,sh:index<3?45:75,te:10,he:40
  });
 });
 const result=buildHygrometricDiagnosis(rows);
 const finding=result.observations.find(item=>item.code==='indoor-moisture-rising');
 assert.ok(finding);
 assert.equal(finding.basis.baselineWindowStartDate,'2026-11-01');
 assert.equal(finding.basis.baselineWindowEndDate,'2026-11-03');
 assert.equal(finding.basis.recentWindowStartDate,'2026-11-05');
 assert.equal(finding.basis.recentWindowEndDate,'2026-11-07');
 assert.equal(finding.basis.totalComparisonSpanDays,6);
 assert.ok(Number.isFinite(finding.basis.baselineMedianAbsoluteHumidity));
 assert.ok(Number.isFinite(finding.basis.recentMedianAbsoluteHumidity));
 assert.ok(Number.isFinite(finding.basis.baselineIncomingMedianAbsoluteHumidity));
 assert.ok(Number.isFinite(finding.basis.recentIncomingMedianAbsoluteHumidity));
 assert.ok(Number.isFinite(finding.basis.baselineMedianRelativeHumidity));
 assert.ok(Number.isFinite(finding.basis.recentMedianRelativeHumidity));
 assert.ok(Number.isFinite(finding.basis.baselineMedianTemperature));
 assert.ok(Number.isFinite(finding.basis.recentMedianTemperature));
 assert.ok(Number.isFinite(finding.basis.baselineIndoorMinusIncomingMedian));
 assert.ok(Number.isFinite(finding.basis.recentIndoorMinusIncomingMedian));
 assert.ok(Number.isFinite(finding.basis.incomingAbsoluteHumidityChange));
 assert.ok(Number.isFinite(finding.basis.indoorMinusIncomingChange));
 assert.match(finding.detail,/Contexte mesuré sur les mêmes fenêtres/);
 assert.match(finding.detail,/ne démontrent aucun lien causal/);
 assert.match(finding.basis.baselineDailyValues,/2026-11-01/);
 assert.match(finding.basis.baselineDailyValues,/4 relevés/);
 assert.match(finding.basis.recentDailyValues,/2026-11-07/);
 assert.match(finding.basis.recentDailyValues,/g\/m³/);
});


test('diagnostic écarte deux mesures valides contradictoires au même horodatage',()=>{
 const timestamp=new Date(2026,10,10,8,0,0).getTime();
 const rows=[
  {t:timestamp,st:20,sh:50,te:10,he:40},
  {t:timestamp,st:20,sh:70,te:10,he:40}
 ];
 const before=JSON.stringify(rows);
 const result=buildHygrometricDiagnosis(rows);

 assert.equal(result.inputQuality.inputSampleCount,2);
 assert.equal(result.inputQuality.acceptedSampleCount,0);
 assert.equal(result.inputQuality.duplicateTimestampCount,1);
 assert.equal(result.inputQuality.conflictingTimestampCount,1);
 assert.equal(result.sampleCount,0);
 assert.equal(result.medianIndoorRH,null);
 assert.equal(JSON.stringify(rows),before);
});

test('an invalid duplicate timestamp does not replace an earlier valid row',()=>{
 const timestamp=new Date(2026,10,10,8,0,0).getTime();
 const rows=[
  {t:timestamp,st:20,sh:55,te:10,he:40},
  {t:timestamp,st:20,sh:150,te:10,he:40}
 ];
 const result=buildHygrometricDiagnosis(rows);

 assert.equal(result.inputQuality.acceptedSampleCount,1);
 assert.equal(result.inputQuality.implausibleSensorRecordCount,1);
 assert.equal(result.inputQuality.duplicateTimestampCount,0);
 assert.equal(result.medianIndoorRH,55);
});


test('hourly comparison selects the strongest drying window among all eligible pairs',()=>{
 const rows=makeHourlyRows([
  {day:0,hour:7,incomingRH:20},{day:1,hour:7,incomingRH:20},
  {day:0,hour:13,incomingRH:50},{day:1,hour:13,incomingRH:50},
  {day:0,hour:19,incomingRH:35},{day:1,hour:19,incomingRH:35}
 ]);
 const result=buildHygrometricDiagnosis(rows);
 const finding=result.observations.find(item=>item.code==='favorable-time-window');

 assert.ok(finding);
 assert.equal(finding.basis.timeWindow,'06–11 h');
 assert.equal(finding.basis.comparisonWindow,'12–17 h');
 assert.equal(finding.basis.sharedDayCount,2);
 assert.equal(finding.basis.sampleCount,12);
 assert.equal(finding.basis.comparisonSampleCount,12);
 assert.ok(finding.basis.medianDelta>finding.basis.comparisonMedianDelta);
 assert.equal(result.hourlyComparisonDiagnostics.candidateWindowCount,3);
 assert.equal(result.hourlyComparisonDiagnostics.candidatePairCount,3);
 assert.equal(result.hourlyComparisonDiagnostics.pairsMeetingDailyMinimum,3);
});


test('trend accepts the maximum four-day span inside each three-day window',()=>{
 const rows=[];
 [1,3,5,10,11,13].forEach((day,index)=>{
  for(let i=0;i<4;i++) rows.push({
   t:new Date(2026,10,day,8,i*30,0).getTime(),
   st:20,sh:index<3?45:75,te:10,he:40
  });
 });
 const result=buildHygrometricDiagnosis(rows);
 const finding=result.observations.find(item=>item.code==='indoor-moisture-rising');
 assert.ok(finding);
 assert.equal(finding.basis.baselineWindowSpanDays,4);
 assert.equal(finding.basis.recentWindowSpanDays,3);
});

test('trend compares only days inside the last fourteen calendar days',()=>{
 const rows=[];
 [1,2,9,10,11,12,13,14,15,16].forEach((day,index)=>{
  for(let i=0;i<4;i++) rows.push({
   t:new Date(2026,10,day,8,i*30,0).getTime(),
   st:20,sh:index<3?45:day<=11?45:75,te:10,he:40
  });
 });
 const result=buildHygrometricDiagnosis(rows);
 const finding=result.observations.find(item=>item.code==='indoor-moisture-rising');
 assert.ok(finding);
 assert.equal(finding.basis.lookbackDays,14);
 assert.equal(finding.basis.lookbackStartDate,'2026-11-03');
 assert.equal(finding.basis.lookbackEndDate,'2026-11-16');
 assert.equal(finding.basis.baselineWindowStartDate,'2026-11-09');
 assert.equal(finding.basis.baselineWindowEndDate,'2026-11-11');
 assert.equal(finding.basis.recentWindowStartDate,'2026-11-14');
 assert.equal(finding.basis.recentWindowEndDate,'2026-11-16');
 assert.equal(finding.basis.eligibleDaysBeforeLookback,2);
 assert.ok(finding.basis.totalComparisonSpanDays<=14);
});



test('trend requires six valid days within the last fourteen days, not across the full archive',()=>{
 const rows=[];
 [1,2,3,4,5,6].forEach(day=>{
  for(let i=0;i<4;i++) rows.push({
   t:new Date(2026,9,day,8,i*30,0).getTime(),
   st:20,sh:45,te:10,he:40
  });
 });
 [18,19,20].forEach(day=>{
  for(let i=0;i<4;i++) rows.push({
   t:new Date(2026,9,day,8,i*30,0).getTime(),
   st:20,sh:75,te:10,he:40
  });
 });
 const result=buildHygrometricDiagnosis(rows);
 const finding=result.observations.find(item=>item.code==='trend-insufficient-data');
 assert.ok(finding);
 assert.equal(finding.basis.eligibleDays,3);
 assert.equal(finding.basis.eligibleDaysBeforeLookback,6);
 assert.equal(finding.basis.lookbackStartDate,'2026-10-07');
 assert.equal(finding.basis.lookbackEndDate,'2026-10-20');
 assert.ok(!result.observations.some(item=>item.code==='indoor-moisture-rising'));
});

test('trend can be confirmed with exactly two recent days above the baseline median',()=>{
 const result=buildHygrometricDiagnosis(makeTrendRows([45,45,45,75,75,40]));
 const finding=result.observations.find(item=>item.code==='indoor-moisture-rising');
 assert.ok(finding);
 assert.equal(finding.basis.risingDays,2);
 assert.equal(finding.basis.minimumDirectionalDays,2);
});


test('couverture distingue les niveaux faible, modéré et élevé selon les seuils documentés',()=>{
 const low=buildHygrometricDiagnosis([
  ...makeRows({days:2,perDay:6}),
  ...Array.from({length:10},(_,i)=>({t:Date.now()+i,st:20,sh:150,te:10,he:40}))
 ]);
 assert.equal(low.coverageLevel,'faible');
 assert.ok(low.confidenceBasis.acceptedSampleShare<0.7);

 const moderate=buildHygrometricDiagnosis(makeRows({days:3,perDay:10}));
 assert.equal(moderate.coverageLevel,'modérée');
 assert.ok(moderate.confidenceBasis.acceptedSampleShare>=0.7);
 assert.ok(moderate.confidenceBasis.observedCoveragePercent>=20);

 const start=new Date(2026,10,10,0,0,0).getTime();
 const dense=Array.from({length:241},(_,i)=>({
  t:start+i*30*60*1000,st:20,sh:60,te:10,he:40
 }));
 const high=buildHygrometricDiagnosis(dense);
 assert.equal(high.coverageLevel,'élevée');
 assert.ok(high.confidenceBasis.acceptedSampleShare>=0.9);
 assert.ok(high.confidenceBasis.observedCoveragePercent>=50);
});

test('couverture insuffisante reste distincte du niveau de confiance',()=>{
 const sparse=buildHygrometricDiagnosis(makeRows({days:1,perDay:4}));
 assert.equal(sparse.status,'insufficient-data');
 assert.equal(sparse.coverageLevel,'faible');
 assert.equal(sparse.confidenceBasis.daysWithAtLeastThreeSamples,1);
 assert.equal(sparse.dayCount,1);
});

test('la part acceptée tient compte des lignes sans horodatage et des doublons',()=>{
 const valid=makeRows({days:3,perDay:10});
 const rows=[...valid,{st:20,sh:60,te:10,he:40},valid[0]];
 const result=buildHygrometricDiagnosis(rows);
 assert.equal(result.inputQuality.missingTimestampCount,1);
 assert.equal(result.inputQuality.duplicateTimestampCount,1);
 assert.equal(result.inputQuality.acceptedSampleCount,valid.length);
 assert.equal(result.confidenceBasis.acceptedSampleShare,valid.length/rows.length);
});


test('analyzeHygrometricPeriods exclut un horodatage aux mesures valides contradictoires',()=>{
 const t0=new Date(2026,10,10,8,0,0).getTime();
 const t1=t0+3600000;
 const rows=[
  {t:t0,st:20,sh:55,te:10,he:40},
  {t:t0,st:20,sh:75,te:10,he:40},
  {t:t1,st:20,sh:75,te:10,he:40}
 ];
 const before=JSON.stringify(rows);
 const result=analyzeHygrometricPeriods(rows);
 const expectedDelta=absoluteHumidity(20,75)-absoluteHumidity(10,40);
 assert.equal(result.sampleCount,1);
 assert.equal(result.intervalCount,0);
 assert.equal(result.medianDelta,expectedDelta);
 assert.equal(result.observedDurationMs,0);
 assert.equal(JSON.stringify(rows),before);
});

test('analyzeHygrometricPeriods ne laisse pas une mesure invalide remplacer un doublon valide',()=>{
 const t0=new Date(2026,10,10,8,0,0).getTime();
 const rows=[
  {t:t0,st:20,sh:60,te:10,he:40},
  {t:t0,st:20,sh:150,te:10,he:40},
  {t:t0+3600000,st:20,sh:60,te:10,he:40}
 ];
 const result=analyzeHygrometricPeriods(rows);
 assert.equal(result.sampleCount,2);
 assert.equal(result.intervalCount,1);
 assert.equal(result.gapCount,0);
});

test('analyzeHygrometricPeriods exclut les horodatages hors plage JavaScript',()=>{
 const rows=[
  {t:8.64e15+1,st:20,sh:60,te:10,he:40},
  {t:0,st:20,sh:60,te:10,he:40},
  {t:3600000,st:20,sh:60,te:10,he:40}
 ];
 const result=analyzeHygrometricPeriods(rows);
 assert.equal(result.sampleCount,2);
 assert.equal(result.intervalCount,1);
 assert.equal(result.observedDurationMs,3600000);
});

test('analyzeHygrometricPeriods rejette les seuils et fenêtres temporelles invalides',()=>{
 const rows=makeRows({days:1,perDay:2});
 for(const threshold of [0,-1,NaN,Infinity]){
  assert.throws(()=>analyzeHygrometricPeriods(rows,{threshold}),RangeError);
 }
 for(const maxGapHours of [0,-1,NaN,Infinity]){
  assert.throws(()=>analyzeHygrometricPeriods(rows,{maxGapHours}),RangeError);
 }
});

test('analyzeHygrometricPeriods accepte un intervalle exactement égal au maximum autorisé',()=>{
 const rows=[
  {t:0,st:20,sh:65,te:10,he:40},
  {t:2*3600000,st:20,sh:65,te:10,he:40},
  {t:4*3600000+1,st:20,sh:65,te:10,he:40}
 ];
 const result=analyzeHygrometricPeriods(rows,{maxGapHours:2});
 assert.equal(result.intervalCount,1);
 assert.equal(result.gapCount,1);
 assert.equal(result.observedDurationMs,2*3600000);
});

test('un potentiel hygrométrique favorable ne prouve pas une baisse de l’humidité intérieure',()=>{
 const result=buildHygrometricDiagnosis(makeRows({
  days:6,perDay:10,indoorRH:65,incomingRH:40,indoorTemp:20,incomingTemp:10
 }));
 const potential=result.observations.find(item=>item.code==='air-drying-potential');
 assert.ok(potential);
 assert.equal(result.trendChange,0);
 assert.ok(!result.observations.some(item=>item.code==='indoor-moisture-falling'));
 assert.match(potential.recommendation,/potentiel hygrométrique favorable/i);
 assert.match(potential.recommendation,/ne mesure pas l’effet réel/i);
});

test('un potentiel hygrométrique avec une couverture faible reste explicitement provisoire',()=>{
 const dry=buildHygrometricDiagnosis(makeRows({
  days:2,perDay:6,indoorRH:65,incomingRH:40,indoorTemp:20,incomingTemp:10
 }));
 const dryFinding=dry.observations.find(item=>item.code==='air-drying-potential');
 assert.equal(dry.status,'analysis-available');
 assert.equal(dry.coverageLevel,'faible');
 assert.ok(dryFinding);
 assert.equal(dryFinding.level,'info');
 assert.equal(dryFinding.basis.coverageLevel,'faible');
 assert.match(dryFinding.title,/à confirmer/i);
 assert.match(dryFinding.detail,/couverture des mesures est faible/i);

 const humid=buildHygrometricDiagnosis(makeRows({
  days:2,perDay:6,indoorRH:40,incomingRH:90,indoorTemp:20,incomingTemp:25
 }));
 const humidFinding=humid.observations.find(item=>item.code==='air-moisture-potential');
 assert.equal(humid.coverageLevel,'faible');
 assert.ok(humidFinding);
 assert.equal(humidFinding.basis.coverageLevel,'faible');
 assert.match(humidFinding.title,/à confirmer/i);
});


test('les seuils de potentiel et de dominance sont explicitement documentés comme heuristiques',()=>{
 const result=buildHygrometricDiagnosis(makeRows({days:3,perDay:10}));
 assert.equal(result.methodology.dryDeltaThresholdKind,'heuristic');
 assert.equal(result.methodology.dominantDurationShareKind,'heuristic');
 assert.ok(result.limits.some(item=>/1 g\/m³.*heuristique.*pas.*norme/i.test(item)));
 assert.ok(result.limits.some(item=>/60 %.*heuristique.*pas.*preuve/i.test(item)));
});


test('diagnostic exclut les horodatages hors plage JavaScript de la couverture',()=>{
 const result=buildHygrometricDiagnosis([{
  t:8.64e15+1,st:20,sh:60,te:10,he:40
 }]);

 assert.equal(result.inputQuality.inputSampleCount,1);
 assert.equal(result.inputQuality.acceptedSampleCount,0);
 assert.equal(result.inputQuality.missingTimestampCount,1);
 assert.equal(result.inputQuality.excludedSampleCount,1);
 assert.equal(result.sampleCount,0);
 assert.equal(result.dayCount,0);
});


test('diagnostic rejects invalid trend and minimum-sample thresholds', () => {
  for (const trendDelta of [0, -1, Infinity, NaN]) {
    assert.throws(
      () => buildHygrometricDiagnosis(makeRows(), { trendDelta }),
      RangeError
    );
  }
  for (const minSamples of [0, -1, 1.5, Infinity, NaN]) {
    assert.throws(
      () => buildHygrometricDiagnosis(makeRows(), { minSamples }),
      RangeError
    );
  }
});


test('une couverture juste sous 20 % ne doit pas être arrondie au seuil modéré',()=>{
 const start=new Date(2026,10,10,0,0,0).getTime();
 const rows=[];
 let timestamp=start;
 rows.push({t:timestamp,st:20,sh:60,te:10,he:40});
 // Dix intervalles exploitables de 1,996 h totalisent exactement 19,96 h.
 for(let i=0;i<10;i++){
  timestamp+=7185600;
  rows.push({t:timestamp,st:20,sh:60,te:10,he:40});
 }
 // Treize grandes lacunes (> 2 h) portent l'étendue totale à exactement 100 h.
 const longGaps=[...Array(12).fill(21600000),28944000];
 for(const gap of longGaps){
  timestamp+=gap;
  rows.push({t:timestamp,st:20,sh:60,te:10,he:40});
 }
 const result=buildHygrometricDiagnosis(rows);
 assert.equal(result.sampleCount,24);
 assert.equal(result.observedHours,19.96);
 assert.equal(result.coverageSpanHours,100);
 assert.equal(result.confidenceBasis.observedCoveragePercent,20);
 assert.equal(result.coverageLevel,'faible');
});
