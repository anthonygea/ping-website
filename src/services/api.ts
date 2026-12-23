import type {
  ClientNetworkContext,
  ComparePayload,
  ConnectionType,
  RunMode,
  TestRunSummary,
} from '../types/telemetry';
import type { CompletedMeasurement } from '../engine/probeEngine';

const LOCAL_RUNS_KEY = 'peerscope_local_runs_v1';
const LOCAL_LABEL_KEY = 'peerscope_local_label_v1';

function getLocalFallbackRuns(): TestRunSummary[] {
  try {
    const raw = localStorage.getItem(LOCAL_RUNS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as TestRunSummary[]) : [];
  } catch {
    return [];
  }
}

function saveLocalFallbackRun(run: TestRunSummary): void {
  try {
    const existing = getLocalFallbackRuns();
    const updated = [run, ...existing].slice(0, 150);
    localStorage.setItem(LOCAL_RUNS_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage error
  }
}

function buildLocalCompare(connectionType: ConnectionType, days: number): ComparePayload {
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const all = getLocalFallbackRuns().filter((r) => Date.parse(r.createdAt) >= cutoff);

  const splitCounts = {
    wired: all.filter((r) => r.connectionType === 'wired').length,
    wireless: all.filter((r) => r.connectionType === 'wireless').length,
  };

  const runs = all.filter((r) => r.connectionType === connectionType);
  const avg = (nums: (number | null | undefined)[]) => {
    const valid = nums.filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
    if (valid.length === 0) return null;
    return Math.round((valid.reduce((a, b) => a + b, 0) / valid.length) * 100) / 100;
  };

  const bySourceMap = new Map<string, TestRunSummary[]>();
  const byIspMap = new Map<string, TestRunSummary[]>();
  const byHourMap = new Map<number, TestRunSummary[]>();

  for (const r of runs) {
    bySourceMap.set(r.ipHash, [...(bySourceMap.get(r.ipHash) ?? []), r]);
    byIspMap.set(r.ispName, [...(byIspMap.get(r.ispName) ?? []), r]);
    byHourMap.set(r.hourUtc, [...(byHourMap.get(r.hourUtc) ?? []), r]);
  }

  const bySource = Array.from(bySourceMap.entries()).map(([ipHash, list]) => {
    const latest = list[0];
    return {
      ipHash,
      ipMasked: latest.ipMasked,
      locationLabel: latest.locationLabel,
      asn: latest.asn,
      ispName: latest.ispName,
      city: latest.city,
      region: latest.region,
      country: latest.country,
      countryCode: latest.countryCode,
      cfColo: latest.cfColo,
      runCount: list.length,
      avgLocalBaselineMs: avg(list.map((x) => x.localBaselineMs)),
      avgPeeringMs: avg(list.map((x) => x.avgPeeringMs)),
      avgJitterMs: avg(list.map((x) => x.avgJitterMs)),
      avgPeeringScore: avg(list.map((x) => x.peeringScore)),
      avgDownloadMbps: avg(list.map((x) => x.downloadMbps)),
      avgUploadMbps: avg(list.map((x) => x.uploadMbps)),
      avgRpm: avg(list.map((x) => x.rpm)),
      avgLoadedRttMs: avg(list.map((x) => x.loadedRttMedianMs)),
      avgLoadedRttP95Ms: avg(list.map((x) => x.loadedRttP95Ms)),
      avgAppleRttMs: avg(list.map((x) => x.appleRttMs)),
      avgLossPct: avg(list.map((x) => x.packetLossPct)),
      lastRunAt: latest.createdAt,
    };
  });

  const byIsp = Array.from(byIspMap.entries()).map(([ispName, list]) => ({
    ispName,
    asn: list[0].asn,
    sourceCount: new Set(list.map((x) => x.ipHash)).size,
    runCount: list.length,
    avgLocalBaselineMs: avg(list.map((x) => x.localBaselineMs)),
    avgPeeringMs: avg(list.map((x) => x.avgPeeringMs)),
    avgJitterMs: avg(list.map((x) => x.avgJitterMs)),
    avgPeeringScore: avg(list.map((x) => x.peeringScore)),
    avgDownloadMbps: avg(list.map((x) => x.downloadMbps)),
    avgUploadMbps: avg(list.map((x) => x.uploadMbps)),
    avgRpm: avg(list.map((x) => x.rpm)),
    avgLoadedRttMs: avg(list.map((x) => x.loadedRttMedianMs)),
    avgLossPct: avg(list.map((x) => x.packetLossPct)),
  }));

  const byHour = Array.from(byHourMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([hourUtc, list]) => ({
      hourUtc,
      runCount: list.length,
      avgLocalBaselineMs: avg(list.map((x) => x.localBaselineMs)),
      avgPeeringMs: avg(list.map((x) => x.avgPeeringMs)),
      avgJitterMs: avg(list.map((x) => x.avgJitterMs)),
      avgPeeringScore: avg(list.map((x) => x.peeringScore)),
      avgDownloadMbps: avg(list.map((x) => x.downloadMbps)),
      avgUploadMbps: avg(list.map((x) => x.uploadMbps)),
      avgRpm: avg(list.map((x) => x.rpm)),
      avgLoadedRttMs: avg(list.map((x) => x.loadedRttMedianMs)),
    }));

  const timeOfDayRuns = runs.map((r) => ({
    id: r.id,
    createdAt: r.createdAt,
    hourUtc: r.hourUtc,
    ipHash: r.ipHash,
    locationLabel: r.locationLabel,
    ispName: r.ispName,
    city: r.city,
    countryCode: r.countryCode,
    localBaselineMs: r.localBaselineMs,
    ping1111Ms: r.ping1111Ms,
    ping8888Ms: r.ping8888Ms,
    avgPeeringMs: r.avgPeeringMs,
    avgJitterMs: r.avgJitterMs,
    packetLossPct: r.packetLossPct,
    downloadMbps: r.downloadMbps,
    uploadMbps: r.uploadMbps,
    rpm: r.rpm ?? null,
    loadedRttMedianMs: r.loadedRttMedianMs ?? null,
    loadedRttP95Ms: r.loadedRttP95Ms ?? null,
    appleRttMs: r.appleRttMs ?? null,
  }));

  const cellBuckets = new Map<
    string,
    {
      run: TestRunSummary;
      medians: number[];
      eveningMedians: number[];
      mins: number[];
      p95s: number[];
      jitters: number[];
      losses: number[];
      targetName: string;
      provider: string;
      targetCountryCode: string;
      regionLabel: string;
      targetId: string;
    }
  >();

  for (const r of runs) {
    const isEvening = r.hourUtc >= 18 && r.hourUtc <= 22;
    for (const p of r.probes) {
      if (p.status === 'failed' || p.medianMs === null) continue;
      const key = `${r.ipHash}::${p.targetId}`;
      const existing = cellBuckets.get(key) ?? {
        run: r,
        medians: [],
        eveningMedians: [],
        mins: [],
        p95s: [],
        jitters: [],
        losses: [],
        targetId: p.targetId,
        targetName: p.targetName,
        provider: p.provider,
        targetCountryCode: p.countryCode,
        regionLabel: p.regionLabel,
      };
      existing.medians.push(p.medianMs);
      if (isEvening) existing.eveningMedians.push(p.medianMs);
      if (p.minMs !== null) existing.mins.push(p.minMs);
      if (p.p95Ms !== null) existing.p95s.push(p.p95Ms);
      if (p.jitterMs !== null) existing.jitters.push(p.jitterMs);
      existing.losses.push(p.lossPct);
      cellBuckets.set(key, existing);
    }
  }

  const peeringMatrix = Array.from(cellBuckets.values()).map((c) => ({
    ipHash: c.run.ipHash,
    ispName: c.run.ispName,
    city: c.run.city,
    sourceCountryCode: c.run.countryCode,
    locationLabel: c.run.locationLabel,
    targetId: c.targetId,
    targetName: c.targetName,
    provider: c.provider,
    targetCountryCode: c.targetCountryCode,
    regionLabel: c.regionLabel,
    samplesCount: c.medians.length,
    avgMedianMs: avg(c.medians),
    avgMinMs: avg(c.mins),
    avgP95Ms: avg(c.p95s),
    avgJitterMs: avg(c.jitters),
    avgLossPct: avg(c.losses),
    eveningMedianMs: avg(c.eveningMedians),
  }));

  return {
    storageMode: 'local-fallback',
    connectionType,
    days,
    splitCounts,
    bySource,
    byIsp,
    byHour,
    timeOfDayRuns,
    peeringMatrix,
  };
}

export async function fetchNetworkContext(): Promise<ClientNetworkContext> {
  try {
    const res = await fetch('/api/context', { cache: 'no-store' });
    if (res.ok) {
      return (await res.json()) as ClientNetworkContext;
    }
  } catch {
    // Fallback
  }

  const savedLabel = localStorage.getItem(LOCAL_LABEL_KEY);
  const runs = getLocalFallbackRuns();
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  return {
    ipHash: 'src_local_browser',
    ipMasked: 'Local Browser',
    asn: null,
    ispName: 'Local Dev (Deploy to Cloudflare for ISP/ASN)',
    city: 'Localhost',
    region: 'Local Mode',
    country: 'Local',
    countryCode: 'FR',
    cfColo: 'LOCAL',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    isLocalDev: true,
    locationLabel: savedLabel,
    runsLast24h: runs.filter((r) => Date.parse(r.createdAt) >= cutoff).length,
    dailyLimit: 24,
    cooldownSecondsRemaining: 0,
    storageMode: 'local-fallback',
  };
}

export async function updateLocationLabel(label: string): Promise<{ label: string | null }> {
  const clean = label.trim().slice(0, 48);
  try {
    const res = await fetch('/api/label', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: clean }),
    });
    if (res.ok) {
      return (await res.json()) as { label: string | null };
    }
  } catch {
    // Fallback
  }

  if (clean) {
    localStorage.setItem(LOCAL_LABEL_KEY, clean);
  } else {
    localStorage.removeItem(LOCAL_LABEL_KEY);
  }
  return { label: clean || null };
}

export async function saveTestRun(
  measurement: CompletedMeasurement,
  runMode: RunMode,
  context: ClientNetworkContext
): Promise<{ savedTo: 'd1' | 'local'; id: string; warning?: string }> {
  try {
    const res = await fetch('/api/results', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        localBaselineMs: measurement.localBaselineMs,
        ping1111Ms: measurement.ping1111Ms,
        ping8888Ms: measurement.ping8888Ms,
        avgPeeringMs: measurement.avgPeeringMs,
        medianPeeringMs: measurement.medianPeeringMs,
        avgJitterMs: measurement.avgJitterMs,
        packetLossPct: measurement.packetLossPct,
        peeringScore: measurement.peeringScore,
        peeringGrade: measurement.peeringGrade,
        downloadMbps: measurement.downloadMbps,
        uploadMbps: measurement.uploadMbps,
        speedProvider: measurement.speedProvider,
        rpm: measurement.rpm,
        rpmRating: measurement.rpmRating,
        loadedRttMedianMs: measurement.loadedRttMedianMs,
        loadedRttP95Ms: measurement.loadedRttP95Ms,
        appleRttMs: measurement.appleRttMs,
        runMode,
        locationLabel: context.locationLabel,
        probes: measurement.probes.map((p) => ({
          targetId: p.targetId,
          targetName: p.targetName,
          provider: p.provider,
          countryCode: p.countryCode,
          regionLabel: p.regionLabel,
          category: p.category,
          minMs: p.minMs,
          medianMs: p.medianMs,
          avgMs: p.avgMs,
          p95Ms: p.p95Ms,
          maxMs: p.maxMs,
          jitterMs: p.jitterMs,
          lossPct: p.lossPct,
          samples: p.samples,
          status: p.status,
        })),
      }),
    });

    if (res.ok) {
      const created = (await res.json()) as { id: string };
      return { savedTo: 'd1', id: created.id };
    }

    if (res.status === 429) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      return {
        savedTo: 'local',
        id: crypto.randomUUID(),
        warning: errBody.error ?? 'Rate limit reached; result kept locally.',
      };
    }
  } catch {
    // Fall back to localStorage
  }

  const now = new Date();
  const localRun: TestRunSummary = {
    id: crypto.randomUUID(),
    createdAt: now.toISOString(),
    hourUtc: now.getUTCHours(),
    ipHash: context.ipHash,
    ipMasked: context.ipMasked,
    locationLabel: context.locationLabel,
    asn: context.asn,
    ispName: context.ispName,
    city: context.city,
    region: context.region,
    country: context.country,
    countryCode: context.countryCode,
    cfColo: context.cfColo,
    connectionType: measurement.connectionType,
    localBaselineMs: measurement.localBaselineMs,
    ping1111Ms: measurement.ping1111Ms,
    ping8888Ms: measurement.ping8888Ms,
    avgPeeringMs: measurement.avgPeeringMs,
    medianPeeringMs: measurement.medianPeeringMs,
    avgJitterMs: measurement.avgJitterMs,
    packetLossPct: measurement.packetLossPct,
    peeringScore: measurement.peeringScore,
    peeringGrade: measurement.peeringGrade,
    downloadMbps: measurement.downloadMbps,
    uploadMbps: measurement.uploadMbps,
    speedProvider: measurement.speedProvider,
    rpm: measurement.rpm,
    rpmRating: measurement.rpmRating,
    loadedRttMedianMs: measurement.loadedRttMedianMs,
    loadedRttP95Ms: measurement.loadedRttP95Ms,
    appleRttMs: measurement.appleRttMs,
    runMode,
    probeCount: measurement.probes.length,
    probes: measurement.probes,
  };
  saveLocalFallbackRun(localRun);
  return { savedTo: 'local', id: localRun.id };
}

export async function fetchTestRuns(params: {
  connectionType?: ConnectionType | 'all';
  ipHash?: string;
  limit?: number;
} = {}): Promise<{ runs: TestRunSummary[]; storageMode: string }> {
  const qs = new URLSearchParams();
  if (params.connectionType && params.connectionType !== 'all') {
    qs.set('connectionType', params.connectionType);
  }
  if (params.ipHash) qs.set('ipHash', params.ipHash);
  if (params.limit) qs.set('limit', String(params.limit));

  try {
    const res = await fetch(`/api/results?${qs.toString()}`, { cache: 'no-store' });
    if (res.ok) {
      const data = (await res.json()) as { runs: TestRunSummary[]; storageMode: string };
      if (data.storageMode === 'd1') return data;
    }
  } catch {
    // Fallback
  }

  let local = getLocalFallbackRuns();
  if (params.connectionType && params.connectionType !== 'all') {
    local = local.filter((r) => r.connectionType === params.connectionType);
  }
  if (params.ipHash) {
    local = local.filter((r) => r.ipHash === params.ipHash);
  }
  return {
    runs: local.slice(0, params.limit ?? 60),
    storageMode: 'local-fallback',
  };
}

export async function fetchComparison(
  connectionType: ConnectionType,
  days = 30
): Promise<ComparePayload> {
  try {
    const res = await fetch(
      `/api/compare?connectionType=${encodeURIComponent(connectionType)}&days=${days}`,
      { cache: 'no-store' }
    );
    if (res.ok) {
      const data = (await res.json()) as ComparePayload;
      if (data.storageMode === 'd1') return data;
    }
  } catch {
    // Fallback
  }

  return buildLocalCompare(connectionType, days);
}
