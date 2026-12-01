import test from 'node:test';
import assert from 'node:assert/strict';
import { createBackupSnapshot, mergeBackupData } from '../js/modules/backup.js';

const MIN_VALID = new Date(2025, 0, 1).getTime();

test('createBackupSnapshot conserve le format JSON v13', () => {
  const snapshot = createBackupSnapshot({hist:[{t:MIN_VALID,sh:50}],live:[{t:MIN_VALID+1,sh:51}],meta:{lastSync:123},exportedAt:'2026-11-13T12:00:00.000Z'});
  assert.deepEqual(snapshot,{app:'vmi-purevent',version:1,exportedAt:'2026-11-13T12:00:00.000Z',hist:[{t:MIN_VALID,sh:50}],live:[{t:MIN_VALID+1,sh:51}],meta:{lastSync:123}});
});

test('mergeBackupData ajoute et enrichit sans perdre les champs existants', () => {
  const result=mergeBackupData({backup:{app:'vmi-purevent',hist:[{t:MIN_VALID,sh:99,st:null,te:16.4},{t:MIN_VALID+1,sh:52},{t:MIN_VALID-1,sh:30}]},currentHist:[{t:MIN_VALID,sh:48,st:19.2,te:null}],minValid:MIN_VALID});
  assert.equal(result.hist.length,3);
  assert.deepEqual(result.hist[1],{t:MIN_VALID,sh:99,st:19.2,te:16.4});
  assert.equal(result.hist[2].sh,52);
  assert.equal(result.hist[0].sh,30);
  assert.equal(result.addedHistory,2);
  assert.equal(result.enrichedHistory,1);
});

test('mergeBackupData conserve une ligne brute ancienne en archive sans la rendre exploitable', () => {
  const raw={t:MIN_VALID+1000,rk:'09/04/2018 12:00:00',rpm:900};
  const result=mergeBackupData({
    backup:{app:'vmi-purevent',hist:[raw]},
    minValid:MIN_VALID
  });
  assert.deepEqual(result.hist,[raw]);
  assert.equal(result.addedHistory,1);
});

test('mergeBackupData ignore les relevés historiques futurs', () => {
  const now = new Date(2026, 10, 17, 12).getTime();
  const future = { t: now + 60_000, sh: 90 };
  const result = mergeBackupData({
    backup: { app:'vmi-purevent', hist:[{ t: now - 60_000, sh: 50 }, future] },
    currentHist: [{ t: now + 120_000, sh: 80 }],
    minValid: MIN_VALID,
    maxTimestamp: now
  });
  assert.deepEqual(result.hist, [{ t: now - 60_000, sh: 50 }]);
});

test('mergeBackupData fusionne les relevés directs sans doublons et limite à 10000', () => {
  const result=mergeBackupData({backup:{app:'vmi-purevent',hist:[],live:[{t:1,sh:99},{t:2,sh:41}]},currentLive:[{t:1,sh:40}],minValid:MIN_VALID});
  assert.deepEqual(result.live,[{t:1,sh:99},{t:2,sh:41}]);
  assert.equal(result.addedLive,1);
  const capped=mergeBackupData({backup:{app:'vmi-purevent',hist:[],live:Array.from({length:5},(_,i)=>({t:i+3}))},currentLive:[{t:1}],minValid:MIN_VALID,maxLive:3});
  assert.deepEqual(capped.live.map(r=>r.t),[5,6,7]);
});

test('mergeBackupData conserve la dernière synchronisation la plus récente', () => {
  const result=mergeBackupData({backup:{app:'vmi-purevent',hist:[],meta:{lastSync:200}},currentMeta:{lastSync:300,other:'kept'},minValid:MIN_VALID});
  assert.deepEqual(result.meta,{lastSync:300,other:'kept'});
});

test('mergeBackupData refuse une sauvegarde au mauvais format', () => {
  assert.throws(()=>mergeBackupData({backup:{app:'autre',hist:[]},minValid:MIN_VALID}),/non reconnu/);
  assert.throws(()=>mergeBackupData({backup:{app:'vmi-purevent',hist:{}},minValid:MIN_VALID}),/non reconnu/);
});

test('mergeBackupData laisse les relevés directs inchangés si le champ live est absent', () => {
  const currentLive=[{t:9,sh:49},{t:3,sh:51}];
  const result=mergeBackupData({backup:{app:'vmi-purevent',hist:[]},currentLive,minValid:MIN_VALID});
  assert.deepEqual(result.live,currentLive);
});

test('la sauvegarde conserve les champs historiques et les nouveaux champs bruts', () => {
  const row={t:MIN_VALID,rk:'09/04/2018 00:31:04',d:155,st:17.9,sh:61,t1:10.8,h1:88,te:10.7,he:89,rpm:1372,fil:141,vit:null,boost:null,hol:null,fixed:true,vmiSpeedRaw:3,debit:121};
  const snapshot=createBackupSnapshot({hist:[row],live:[],meta:{lastSync:123},exportedAt:'2026-11-13T05:11:52.511Z'});
  assert.equal(snapshot.version,1);
  assert.deepEqual(snapshot.hist[0],row);
  assert.deepEqual(Object.keys(snapshot),['app','version','exportedAt','hist','live','meta']);
});

test('les anciens champs de compteurs externes sont ignorés dans les sauvegardes', () => {
  const snapshot = createBackupSnapshot({ hist:[], live:[], meta:{}, energyReadings:[{ id:'legacy-meter', kwh:12 }] });
  assert.equal(Object.hasOwn(snapshot, 'energyReadings'), false);
  const restored = mergeBackupData({
    backup:{ app:'vmi-purevent', hist:[], energyReadings:[{ id:'legacy-meter', kwh:12 }] },
    minValid:MIN_VALID
  });
  assert.equal(Object.hasOwn(restored, 'energyReadings'), false);
});

test('refuse les paramètres de restauration invalides avant toute fusion', () => {
  const backup = { app:'vmi-purevent', hist:[], live:[{t:1}] };
  for (const minValid of [undefined, null, NaN, Infinity, -Infinity, 0, -1]) {
    assert.throws(
      () => mergeBackupData({ backup, minValid }),
      RangeError
    );
  }
  for (const maxLive of [-1, 1.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(
      () => mergeBackupData({ backup, minValid:MIN_VALID, maxLive }),
      RangeError
    );
  }
});

test('accepte une limite live nulle sans comportement de découpage ambigu', () => {
  const result = mergeBackupData({
    backup:{ app:'vmi-purevent', hist:[], live:[{t:1},{t:2}] },
    currentLive:[{t:3}], minValid:MIN_VALID, maxLive:0
  });
  assert.deepEqual(result.live, []);
  assert.equal(result.addedLive, 2);
});

test('conserve le comportement de restauration avec les limites par défaut', () => {
  const live = Array.from({length:10002}, (_, index) => ({t:index + 1}));
  const result = mergeBackupData({
    backup:{ app:'vmi-purevent', hist:[], live },
    minValid:MIN_VALID
  });
  assert.equal(result.live.length, 10000);
  assert.equal(result.live[0].t, 3);
  assert.equal(result.live.at(-1).t, 10002);
});


test('la restauration écarte les relevés directs horodatés dans le futur', () => {
  const now = Date.UTC(2026, 10, 18, 12);
  const result = mergeBackupData({
    backup: {
      app:'vmi-purevent',
      hist:[],
      live:[
        {t:now - 60_000, sh:50},
        {t:now + 60_000, sh:90}
      ]
    },
    currentLive:[
      {t:now - 120_000, sh:45},
      {t:now + 120_000, sh:95}
    ],
    minValid:MIN_VALID,
    maxTimestamp:now
  });

  assert.deepEqual(result.live, [
    {t:now - 120_000, sh:45},
    {t:now - 60_000, sh:50}
  ]);
});



test('la restauration rejette les horodatages live finis mais hors plage JavaScript', () => {
  const invalidTimestamp = Number.MAX_VALUE;
  const result = mergeBackupData({
    backup: {
      app:'vmi-purevent',
      hist:[],
      live:[{t:invalidTimestamp, sh:90}]
    },
    currentLive:[{t:invalidTimestamp, sh:80}],
    minValid:MIN_VALID,
    maxTimestamp:invalidTimestamp
  });

  assert.deepEqual(result.live, []);
  assert.equal(result.addedLive, 0);
});


test('la restauration fusionne les champs des doublons déjà présents dans l’historique local', () => {
  const currentHist = [
    { t: MIN_VALID, sh: 48 },
    { t: MIN_VALID, st: 19.2 }
  ];

  const result = mergeBackupData({
    backup: { app:'vmi-purevent', hist:[] },
    currentHist,
    minValid:MIN_VALID
  });

  assert.deepEqual(result.hist, [{ t:MIN_VALID, sh:48, st:19.2 }]);
  assert.deepEqual(currentHist, [
    { t:MIN_VALID, sh:48 },
    { t:MIN_VALID, st:19.2 }
  ]);
});


test('la restauration fusionne les champs des doublons déjà présents dans les relevés directs', () => {
  const currentLive = [
    { t:MIN_VALID, sh:48 },
    { t:MIN_VALID, st:19.2 }
  ];

  const result = mergeBackupData({
    backup:{ app:'vmi-purevent', hist:[], live:[] },
    currentLive,
    minValid:MIN_VALID
  });

  assert.deepEqual(result.live, [{ t:MIN_VALID, sh:48, st:19.2 }]);
  assert.deepEqual(currentLive, [
    { t:MIN_VALID, sh:48 },
    { t:MIN_VALID, st:19.2 }
  ]);
});


test('le contrat du snapshot exige un objet meta et rejette les tableaux', () => {
  const snapshot = createBackupSnapshot({
    hist:[], live:[], meta:['lastSync', 123],
    exportedAt:'2026-11-18T12:00:00.000Z'
  });

  assert.deepEqual(snapshot.meta, {});
});


test('la restauration normalise les métadonnées locales non objet', () => {
  const result = mergeBackupData({
    backup:{ app:'vmi-purevent', hist:[] },
    currentMeta:['lastSync', '2026-11-18T12:00:00.000Z'],
    minValid:MIN_VALID
  });

  assert.deepEqual(result.meta, {});
});

test('les nouvelles sauvegardes incluent les transitions Bluetooth sans modifier les anciennes', () => {
  const stateTelemetry=[{
    t:MIN_VALID,volumeM3:337,rawSpeed:2,renewalRaw:360,
    airChangesPerHour:0.36,airflowM3h:121,fixedAirflow:false
  }];
  const snapshot=createBackupSnapshot({hist:[],live:[],meta:{},stateTelemetry});
  assert.deepEqual(snapshot.stateTelemetry,stateTelemetry);
  const legacy=createBackupSnapshot({hist:[],live:[],meta:{}});
  assert.equal(Object.hasOwn(legacy,'stateTelemetry'),false);
});

test('la restauration fusionne la télémétrie Bluetooth sans perdre les données locales', () => {
  const local={t:MIN_VALID,volumeM3:337,rawSpeed:2,renewalRaw:360,airChangesPerHour:0.36,airflowM3h:121,fixedAirflow:false};
  const imported={...local,t:MIN_VALID+1000,rawSpeed:3,renewalRaw:450,airChangesPerHour:0.45,airflowM3h:152};
  const result=mergeBackupData({
    backup:{app:'vmi-purevent',hist:[],stateTelemetry:[imported]},
    currentStateTelemetry:[local],minValid:MIN_VALID,maxTimestamp:MIN_VALID+1000
  });
  assert.deepEqual(result.stateTelemetry.map(record=>record.t),[MIN_VALID,MIN_VALID+1000]);
  assert.equal(result.stateTelemetry[1].renewalRaw,450);
});

test('une ancienne sauvegarde sans télémétrie préserve les transitions locales', () => {
  const currentStateTelemetry=[{t:MIN_VALID,volumeM3:337,rawSpeed:2,renewalRaw:360,airChangesPerHour:0.36,airflowM3h:121,fixedAirflow:false}];
  const result=mergeBackupData({
    backup:{app:'vmi-purevent',hist:[]},currentStateTelemetry,minValid:MIN_VALID
  });
  assert.deepEqual(result.stateTelemetry,currentStateTelemetry);
});
