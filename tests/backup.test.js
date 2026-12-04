import test from 'node:test';
import assert from 'node:assert/strict';
import { createBackupSnapshot, createBackupSnapshotV2, createBackupSnapshotV3, mergeBackupData } from '../js/modules/backup.js';
import { getSourceArchive, saveSourceArchive, verifySourceArchive } from '../js/modules/source-archive.js';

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

test('les essais d’usine sont conservés dans les sauvegardes et restaurations sans devenir exploitables', () => {
  const factory = { t:MIN_VALID+1000, rk:'18/05/2026 12:00:00', factoryTest:true, sh:70 };
  const operational = { t:MIN_VALID+2000, rk:'20/05/2026 12:00:00', sh:55 };
  const snapshot = createBackupSnapshot({hist:[factory,operational],live:[],meta:{vmiInstallDate:'2026-05-19'}});
  assert.deepEqual(snapshot.hist,[factory,operational]);
  const restored = mergeBackupData({backup:snapshot,minValid:MIN_VALID});
  assert.ok(restored.hist.some(record=>record.factoryTest===true));
  assert.ok(restored.hist.some(record=>record.rk===operational.rk));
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

test('createBackupSnapshotV2 inclut les sources originales vérifiées sans changer le format v1', async () => {
  const values = new Map();
  const store = {
    async get(key) { return values.get(key); },
    async setMany(entries) { for (const [key, value] of entries) values.set(key, value); }
  };
  const file = new Blob(['Date;Mode;Debit\n02/12/2026;1;125'], { type:'text/csv' });
  Object.defineProperties(file, {
    name: { value:'export-vmi.csv' },
    lastModified: { value:1796198400000 }
  });
  const saved = await saveSourceArchive(file, store, { importedAt:'2026-12-02T08:00:00.000Z' });
  const archive = await getSourceArchive(store, saved.id);
  const snapshot = await createBackupSnapshotV2({
    hist:[{t:MIN_VALID,sh:50}],
    live:[],
    meta:{},
    sourceArchives:[archive],
    exportedAt:'2026-12-02T09:00:00.000Z'
  });
  const parsed = JSON.parse(JSON.stringify(snapshot));

  assert.equal(snapshot.version, 2);
  assert.equal(snapshot.sourceArchives.length, 1);
  assert.equal(snapshot.sourceArchives[0].sha256, saved.id);
  assert.equal(typeof snapshot.sourceArchives[0].contentBase64, 'string');
  assert.equal(parsed.sourceArchives[0].contentBase64, snapshot.sourceArchives[0].contentBase64);
  assert.equal((await verifySourceArchive(archive)).valid, true);
  assert.equal(createBackupSnapshot({hist:[],live:[],meta:{}}).version, 1);
});

test('createBackupSnapshotV2 refuse une archive source corrompue', async () => {
  const values = new Map();
  const store = {
    async get(key) { return values.get(key); },
    async setMany(entries) { for (const [key, value] of entries) values.set(key, value); }
  };
  const file = new Blob(['original'], { type:'text/csv' });
  Object.defineProperties(file, { name:{value:'source.csv'}, lastModified:{value:1} });
  const saved = await saveSourceArchive(file, store);
  const archive = await getSourceArchive(store, saved.id);
  const corrupt = { ...archive, blob:new Blob(['modifie!']) };

  await assert.rejects(
    createBackupSnapshotV2({hist:[],live:[],meta:{},sourceArchives:[corrupt]}),
    /invalide|corrompue/
  );
});

test('mergeBackupData accepte v2 pour les données normalisées et refuse les versions inconnues', () => {
  const result = mergeBackupData({
    backup:{app:'vmi-purevent',version:2,hist:[{t:MIN_VALID,sh:52}],sourceArchives:[]},
    minValid:MIN_VALID
  });
  assert.equal(result.hist.length, 1);
  assert.throws(
    () => mergeBackupData({backup:{app:'vmi-purevent',version:4,hist:[]},minValid:MIN_VALID}),
    /Version de sauvegarde/
  );
});


const liveSample = (t, sessionId='session-a') => ({
  t,sessionId,st:20,sh:50,stRaw:null,shRaw:null,t1:19,h1:60,t1Raw:null,h1Raw:null,te:17,he:70,teRaw:null,heRaw:null,
  rawSpeed:1,boost:false,holiday:false,renewal:360,airChangesPerHour:0.36,
  airflowM3h:121,fixedAirflow:false,
  sourceTimestamps:{salon:t-1000,probes:t-2000,state:t-3000},
  quality:{roomFresh:true,probesFresh:true,stateFresh:true,interiorValid:true,inletValid:true,resistanceProbeValid:true}
});

test('createBackupSnapshotV3 ajoute les captures Bluetooth sans altérer v1/v2', async()=>{
  const sample=liveSample(MIN_VALID,'capture-1');
  const v3=await createBackupSnapshotV3({hist:[],live:[],meta:{},liveSamples:[sample]});
  assert.equal(v3.version,3);
  assert.deepEqual(v3.liveSamples,[sample]);
  assert.equal(Object.hasOwn(createBackupSnapshot({hist:[],live:[],meta:{}}),'liveSamples'),false);
  assert.equal((await createBackupSnapshotV2({hist:[],live:[],meta:{},sourceArchives:[]})).version,2);
});

test('createBackupSnapshotV3 peut inclure les archives originales en plus des captures', async()=>{
  const values=new Map();
  const store={async get(key){return values.get(key)},async setMany(entries){for(const [key,value] of entries)values.set(key,value)}};
  const file=new Blob(['original csv'],{type:'text/csv'});
  Object.defineProperties(file,{name:{value:'vmi.csv'},lastModified:{value:1}});
  const saved=await saveSourceArchive(file,store);
  const archive=await getSourceArchive(store,saved.id);
  const snapshot=await createBackupSnapshotV3({hist:[],live:[],meta:{},liveSamples:[liveSample(MIN_VALID)],sourceArchives:[archive]});
  assert.equal(snapshot.version,3);
  assert.equal(snapshot.sourceArchives[0].sha256,saved.id);
  assert.equal(snapshot.liveSamples.length,1);
});

test('mergeBackupData restaure les captures v3, dédoublonne et conserve les captures locales',()=>{
  const local=liveSample(MIN_VALID,'local');
  const imported=liveSample(MIN_VALID+300000,'imported');
  const duplicate={...local,st:21};
  const result=mergeBackupData({
    backup:{app:'vmi-purevent',version:3,hist:[],liveSamples:[duplicate,imported]},
    currentLiveSamples:[local],minValid:MIN_VALID,maxTimestamp:MIN_VALID+300000
  });
  assert.equal(result.liveSamples.length,2);
  assert.equal(result.liveSamples[0].st,21);
  assert.equal(result.liveSamples[1].sessionId,'imported');
});

test('les restaurations v1/v2 préservent les captures locales sans les remplacer',()=>{
  const local=liveSample(MIN_VALID,'local');
  for(const version of [1,2]){
    const backup={app:'vmi-purevent',version,hist:[]};
    if(version===2)backup.sourceArchives=[];
    const result=mergeBackupData({backup,currentLiveSamples:[local],minValid:MIN_VALID});
    assert.deepEqual(result.liveSamples,[local]);
  }
});

test('la restauration v3 refuse une liste de captures absente',()=>{
  assert.throws(()=>mergeBackupData({backup:{app:'vmi-purevent',version:3,hist:[]},minValid:MIN_VALID}),/captures Bluetooth/);
});


test('la restauration v1 conserve les champs historiques connus et leur provenance', () => {
  const record = {
    t: MIN_VALID,
    rk: '10/11/2026 16:45:35',
    st: 19.7,
    sh: 62,
    fixed: true,
    factoryTest: false,
    sourceArchiveId: 'a'.repeat(64),
    sourceFileName: 'export-vmi.csv',
    sourceRow: 5
  };
  const result = mergeBackupData({
    backup: { app: 'vmi-purevent', hist: [record] },
    minValid: MIN_VALID
  });
  assert.deepEqual(result.hist, [record]);
});

test('la restauration refuse un champ inconnu dans un relevé au lieu de le perdre', () => {
  assert.throws(
    () => mergeBackupData({
      backup: {
        app: 'vmi-purevent',
        hist: [{ t: MIN_VALID, sh: 50, unexpectedPayload: 'must-not-be-ignored' }]
      },
      minValid: MIN_VALID
    }),
    /hist\\[0\\].*champ non reconnu/
  );
});

test('la restauration refuse les types incohérents dans les relevés et la télémétrie', () => {
  assert.throws(
    () => mergeBackupData({
      backup: { app: 'vmi-purevent', hist: [{ t: MIN_VALID, sh: '50' }] },
      minValid: MIN_VALID
    }),
    /hist\\[0\\]\\.sh/
  );
  assert.throws(
    () => mergeBackupData({
      backup: {
        app: 'vmi-purevent',
        hist: [],
        stateTelemetry: [{
          t: MIN_VALID, volumeM3: 337, rawSpeed: 2, renewalRaw: 360,
          airChangesPerHour: 0.36, airflowM3h: 121, fixedAirflow: false, extra: true
        }]
      },
      minValid: MIN_VALID
    }),
    /stateTelemetry\\[0\\].*champ non reconnu/
  );
});

test('la restauration applique explicitement le contrat des versions v2 et v3', () => {
  assert.throws(
    () => mergeBackupData({
      backup: { app: 'vmi-purevent', version: 2, hist: [] },
      minValid: MIN_VALID
    }),
    /v2/
  );
  assert.throws(
    () => mergeBackupData({
      backup: { app: 'vmi-purevent', version: 3, hist: [], liveSamples: [{ t: MIN_VALID }] },
      minValid: MIN_VALID
    }),
    /liveSamples|sourceTimestamps|quality/
  );
});
