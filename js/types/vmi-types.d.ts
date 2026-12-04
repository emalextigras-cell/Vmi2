/**
 * Types partagés de l'application VMI.
 * Fichier de déclaration uniquement : aucun JavaScript généré ni effet à l'exécution.
 */

/** Relevé normalisé issu de l'historique VMI/VMI+. Les champs bruts non confirmés restent distincts. */
export interface VmiRecord {
  t?: number;
  st?: number;
  sh?: number;
  te?: number;
  he?: number;
  tExt?: number;
  t1?: number;
  h1?: number;
  rpm?: number;
  debit?: number;
  vmiModeRaw?: number;
  vmiSpeedRaw?: number;
  vmiPwmRaw?: number;
  motorPressureRaw?: number;
  offsetPressureRaw?: number;
  consDpRaw?: number;
  consResRaw?: number;
  consHydroRRaw?: number;
  consTmaxRaw?: number;
  kmoteurRaw?: number;
  jmoteurRaw?: number;
  kreseauRaw?: number;
  jreseauRaw?: number;
  operatingPctRaw?: number;
  operatingPct2Raw?: number;
  dcintRaw?: number;
  volumeRaw?: number;
  filterIndexPct?: number;
  fil?: number;
  d?: number;
  vmiAbsP0?: number;
  vmiAbsP1?: number;
  systemStateRaw?: number;
  failureRaw?: number;
  vit?: number | null;
  boost?: number | null;
  hol?: number | null;
  [key: string]: unknown;
  seasonRaw?: number;
  rk?: string;
  fixed?: boolean;
  /** Relevé antérieur à la date d'installation : conservé mais exclu des analyses opérationnelles. */
  factoryTest?: boolean;
  syncPartial?: boolean;
  id?: string | number;
  /** Provenance d'un import source VMI+ (archive SHA-256, nom et ligne physique). */
  sourceArchiveId?: string;
  sourceFileName?: string;
  sourceRow?: number;
}

/** Relevé prêt pour l'affichage : horodatage numérique valide obligatoire à l'exécution. */
export interface DisplayVmiRecord extends VmiRecord {
  t: number;
}

/** Snapshot des conteneurs persistés. Les éléments restent bruts à cette frontière ; leur validation appartient aux modules dédiés. */
export interface StoreSnapshot {
  history: unknown[];
  live: unknown[];
  meta: UnknownRecord;
}

/** Entrée validée du moteur graphique ; les relevés restent inchangés et chronologiques. */
export interface ChartViewModel {
  records: DisplayVmiRecord[];
  selectedDate: string | null;
}

export type NullableNumber = number | null;
export type UnknownRecord = Record<string, unknown>;

export interface OperatingPeriodsResult {
  status: string;
  periodDays: number;
  minSamples: number;
  minDays: number;
  periods: Array<{ id: string; start: string; end: string; startMs: number; endMs: number }>;
  comparisons: Array<{
    mode: number;
    bucket: number;
    label: string;
    previous: { id: string; sampleCount: number; dayCount: number; ready: boolean; values: Record<string, { median: number | null; count: number }> };
    current: { id: string; sampleCount: number; dayCount: number; ready: boolean; values: Record<string, { median: number | null; count: number }> };
    comparable: boolean;
    deltas: Record<string, { previous: number; current: number; absolute: number | null; relativePercent: number | null; unit: string } | null>;
  }>;
  comparableCount?: number;
  limits?: string[];
}

export interface AnalysisOptions {
  minSamples?: number;
  minDays?: number;
  maxGapMinutes?: number;
  maxGapHours?: number;
  periodDays?: number;
  targetRH?: number;
  temperatureMargin?: number;
  minSamplesPerDay?: number;
  minDaysPerWindow?: number;
  minEnergyDays?: number;
  changeThreshold?: number;
  dryDelta?: number;
  trendDelta?: number;
  threshold?: number;
}

export interface PsychrometricResult {
  haIn: NullableNumber;
  haOut: NullableNumber;
  dewIn: NullableNumber;
  dewOut: NullableNumber;
}

export interface SeasonalVentilationSummary {
  status: 'available' | 'insufficient-data';
  currentSeason: 'hiver' | 'été' | 'intersaison' | null;
  latestAt: number | null;
  seasons: Array<{
    season: 'été' | 'hiver' | 'intersaison';
    sampleCount: number;
    dayCount: number;
    thermalSampleCount: number;
    medianOutdoorMinusIndoor: NullableNumber;
    medianHumidityDelta: NullableNumber;
    opportunityDayCount: number;
    opportunityDays: string[];
    enough: boolean;
    codeCounts: Record<string, number>;
  }>;
  advice: string;
  minSamples: number;
  minDays: number;
  temperatureMargin: number;
  limits: string[];
}

export interface TransientSpikeSummary {
  count: number;
  /** Nombre d'horodatages distincts concernés, inférieur ou égal au nombre de mesures candidates. */
  recordCount: number;
  candidates: Array<{
    key: string; label: string; timestamp: number; value: number;
    previousValue: number; nextValue: number; unit: '%' | '°C';
    deviation: number; gapBeforeMinutes: number; gapAfterMinutes: number;
  }>;
  maxGapMinutes: number;
  thresholds: {
    temperatureSpike: number; temperatureNeighborDifference: number;
    humiditySpike: number; humidityNeighborDifference: number;
  };
}
export interface DataQualityFieldCoverage {
  key: string;
  label: string;
  type: 'humidity' | 'temperature';
  presentCount: number;
  missingCount: number;
  invalidCount: number;
  validCount: number;
  /** Valeurs numériques plausibles, placeholders inclus. */
  placeholderCount: number;
  /** Valeurs plausibles hors trames de remplacement. */
  usableValidCount: number;
  coveragePercent: number;
  usableCoveragePercent: number;
}

export interface DataQualitySummary {
  total: number;
  affectedRecords: number;
  /** Relevés avec placeholder ou valeur physiquement hors plage (compatibilité historique). */
  invalidRecords: number;
  /** Relevés avec au moins une valeur numérique physiquement hors plage, hors placeholders seuls. */
  invalidValueRecords: number;
  placeholderRecords: number;
  fixedRecords: number;
  fields: Array<DataQualityFieldCoverage & { count: number }>;
  fieldCoverage: DataQualityFieldCoverage[];
  coreSensorKeys: string[];
  /** Relevés où les quatre mesures cœur sont numériquement présentes, placeholders inclus. */
  presentHygrometricRecords: number;
  /** Paires réellement exploitables : mesures cœur présentes, placeholders exclus. */
  completeHygrometricRecords: number;
  /** Relevés avec au moins une mesure cœur absente, sans compter les placeholders complets. */
  incompleteHygrometricRecords: number;
  hygrometricCoveragePercent: number;
  hasAnomalies: boolean;
  transientSpikes: TransientSpikeSummary;
}
/** Transition d'état reçue sur une trame Bluetooth 0x01. Le mode manuel n'est pas fourni par cette trame. */
export interface VmiStateTelemetryRecord {
  t: number;
  volumeM3: number;
  rawSpeed: number;
  renewalRaw: number;
  airChangesPerHour: number;
  airflowM3h: number;
  fixedAirflow: boolean;
}

export interface VmiBluetoothDevice {
  id: string;
  name?: string | null;
  gatt?: { connected?: boolean } | null;
}

export interface HygrometricPeriodsResult {
  sampleCount:number; intervalCount:number; gapCount:number; medianDelta:number|null;
  threshold:number; maxGapHours:number; observedDurationMs:number;
  dryDurationMs:number; humidDurationMs:number; neutralDurationMs:number;
  longestDryMs:number; longestHumidMs:number;
}
export interface DailyTrendDay {
  date:string; sampleCount:number; medianRH:number|null;
  medianTemperature:number|null; medianAbsoluteHumidity:number|null;
}
export interface PairedHygrometrySummary {
  sampleCount:number; enough:boolean;
  medianIndoorTemperature:number|null; medianIncomingTemperature:number|null;
  medianIndoorRH:number|null; medianIncomingRH:number|null;
  medianIndoorHA:number|null; medianIncomingHA:number|null; medianDeltaHA:number|null;
}
export interface HourlyProfile24hBucket extends PairedHygrometrySummary {
  hour:number; label:string;
}
export interface HygrometricTemporalCoverage {
  sampleCount:number; firstAt:number|null; lastAt:number|null;
  dayCount:number; daysWithAtLeastThreeSamples:number;
  observedHours:number; spanHours:number; coveragePercent:number|null;
  excludedGapCount:number; maxGapHours:number;
}
export interface HourlyProfile24hResult {
  buckets:HourlyProfile24hBucket[]; minSamples:number;
  coverage:HygrometricTemporalCoverage;
}
export interface DailyPairedHygrometryDay extends PairedHygrometrySummary { date:string; }
export interface DailyPairedHygrometryResult { days:DailyPairedHygrometryDay[]; minSamples:number; }
export interface SeasonalPairedHygrometrySeason {
  season:'hiver'|'printemps'|'été'|'automne';
  sampleCount:number; dayCount:number; representativeDayCount:number; sufficient:boolean;
  medianIndoorTemperature:number|null; medianIncomingTemperature:number|null;
  medianIndoorRH:number|null; medianIncomingRH:number|null;
  medianIndoorHA:number|null; medianIncomingHA:number|null; medianDeltaHA:number|null;
}
export interface SeasonalPairedHygrometryResult {
  minSamplesPerDay:number; minDays:number; seasons:SeasonalPairedHygrometrySeason[];
}

export interface DailyTrendsResult {
  days:DailyTrendDay[]; sampledDays:number; latest:DailyTrendDay|null;
  previous:DailyTrendDay|null; changeRH:number|null; changeAbsoluteHumidity:number|null;
}
export interface HourlyPatternBucket {
  label:string; startHour:number; sampleCount:number;
  medianRH:number|null; medianDelta:number|null;
}
export interface HourlyPatternsResult { buckets:HourlyPatternBucket[]; minSamples:number; }
export interface RapidChangeEvent {
  start:number; end:number; gapMs:number; deltaRH:number;
  deltaAbsoluteHumidity:number; reasons:string[];
}
export interface HygrometricDiagnosisResult {
  [key:string]: unknown;
  status:string; sampleCount:number; dayCount:number; observedHours:number;
  coverageLevel:string; excludedGapCount:number; largestExcludedGapHours:number;
  maxGapHours:number;
  observations:Array<{code:string;level:string;basis:Record<string,unknown>;title:string;detail:string;recommendation:string}>;
  confidenceBasis:{observedCoveragePercent:number|null;acceptedSampleShare:number;daysWithAtLeastThreeSamples:number;minimumDailySamples:number};
}

export interface SpeedLevelGroup {
  v:number;n:number;daysCovered:number;rh:number|null;ha:number|null;delta:number|null;
  dryingShare:number|null;rpm:number|null;rpmSamples:number;deltaSamples:number;
  firstAt:number|null;lastAt:number|null;spanHours:number;sharedDays:number;
}
export interface SpeedLevelResult {
  groups:SpeedLevelGroup[];status:string;bestSpeed:null;minSamples:number;targetRH:number;
  sampleCount:number;comparableGroups:number;
}
export interface DailySpeedStats {
  medianRH:number|null;medianIndoorHA:number|null;medianIncomingHA:number|null;
  medianDeltaHA:number|null;deltaSamples:number;medianRPM:number|null;rpmSamples:number;
  dayCount:number;daily:Array<{sampleCount:number;medianRH:number|null;medianIndoorHA:number|null;medianIncomingHA:number|null;medianDeltaHA:number|null;deltaSamples:number;medianRPM:number|null;rpmSamples:number}>;
}
export interface SpeedTimeComparison {
  bucket:number;label:string;speeds:[number,number];sharedDayCount:number;qualifiedDayCount:number;
  sampleCountFirst:number;sampleCountSecond:number;ready:boolean;reason:string|null;
  first:DailySpeedStats|null;second:DailySpeedStats|null;
  medianIncomingHADifference:number|null;medianDeltaHADifference:number|null;sharedDayKeys:string[];qualifiedDayKeys:string[];
}
export interface SpeedTimeContextResult {
  groups:Array<Record<string,unknown>>;comparisons:SpeedTimeComparison[];
  minSamples:number;minDays:number;minSamplesPerDay:number;comparableBuckets:number[];
}
export interface EnergyReadinessField {
  key:string;label:string;unit:string;verified:boolean;count:number;zeroCount:number;
  nonZeroCount:number;missingCount:number;min:number|null;max:number;distinct:number[];
}
export interface EnergyReadinessResult {
  total:number;fields:EnergyReadinessField[];hasVerifiedElectricalEnergy:false;message:string;
}
export interface OperatingReferenceResult {
  status:string;minSamples:number;
  groups:Array<{mode:number;sampleCount:number;dayCount:number;firstAt:number|null;lastAt:number|null;ready:boolean;
    fields:Array<{key:string;label:string;unit:string;verified:boolean;count:number;median:number|null;min:number|null;max:number|null;medianAbsoluteDeviation:number|null}>}>;
  limits:string[];
}
export interface TemperatureLimitResult {
  status:string;minimumGroupSamples:number;minimumGroupDays:number;inputSampleCount:number;
  eligibleSampleCount:number;missingOutdoorTemperatureCount:number;
  thresholds:Array<{threshold:number;sampleCount:number;aboveThresholdCount:number;atOrBelowThresholdCount:number;
    modes:Array<{mode:number;above:{sampleCount:number;dayCount:number;medianOutdoorTemp:number|null};
      atOrBelow:{sampleCount:number;dayCount:number;medianOutdoorTemp:number|null};sharedDayCount:number;
      pairedAbove:{sampleCount:number;dayCount:number;medianDebit:number|null;medianRPM:number|null};
      pairedAtOrBelow:{sampleCount:number;dayCount:number;medianDebit:number|null;medianRPM:number|null};comparable:boolean}>}>;
  limits:string[];
}
/** Modèle stable présenté par l'assistant VMI ; aucune commande matérielle n'en découle. */
export interface AssistantViewModel {
  status:'no-data'|'available'|'limited';title:string;overview:string;confidence:string;
  sampleCount?:number;acceptedSampleCount?:number;period?:string;targetRH?:number;minSamples?:number;
  sections:Array<{id:string;title:string;status:string;summary:string;details:string[]}>;
  recommendations:Array<{priority:string;title:string;text:string;reason:string}>;
  limits:string[];
}

/** Alias conservé pour compatibilité avec les appels existants. */
export type AssistantSummary = AssistantViewModel;

/** Contrat de synthèse décisionnelle de l'accueil ; les statuts sont dérivés des règles existantes. */
export interface DashboardDecisionSummary {
  status:'insufficient-data'|'to-monitor'|'normal';
  statusLabel:string;
  statusExplanation:string;
  probableAnomalySupported:false;
  history:{recordCount:number;firstAt:number|null;latestAt:number|null;ageMs:number|null;lastSyncAt:number|null;source:string};
  latestMeasurement:{timestamp:number|null;sourceLabel:string;indoorTemperature:number|null;
    indoorRelativeHumidity:number|null;incomingTemperature:number|null;incomingRelativeHumidity:number|null;
    indoorAbsoluteHumidity:number|null;incomingAbsoluteHumidity:number|null;deltaAbsoluteHumidity:number|null};
  analysisPeriod:{firstAt:number|null;latestAt:number|null;recordCount:number};
  coverage:{level:string;acceptedSampleCount:number;inputSampleCount:number;acceptedSampleShare:number|null;
    observedCoveragePercent:number|null;hygrometricRecordCoveragePercent:number|null};
  confidence:string;
  indicators:{
    indoorHumidity:{relativeHumidity:number|null;absoluteHumidity:number|null;unitRelative:'%';unitAbsolute:'g/m³';
      period:string|null;sampleCount:number;method:string};
    indoorEvolution:{relativeHumidityChange:number|null;absoluteHumidityChange:number|null;
      unitRelative:string;unitAbsolute:'g/m³';from:string|null;to:string|null;method:string};
    incomingAirEffect:{deltaAbsoluteHumidity:number|null;unit:'g/m³';convention:'intérieur - air entrant';
      interpretation:'unavailable'|'incoming-drier'|'incoming-more-humid'|'similar';
      sampleCount:number;observedDurationMs:number};
  };
  observedVmi:{connection:'connected'|'disconnected'|'unknown';source:'bluetooth-live';lastStateAt:number|null;
    lastSeen:{salon:number|null;probes:number|null;state:number|null};
    agesMs:{salon:number|null;probes:number|null;state:number|null};
    displayedSpeed:number|null;boostValue:number|boolean|null;vacationValue:number|boolean|null};
  findings:Array<{code:string;level:string;title:string;detail:string;basis:Record<string,unknown>;recommendation:string}>;
  recommendations:Array<{priority:string;title:string;text:string;reason:string}>;
  limits:string[];
  automaticCommandsEnabled:false;
}

export interface FanEnergyEstimateResult {
  status:string;sampleCount:number;firstAt:number|null;lastAt:number|null;observedHours:number;
  coveredHours:number;coveragePercent:number;acceptedIntervalCount:number;longGapCount:number;
  invalidFlowIntervalCount:number;duplicateTimestampCount:number;conflictingTimestampCount:number;
  estimatedWh:number|null;estimatedKwh:number|null;averagePowerW:number|null;maxGapHours:number;limits:string[];
}
export interface FanEnergyByModeResult {
  groups:Array<{mode:number;status:string;estimatedKwh:number|null;coveredHours:number;candidateHours:number;
    coveragePercent:number;weightedAveragePowerW:number|null;medianDailyAveragePowerW:number|null;
    climate:Record<string,number|null>;climateCoverageHours:Record<string,number>;
    dayCount:number;intervalCount:number;longGapCount:number;invalidFlowIntervalCount:number}>;
  hasManualModeData:boolean;transitionIntervalCount:number;duplicateTimestampCount:number;
  conflictingTimestampCount:number;maxGapHours:number;minDays:number;limits:string[];
}
export interface WeeklyDiagnosticResult {
  status:string;periods:Array<{id:string;start:string;end:string;dayCount:number;sampleCount:number;
    medianIndoorHA:number|null;medianIncomingHA:number|null;medianDeltaHA:number|null;
    medianRH:number|null;medianTemperature:number|null;energyCoveredDays:number;
    estimatedFanKwh:number|null;fanHours:number|null}>;
  comparison:{indoorHA:number|null;incomingHA:number|null;deltaHA:number|null;relativeHumidity:number|null;temperature:number|null}|null;
  findings?:Array<{type:string;title:string;text:string}>;
  windowDays:number;minSamplesPerDay:number;minDaysPerWindow:number;minEnergyDays?:number;
  maxGapHours?:number;changeThreshold?:number;duplicateTimestampCount:number;conflictingTimestampCount:number;limits?:string[];
}
