export interface Env {
  DB?: D1Database;
  IP_HASH_SALT?: string;
}

export type ConnectionType = 'wired' | 'wireless';
export type RunMode = 'manual' | 'scheduled';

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
  storageMode: 'd1' | 'unconfigured';
}

export interface IncomingProbeResult {
  targetId: string;
  targetName: string;
  provider: string;
  countryCode: string;
  regionLabel: string;
  category: string;
  minMs: number | null;
  medianMs: number | null;
  avgMs: number | null;
  p95Ms: number | null;
  maxMs: number | null;
  jitterMs: number | null;
  lossPct: number;
  samples: number;
  status: 'ok' | 'degraded' | 'failed';
}

export interface IncomingTestRun {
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
  rpm?: number | null;
  rpmRating?: 'High' | 'Medium' | 'Low' | null;
  loadedRttMedianMs?: number | null;
  loadedRttP95Ms?: number | null;
  appleRttMs?: number | null;
  runMode: RunMode;
  locationLabel?: string | null;
  probes: IncomingProbeResult[];
}
