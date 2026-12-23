export type ConnectionType = 'wired' | 'wireless';
export type RunMode = 'manual' | 'scheduled';
export type TargetCategory = 'baseline' | 'europe' | 'cdn' | 'americas' | 'apac';

export interface PeeringTarget {
  id: string;
  name: string;
  provider: string;
  countryCode: string;
  countryName: string;
  regionLabel: string;
  category: TargetCategory;
  url: string;
  cors: boolean;
  cacheBustParam?: string;
  capacityNote: string;
  /** Expected optimal RTT (ms) when testing from each continent */
  expectedMs: {
    EU: number;
    NA: number;
    AP: number;
    OTHER: number;
  };
}

export interface ProbeResult {
  targetId: string;
  targetName: string;
  provider: string;
  countryCode: string;
  regionLabel: string;
  category: TargetCategory;
  minMs: number | null;
  medianMs: number | null;
  avgMs: number | null;
  p95Ms: number | null;
  maxMs: number | null;
  jitterMs: number | null;
  lossPct: number;
  samples: number;
  rawSamples: number[];
  status: 'ok' | 'degraded' | 'failed';
}

export interface ClientNetworkContext {
  ipHash: string;
  ipMasked: string;
  asn: number | null;
  ispName: string;
  city: string;
  region: string;
  country: string;
  countryCode: string;
  cfColo: string;
  timezone: string;
  isLocalDev: boolean;
  locationLabel: string | null;
  runsLast24h: number;
  dailyLimit: number;
  cooldownSecondsRemaining: number;
  storageMode: 'd1' | 'unconfigured' | 'local-fallback';
}

export interface TestRunSummary {
  id: string;
  createdAt: string;
  hourUtc: number;
  ipHash: string;
  ipMasked: string;
  locationLabel: string | null;
  asn: number | null;
  ispName: string;
  city: string;
  region: string;
  country: string;
  countryCode: string;
  cfColo: string;
  connectionType: ConnectionType;
  localBaselineMs: number;
  ping1111Ms: number | null;
  ping8888Ms: number | null;
  avgPeeringMs: number | null;
  medianPeeringMs: number | null;
  avgJitterMs: number | null;
  packetLossPct: number;
  peeringScore: number;
  peeringGrade: string;
  downloadMbps: number | null;
  uploadMbps: number | null;
  speedProvider: string | null;
  runMode: RunMode;
  probeCount: number;
  probes: ProbeResult[];
}

export interface SourceComparisonRow {
  ipHash: string;
  ipMasked: string;
  locationLabel: string | null;
  asn: number | null;
  ispName: string;
  city: string;
  region: string;
  country: string;
  countryCode: string;
  cfColo: string;
  runCount: number;
  avgLocalBaselineMs: number | null;
  avgPeeringMs: number | null;
  avgJitterMs: number | null;
  avgPeeringScore: number | null;
  avgDownloadMbps: number | null;
  avgUploadMbps: number | null;
  avgLossPct: number | null;
  lastRunAt: string;
}

export interface IspComparisonRow {
  ispName: string;
  asn: number | null;
  sourceCount: number;
  runCount: number;
  avgLocalBaselineMs: number | null;
  avgPeeringMs: number | null;
  avgJitterMs: number | null;
  avgPeeringScore: number | null;
  avgDownloadMbps: number | null;
  avgUploadMbps: number | null;
  avgLossPct: number | null;
}

export interface HourlyTrendRow {
  hourUtc: number;
  runCount: number;
  avgLocalBaselineMs: number | null;
  avgPeeringMs: number | null;
  avgJitterMs: number | null;
  avgPeeringScore: number | null;
  avgDownloadMbps: number | null;
}

export interface PeeringMatrixCell {
  ipHash: string;
  ispName: string;
  city: string;
  sourceCountryCode: string;
  locationLabel: string | null;
  targetId: string;
  targetName: string;
  provider: string;
  targetCountryCode: string;
  regionLabel: string;
  samplesCount: number;
  avgMedianMs: number | null;
  avgMinMs: number | null;
  avgJitterMs: number | null;
  avgLossPct: number | null;
}

export interface ComparePayload {
  storageMode: 'd1' | 'unconfigured' | 'local-fallback';
  connectionType: ConnectionType;
  days: number;
  splitCounts: {
    wired: number;
    wireless: number;
  };
  bySource: SourceComparisonRow[];
  byIsp: IspComparisonRow[];
  byHour: HourlyTrendRow[];
  peeringMatrix: PeeringMatrixCell[];
}

export interface LiveRunProgress {
  phase: 'idle' | 'baseline' | 'peering' | 'speed-down' | 'speed-up' | 'saving' | 'complete' | 'error';
  currentLabel: string;
  completedSteps: number;
  totalSteps: number;
  localBaselineMs: number | null;
  connectionType: ConnectionType | null;
  probes: ProbeResult[];
  downloadMbps: number | null;
  uploadMbps: number | null;
  speedProvider: string | null;
  errorMessage?: string;
}

export interface SchedulerConfig {
  enabled: boolean;
  intervalHours: 2 | 3 | 4 | 6;
  includeSpeedTest: boolean;
  keepAwake: boolean;
}
