/** @typedef {import('../types/vmi-types.js').VmiRecord} VmiRecord */
/** @typedef {import('../types/vmi-types.js').AnalysisOptions} AnalysisOptions */

import { median } from './statistics.js';
import { localDateKey, shiftLocalDate } from './date-utils.js';
import { absoluteHumidity } from './psychrometry.js';
import { isPlaceholderSensorRecord, isPlausibleHumidity, isPlausibleTemperature } from './data-quality.js';

/**
 * analyzeSpeedLevels — contrat d'entrée/sortie documenté pour l'analyse statique de l'IDE.
 * @param {VmiRecord[]} data Paramètre data.
 * @param {number} minSamples Paramètre minSamples.
 * @param {number} targetRH Paramètre targetRH.
 * @returns {import('../types/vmi-types.js').SpeedLevelResult} Comparaison descriptive des niveaux manuels.
 */
export function analyzeSpeedLevels(data, minSamples = 10, targetRH = 50) {
  if (!Number.isInteger(minSamples) || minSamples <= 0) {
    throw new RangeError('minSamples doit être un entier strictement positif.');
  }

  const eligibleRows = (Array.isArray(data) ? data : []).filter(r =>
    !isPlaceholderSensorRecord(r) && Number.isFinite(r?.vmiModeRaw) && [1,2,3].includes(r.vmiModeRaw) &&
    Number.isFinite(r.sh) && isPlausibleHumidity(r.sh) &&
    Number.isFinite(r.st) && isPlausibleTemperature(r.st)
  );
  // Un même mode et horodatage ne représentent qu'une observation ;
  // la dernière ligne valide rencontrée prévaut. Les imports sans date
  // ou avec une date hors plage restent conservés pour compatibilité.
  const uniqueRows = new Map();
  const untimedRows = [];
  for (const row of eligibleRows) {
    if (Number.isFinite(row.t) && Number.isFinite(new Date(row.t).getTime())) {
      uniqueRows.set(`${row.vmiModeRaw}:${row.t}`, row);
    } else {
      untimedRows.push(row);
    }
  }
  const rows = [...untimedRows, ...uniqueRows.values()];
  const groups = [1,2,3].map(v => {
    const samples = rows.filter(r => r.vmiModeRaw === v).sort((a,b)=>a.t-b.t);
    const deltas = samples.map(r => {
      const inside = absoluteHumidity(r.st,r.sh);
      const incoming = Number.isFinite(r.te) && isPlausibleTemperature(r.te) &&
        Number.isFinite(r.he) && isPlausibleHumidity(r.he)
        ? absoluteHumidity(r.te,r.he) : null;
      return inside != null && incoming != null ? inside-incoming : null;
    }).filter(Number.isFinite);
    const times=samples.map(r=>r.t).filter(t=>Number.isFinite(t)&&Number.isFinite(new Date(t).getTime()));
    const coveredDays=new Set(times.map(localDateKey));
    const rpms=samples.map(r=>r.rpm).filter(v=>Number.isFinite(v)&&v>0&&v<10000);
    const firstAt=times.length?times.reduce((min,time)=>Math.min(min,time),Infinity):null;
    const lastAt=times.length?times.reduce((max,time)=>Math.max(max,time),-Infinity):null;
    return {
      v,n:samples.length,sharedDays:0,
      daysCovered:coveredDays.size,
      coveredDayKeys:[...coveredDays],
      rh:median(samples.map(r=>r.sh)),
      ha:median(samples.map(r=>absoluteHumidity(r.st,r.sh))),
      delta:median(deltas),
      dryingShare:deltas.length?deltas.filter(v=>v>1).length/deltas.length:null,
      rpm:median(rpms),
      rpmSamples:rpms.length,
      deltaSamples:deltas.length,
      firstAt,
      lastAt,
      spanHours:times.length>1?(lastAt-firstAt)/3600000:0
    };
  });
  const sufficient=groups.filter(g=>g.n>=minSamples);
  const dayKeysBySpeed=new Map(groups.map(group=>[group.v,new Set(group.coveredDayKeys)]));
  for(const group of groups){
    const ownDays=dayKeysBySpeed.get(group.v);
    group.sharedDays=Math.max(0,...sufficient.filter(other=>other.v!==group.v).map(other=>
      [...ownDays].filter(day=>dayKeysBySpeed.get(other.v).has(day)).length
    ));
    delete group.coveredDayKeys;
  }
  const status=rows.length===0?'no-speed-data':sufficient.length?'comparison-ready':'insufficient';
  return {groups,status,bestSpeed:null,minSamples,targetRH,sampleCount:rows.length,
    comparableGroups:sufficient.length};
}

/**
 * analyzeSpeedTimeContext — contrat d'entrée/sortie documenté pour l'analyse statique de l'IDE.
 * @param {VmiRecord[]} data Relevés hygrométriques et modes manuels.
 * @param {AnalysisOptions} options Seuils minimaux de comparaison.
 * @returns {import('../types/vmi-types.js').SpeedTimeContextResult} Groupes horaires et comparaisons descriptives.
 */
export function analyzeSpeedTimeContext(data, { minSamples = 5, minDays = 2, minSamplesPerDay = 3 } = {}) {
  for (const [name, value] of Object.entries({ minSamples, minDays, minSamplesPerDay })) {
    if (!Number.isInteger(value) || value <= 0) {
      throw new RangeError(`${name} doit être un entier strictement positif.`);
    }
  }

  const uniqueRows=new Map();
  for(const row of Array.isArray(data)?data:[]){
    if(isPlaceholderSensorRecord(row)||!Number.isFinite(row?.t)||!Number.isFinite(row?.vmiModeRaw)||![1,2,3].includes(row.vmiModeRaw)||
      !Number.isFinite(row.st)||!isPlausibleTemperature(row.st)||
      !Number.isFinite(row.sh)||!isPlausibleHumidity(row.sh))continue;
    uniqueRows.set(`${row.vmiModeRaw}:${row.t}`,row);
  }
  const rows=[...uniqueRows.values()];
  const buckets=['00–05 h','06–11 h','12–17 h','18–23 h'];
  const bySpeedBucketDay=new Map();
  const dayKey=localDateKey;
  for(const row of rows){
    const bucket=Math.floor(new Date(row.t).getHours()/6);
    const key=row.vmiModeRaw+':'+bucket;
    if(!bySpeedBucketDay.has(key))bySpeedBucketDay.set(key,new Map());
    const days=bySpeedBucketDay.get(key),day=dayKey(row.t);
    if(!days.has(day))days.set(day,[]);
    days.get(day).push(row);
  }
  const summarizeDay=samples=>{
    const incoming=samples.filter(r=>Number.isFinite(r.te)&&isPlausibleTemperature(r.te)&&
      Number.isFinite(r.he)&&isPlausibleHumidity(r.he));
    const deltas=incoming.map(r=>absoluteHumidity(r.st,r.sh)-absoluteHumidity(r.te,r.he));
    const rpms=samples.map(r=>r.rpm).filter(v=>Number.isFinite(v)&&v>0&&v<10000);
    return {
      medianRH:median(samples.map(r=>r.sh)),
      medianIndoorHA:median(samples.map(r=>absoluteHumidity(r.st,r.sh))),
      medianIncomingHA:median(incoming.map(r=>absoluteHumidity(r.te,r.he))),
      medianDeltaHA:median(deltas),
      deltaSamples:deltas.length,
      medianRPM:median(rpms),
      rpmSamples:rpms.length
    };
  };
  // Chaque date pèse autant : on calcule d'abord une médiane par jour,
  // puis la médiane de ces valeurs journalières (et non une médiane globale pondérée par le volume).
  const summarize=daySamples=>{
    const daily=daySamples.map(samples=>summarizeDay(samples));
    const sum=key=>daily.reduce((total,item)=>total+item[key+'Samples'],0);
    return {
      medianRH:median(daily.map(day=>day.medianRH)),
      medianIndoorHA:median(daily.map(day=>day.medianIndoorHA)),
      medianIncomingHA:median(daily.map(day=>day.medianIncomingHA)),
      medianDeltaHA:median(daily.map(day=>day.medianDeltaHA)),
      deltaSamples:sum('delta'),
      medianRPM:median(daily.map(day=>day.medianRPM)),
      rpmSamples:sum('rpm'),
      dayCount:daily.length,
      daily
    };
  };
  const comparisons=[];
  const groupCandidates=new Map();
  for(let bucket=0;bucket<4;bucket++){
    for(const pair of [[1,2],[1,3],[2,3]]){
      const firstDays=bySpeedBucketDay.get(pair[0]+':'+bucket)||new Map();
      const secondDays=bySpeedBucketDay.get(pair[1]+':'+bucket)||new Map();
      const sharedDayKeys=[...firstDays.keys()].filter(day=>secondDays.has(day)).sort();
      // Une date n'est comparable que si les deux modes y disposent chacun
      // d'au moins minSamplesPerDay relevés : les journées trop peu documentées
      // ne doivent pas suffire à rendre une comparaison prête.
      const qualifiedDayKeys=sharedDayKeys.filter(day=>
        firstDays.get(day).length>=minSamplesPerDay&&secondDays.get(day).length>=minSamplesPerDay
      );
      const firstDaySamples=qualifiedDayKeys.map(day=>firstDays.get(day));
      const secondDaySamples=qualifiedDayKeys.map(day=>secondDays.get(day));
      const firstSamples=firstDaySamples.flat();
      const secondSamples=secondDaySamples.flat();
      const ready=qualifiedDayKeys.length>=minDays&&firstSamples.length>=minSamples&&secondSamples.length>=minSamples;
      const firstStats=ready?summarize(firstDaySamples):null;
      const secondStats=ready?summarize(secondDaySamples):null;
      const comparison={
        bucket,label:buckets[bucket],speeds: /** @type {[number,number]} */ (pair),
        sharedDayCount:sharedDayKeys.length,
        qualifiedDayCount:qualifiedDayKeys.length,
        sampleCountFirst:firstSamples.length,
        sampleCountSecond:secondSamples.length,
        ready,
        reason:ready?null:qualifiedDayKeys.length<minDays
          ? `Pas assez de dates communes avec au moins ${minSamplesPerDay} relevés par mode`
          : 'Pas assez de relevés sur les dates communes retenues',
        first:firstStats,
        second:secondStats,
        medianIncomingHADifference:ready?median(firstStats.daily.map((day,index)=>
          (secondStats.daily[index].medianIncomingHA??NaN)-(day.medianIncomingHA??NaN)
        )):null,
        medianDeltaHADifference:ready?median(firstStats.daily.map((day,index)=>
          (secondStats.daily[index].medianDeltaHA??NaN)-(day.medianDeltaHA??NaN)
        )):null,
        sharedDayKeys,
        qualifiedDayKeys
      };
      comparisons.push(comparison);
      for(const [speed,stats,otherSpeed,sampleCount] of [
        [pair[0],comparison.first,pair[1],firstSamples.length],
        [pair[1],comparison.second,pair[0],secondSamples.length]
      ]){
        const key=speed+':'+bucket;
        const candidate={
          speed,bucket,label:buckets[bucket],otherSpeed,
          sampleCount,dayCount:qualifiedDayKeys.length,sharedDays:qualifiedDayKeys.length,
          sharedDayCount:sharedDayKeys.length,qualifiedDayCount:qualifiedDayKeys.length,
          ready,stats
        };
        const current=groupCandidates.get(key);
        if(!current||candidate.sharedDays>current.sharedDays||
          (candidate.sharedDays===current.sharedDays&&candidate.ready&&!current.ready)||
          (candidate.sharedDays===current.sharedDays&&candidate.ready===current.ready&&candidate.sampleCount>current.sampleCount)){
          groupCandidates.set(key,candidate);
        }
      }
    }
  }
  const groups=[];
  for(let bucket=0;bucket<4;bucket++){
    for(const speed of [1,2,3]){
      const candidate=groupCandidates.get(speed+':'+bucket);
      groups.push(candidate?{
        ...candidate,
        medianRH:candidate.stats?.medianRH??null,
        medianIndoorHA:candidate.stats?.medianIndoorHA??null,
        medianIncomingHA:candidate.stats?.medianIncomingHA??null,
        medianDeltaHA:candidate.stats?.medianDeltaHA??null,
        deltaSamples:candidate.stats?.deltaSamples??0,
        medianRPM:candidate.stats?.medianRPM??null,
        rpmSamples:candidate.stats?.rpmSamples??0
      }:{
        speed,bucket,label:buckets[bucket],otherSpeed:null,
        sampleCount:0,dayCount:0,sharedDays:0,sharedDayCount:0,qualifiedDayCount:0,ready:false,
        medianRH:null,medianIndoorHA:null,medianIncomingHA:null,
        medianDeltaHA:null,deltaSamples:0,medianRPM:null,rpmSamples:0
      });
    }
  }
  return {
    groups,
    comparisons,
    minSamples,
    minDays,
    minSamplesPerDay,
    comparableBuckets:[...new Set(comparisons.filter(c=>c.ready).map(c=>c.bucket))]
  };
}

/**
 * compareOperatingPeriods — contrat d'entrée/sortie documenté pour l'analyse statique de l'IDE.
 * @param {VmiRecord[]} data Historique des relevés VMI.
 * @param {AnalysisOptions} options Paramètres de fenêtre et de couverture.
 * @returns {import('../types/vmi-types.js').OperatingPeriodsResult} Comparaison des périodes successives.
 */
export function compareOperatingPeriods(data, {
  periodDays = 7, minSamples = 12, minDays = 3
} = {}) {
  for (const [name, value] of Object.entries({ periodDays, minSamples, minDays })) {
    if (!Number.isInteger(value) || value <= 0) {
      throw new RangeError(`${name} doit être un entier strictement positif.`);
    }
  }

  const uniqueRows = new Map();
  for (const row of Array.isArray(data) ? data : []) {
    if (!Number.isFinite(row?.t) ||
        !Number.isFinite(new Date(row.t).getTime()) ||
        !Number.isFinite(row?.vmiModeRaw) || ![1, 2, 3].includes(row.vmiModeRaw)) continue;
    uniqueRows.set(`${row.vmiModeRaw}:${row.t}`, row);
  }
  const rows = [...uniqueRows.values()];
  if (!rows.length) {
    return { status: 'no-mode-data', periodDays, minSamples, minDays, periods: [], comparisons: [] };
  }

  const latestTimestamp = rows.reduce((latest, row) => Math.max(latest, row.t), -Infinity);
  const currentEnd = shiftLocalDate(latestTimestamp, 1);
  const currentStart = shiftLocalDate(currentEnd, -periodDays);
  const previousStart = shiftLocalDate(currentStart, -periodDays);
  const periods = [
    { id: 'previous', start: previousStart, end: currentStart },
    { id: 'current', start: currentStart, end: currentEnd }
  ].map(period => ({
    id: period.id,
    start: localDateKey(period.start.getTime()),
    end: localDateKey(shiftLocalDate(period.end, -1).getTime()),
    startMs: period.start.getTime(),
    endMs: period.end.getTime()
  }));

  const metrics = /** @type {Array<{key:'debit'|'rpm'|'vmiPwmRaw'|'motorPressureRaw',label:string,unit:string,verified?:boolean}>} */ ([
    { key: 'debit', label: 'Débit', unit: 'm³/h', verified: true },
    { key: 'rpm', label: 'Régime moteur', unit: 'tr/min' },
    { key: 'vmiPwmRaw', label: 'PWM', unit: 'valeur brute' },
    { key: 'motorPressureRaw', label: 'Pression moteur', unit: 'valeur brute, unité inconnue' }
  ]);
  const comparisons = [];
  for (const mode of [1, 2, 3]) {
    for (let bucket = 0; bucket < 4; bucket++) {
      const periodStats = periods.map(period => {
        const samples = rows.filter(row =>
          row.vmiModeRaw === mode &&
          row.t >= period.startMs && row.t < period.endMs &&
          new Date(row.t).getHours() >= bucket * 6 &&
          new Date(row.t).getHours() < (bucket + 1) * 6
        );
        const days = new Set(samples.map(row => localDateKey(row.t)));
        const values = Object.fromEntries(metrics.map(metric => {
          const valid = samples.map(row => row[metric.key]).filter((value) =>
            typeof value === 'number' && Number.isFinite(value) &&
            (metric.key !== 'rpm' || (value > 0 && value < 10000)) &&
            (metric.key === 'debit' ? value >= 0 : metric.key === 'rpm' ? value > 0 && value < 10000 : true)
          );
          return [metric.key, { median: median(valid), count: valid.length }];
        }));
        return {
          id: period.id, sampleCount: samples.length, dayCount: days.size,
          ready: samples.length >= minSamples && days.size >= minDays,
          values
        };
      });
      const [previous, current] = periodStats;
      /** @type {Record<string, {previous:number,current:number,absolute:number|null,relativePercent:number|null,unit:string}|null>} */
      const deltas = {};
      if (previous.ready && current.ready) {
        for (const metric of metrics) {
          const before = previous.values[metric.key].median;
          const after = current.values[metric.key].median;
          const enoughMetricSamples =
            previous.values[metric.key].count >= minSamples &&
            current.values[metric.key].count >= minSamples;
          if (!enoughMetricSamples || before == null || after == null) {
            deltas[metric.key] = null;
            continue;
          }
          const absoluteDelta = after - before;
          const relativeDelta = before !== 0 ? (absoluteDelta / Math.abs(before)) * 100 : null;
          deltas[metric.key] = {
            previous: before,
            current: after,
            absolute: Number.isFinite(absoluteDelta) ? absoluteDelta : null,
            relativePercent: Number.isFinite(relativeDelta) ? relativeDelta : null,
            unit: metric.unit
          };
        }
      }
      comparisons.push({
        mode, bucket, label: ['00–05 h','06–11 h','12–17 h','18–23 h'][bucket],
        previous, current,
        comparable: previous.ready && current.ready,
        deltas
      });
    }
  }
  for (const item of comparisons) {
    item.comparable = item.comparable && metrics.some(metric =>
      item.previous.values[metric.key].count >= minSamples &&
      item.current.values[metric.key].count >= minSamples &&
      item.previous.values[metric.key].median != null &&
      item.current.values[metric.key].median != null
    );
  }
  const comparableCount = comparisons.filter(item => item.comparable).length;
  return {
    status: comparableCount ? 'comparison-available' : 'insufficient-data',
    periodDays, minSamples, minDays, periods, comparisons,
    comparableCount,
    limits: [
      'Comparaison descriptive de deux périodes calendaires successives, à Mode et tranche horaire identiques.',
      'Chaque période doit contenir au moins le nombre minimal de relevés et de jours distincts.',
      'Les médianes ne neutralisent pas les différences de météo, d’occupation, d’ouvertures, ni les changements de réglage non consignés.',
      'Une variation de débit ou de régime moteur ne prouve pas un encrassement du filtre ni une panne.',
      'PWM et Pression moteur restent des valeurs brutes sans unité physique confirmée.'
    ]
  };
}

/**
 * summarizeOperatingReference — contrat d'entrée/sortie documenté pour l'analyse statique de l'IDE.
 * @param {VmiRecord[]} data Historique des relevés VMI.
 * @param {{minSamples?: number}} options Effectif minimal par groupe.
 * @returns {import('../types/vmi-types.js').OperatingReferenceResult} Référence descriptive de fonctionnement.
 */
export function summarizeOperatingReference(data, { minSamples = 10 } = {}) {
  if (!Number.isInteger(minSamples) || minSamples <= 0) {
    throw new RangeError('minSamples doit être un entier strictement positif.');
  }

  const uniqueTimedRows = new Map();
  const untimedRows = [];
  for (const row of Array.isArray(data) ? data : []) {
    if (!Number.isFinite(row?.vmiModeRaw)) continue;
    if (Number.isFinite(row.t) && Number.isFinite(new Date(row.t).getTime())) {
      uniqueTimedRows.set(`${row.vmiModeRaw}:${row.t}`, row);
    } else {
      untimedRows.push(row);
    }
  }
  const rows = [...untimedRows, ...uniqueTimedRows.values()];
  const modes = new Map();
  for (const row of rows) {
    if (!modes.has(row.vmiModeRaw)) modes.set(row.vmiModeRaw, []);
    modes.get(row.vmiModeRaw).push(row);
  }
  const metrics = [
    { key: 'debit', label: 'Débit', unit: 'm³/h', verified: true },
    { key: 'rpm', label: 'Régime moteur', unit: 'tr/min confirmé', verified: true },
    { key: 'vmiPwmRaw', label: 'PWM', unit: 'valeur brute', verified: false },
    { key: 'motorPressureRaw', label: 'Pression moteur', unit: 'unité à confirmer', verified: false },
    { key: 'consDpRaw', label: 'Cons DP', unit: 'sens et unité à confirmer', verified: false }
  ];
  const groups = [...modes.entries()].sort((a, b) => a[0] - b[0]).map(([mode, samples]) => {
    const fields = metrics.map(metric => {
      const values = samples.map(row => row?.[metric.key]).filter((value) =>
        typeof value === 'number' && Number.isFinite(value) &&
        (metric.key === 'debit' ? value >= 0 : metric.key === 'rpm' ? value > 0 && value < 10000 : true)
      );
      const center = median(values);
      const min = values.length ? values.reduce((minimum, value) => Math.min(minimum, value), Infinity) : null;
      const max = values.length ? values.reduce((maximum, value) => Math.max(maximum, value), -Infinity) : null;
      return {
        ...metric, count: values.length, median: center,
        min, max,
        medianAbsoluteDeviation: center == null ? null : median(values.map(value => Math.abs(value - center)))
      };
    });
    const timestamps = samples.map(row => row?.t).filter(timestamp => Number.isFinite(timestamp) && Number.isFinite(new Date(timestamp).getTime()));
    const firstAt = timestamps.length ? timestamps.reduce((minimum, timestamp) => Math.min(minimum, timestamp), Infinity) : null;
    const lastAt = timestamps.length ? timestamps.reduce((maximum, timestamp) => Math.max(maximum, timestamp), -Infinity) : null;
    const days = new Set(timestamps.map(timestamp => {
      const date = new Date(timestamp);
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    }));
    const hasMetrics = fields.some(field => field.count >= minSamples);
    return {
      mode, sampleCount: samples.length, dayCount: days.size,
      firstAt,
      lastAt,
      ready: samples.length >= minSamples && days.size >= 2 && hasMetrics,
      fields
    };
  });
  return {
    status: groups.some(group => group.ready) ? 'reference-available' : groups.length ? 'provisional' : 'no-mode-data',
    minSamples, groups,
    limits: [
      'Référence descriptive calculée sur les données importées actuellement, séparément pour chaque mode VMI+.',
      'Le champ Mode est distinct du champ Vitesse brut ; aucun code brut n’est converti en niveau manuel.',
      'Les médianes et plages ne prouvent ni un fonctionnement normal, ni une panne, ni une cause.',
      'PWM, Pression moteur et Cons DP restent des valeurs brutes : aucune unité physique ni consommation n’est déduite.',
      'Une comparaison temporelle fiable nécessitera plusieurs exports couvrant des périodes distinctes et comparables.'
    ]
  };
}

/**
 * summarizeRawVmiMode — contrat d'entrée/sortie documenté pour l'analyse statique de l'IDE.
 * @param {VmiRecord[]} data Paramètre data.
 * @returns {Array<{mode:number,sampleCount:number,medianDebit:number|null,minDebit:number|null,maxDebit:number|null,medianRenewalRate:number|null,referenceDebit:number|null,referenceRenewalRate:number|null}>} Résumé des codes Mode bruts.
 */
export function summarizeRawVmiMode(data) {
  const groups = new Map();
  const uniqueTimedSamples = new Map();
  for (const row of Array.isArray(data) ? data : []) {
    if (!Number.isFinite(row?.vmiModeRaw)) continue;
    const mode = row.vmiModeRaw;
    if (!groups.has(mode)) groups.set(mode, []);
    if (!Number.isFinite(row.debit) || row.debit < 0) continue;
    const volume = Number.isFinite(row.volumeRaw) && row.volumeRaw > 0 ? row.volumeRaw : null;
    const sample = { debit: row.debit, renewalRate: volume ? row.debit / volume : null };
    if (Number.isFinite(row.t) && Number.isFinite(new Date(row.t).getTime())) {
      uniqueTimedSamples.set(`${mode}:${row.t}`, { mode, sample });
    } else {
      groups.get(mode).push(sample);
    }
  }
  for (const { mode, sample } of uniqueTimedSamples.values()) groups.get(mode).push(sample);
  // Référence communiquée par l'utilisateur : mode 3 = 184 m³/h.
  // Elle reste distincte des débits Debit (m³/h) réellement présents dans l'historique.
  if (!groups.has(3)) groups.set(3, []);
  return [...groups.entries()].sort((a,b)=>a[0]-b[0]).map(([mode, rows]) => ({
    mode, sampleCount: rows.length,
    medianDebit: median(rows.map(r=>r.debit)),
    minDebit: rows.length ? rows.reduce((minimum, row) => Math.min(minimum, row.debit), Infinity) : null,
    maxDebit: rows.length ? rows.reduce((maximum, row) => Math.max(maximum, row.debit), -Infinity) : null,
    medianRenewalRate: median(rows.map(r=>r.renewalRate).filter(Number.isFinite)),
    referenceDebit: mode === 3 ? 184 : null,
    referenceRenewalRate: mode === 3 ? 184 / 337 : null
  }));
}

/**
 * summarizeRawVmiSpeed — contrat d'entrée/sortie documenté pour l'analyse statique de l'IDE.
 * @param {VmiRecord[]} data Paramètre data.
 * @returns {Array<{code:number,sampleCount:number,medianDebit:number|null,minDebit:number|null,maxDebit:number|null}>} Résumé des codes Vitesse bruts.
 */
export function summarizeRawVmiSpeed(data) {
  const groups = new Map();
  const uniqueTimedValues = new Map();
  for (const row of Array.isArray(data) ? data : []) {
    if (!Number.isFinite(row?.vmiSpeedRaw)) continue;
    const code = row.vmiSpeedRaw;
    if (!groups.has(code)) groups.set(code, []);
    if (!Number.isFinite(row.debit) || row.debit < 0) continue;
    if (Number.isFinite(row.t) && Number.isFinite(new Date(row.t).getTime())) {
      uniqueTimedValues.set(`${code}:${row.t}`, { code, debit: row.debit });
    } else {
      groups.get(code).push(row.debit);
    }
  }
  for (const { code, debit } of uniqueTimedValues.values()) groups.get(code).push(debit);
  return [...groups.entries()].sort((a,b)=>a[0]-b[0]).map(([code, values]) => ({
    code,
    sampleCount: values.length,
    medianDebit: median(values),
    minDebit: values.length ? values.reduce((minimum, value) => Math.min(minimum, value), Infinity) : null,
    maxDebit: values.length ? values.reduce((maximum, value) => Math.max(maximum, value), -Infinity) : null
  }));
}
