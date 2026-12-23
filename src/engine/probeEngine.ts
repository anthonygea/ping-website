import {
  PEERING_TARGETS,
  WIRED_THRESHOLD_MS,
  getContinentBucket,
} from '../config/targets';
import type {
  ConnectionType,
  LiveRunProgress,
  PeeringTarget,
  ProbeResult,
  RunMode,
} from '../types/telemetry';

export interface ProbeEngineOptions {
  targetIds?: string[];
  runMode: RunMode;
  includeSpeedTest: boolean;
  clientCountryCode?: string;
  signal?: AbortSignal;
  onProgress?: (progress: LiveRunProgress) => void;
}

export interface CompletedMeasurement {
  localBaselineMs: number;
  connectionType: ConnectionType;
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
  probes: ProbeResult[];
  insights: string[];
}

// Per-target polite circuit breaker so failing endpoints are never hammered
interface CircuitState {
  failures: number;
  cooldownUntil: number;
}
const circuitBreakers = new Map<string, CircuitState>();
const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_COOLDOWN_MS = 6 * 60 * 60 * 1000;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(resolve, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

/**
 * Mean absolute successive difference (RFC 3550 / IPDV jitter / "gigue").
 */
function calculateJitter(samples: number[]): number {
  if (samples.length < 2) return 0;
  let totalDiff = 0;
  for (let i = 1; i < samples.length; i++) {
    totalDiff += Math.abs(samples[i] - samples[i - 1]);
  }
  return round2(totalDiff / (samples.length - 1));
}

function buildProbeUrl(target: PeeringTarget): string {
  const token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const param = target.cacheBustParam ?? '_t';
  const sep = target.url.includes('?') ? '&' : '?';
  return `${target.url}${sep}${param}=${token}`;
}

async function singleFetchRtt(
  target: PeeringTarget,
  timeoutMs: number,
  outerSignal?: AbortSignal
): Promise<number | null> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  const onOuterAbort = () => controller.abort();
  outerSignal?.addEventListener('abort', onOuterAbort, { once: true });

  const start = performance.now();
  try {
    const response = await fetch(buildProbeUrl(target), {
      method: 'GET',
      mode: target.cors ? 'cors' : 'no-cors',
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    const elapsed = performance.now() - start;
    // Consume/cancel body promptly to keep HTTP/2 keep-alive connection reusable
    try {
      await response.body?.cancel();
    } catch {
      // Opaque responses have null body; ignore
    }
    return round2(elapsed);
  } catch (err) {
    if (outerSignal?.aborted) {
      throw err;
    }
    return null;
  } finally {
    window.clearTimeout(timeoutId);
    outerSignal?.removeEventListener('abort', onOuterAbort);
  }
}

/**
 * Probes one target with keep-alive warm-up followed by spaced polite samples.
 */
async function probeTarget(
  target: PeeringTarget,
  opts: { warmups: number; samples: number; spacingMs: number; timeoutMs: number },
  signal?: AbortSignal
): Promise<ProbeResult> {
  const breaker = circuitBreakers.get(target.id);
  if (breaker && Date.now() < breaker.cooldownUntil) {
    return {
      targetId: target.id,
      targetName: target.name,
      provider: target.provider,
      countryCode: target.countryCode,
      regionLabel: target.regionLabel,
      category: target.category,
      minMs: null,
      medianMs: null,
      avgMs: null,
      p95Ms: null,
      maxMs: null,
      jitterMs: null,
      lossPct: 100,
      samples: 0,
      rawSamples: [],
      status: 'failed',
    };
  }

  // Warm up DNS + TCP + TLS/QUIC keep-alive sockets before timing
  for (let w = 0; w < opts.warmups; w++) {
    await singleFetchRtt(target, opts.timeoutMs, signal);
    await sleep(60, signal);
  }

  const rtts: number[] = [];
  let failedCount = 0;

  for (let i = 0; i < opts.samples; i++) {
    const rtt = await singleFetchRtt(target, opts.timeoutMs, signal);
    if (rtt !== null) {
      rtts.push(rtt);
    } else {
      failedCount++;
    }
    if (i < opts.samples - 1) {
      await sleep(opts.spacingMs, signal);
    }
  }

  const lossPct = round2((failedCount / opts.samples) * 100);

  if (rtts.length === 0) {
    const prev = circuitBreakers.get(target.id) ?? { failures: 0, cooldownUntil: 0 };
    const nextFailures = prev.failures + 1;
    circuitBreakers.set(target.id, {
      failures: nextFailures,
      cooldownUntil: nextFailures >= CIRCUIT_FAILURE_THRESHOLD ? Date.now() + CIRCUIT_COOLDOWN_MS : 0,
    });

    return {
      targetId: target.id,
      targetName: target.name,
      provider: target.provider,
      countryCode: target.countryCode,
      regionLabel: target.regionLabel,
      category: target.category,
      minMs: null,
      medianMs: null,
      avgMs: null,
      p95Ms: null,
      maxMs: null,
      jitterMs: null,
      lossPct: 100,
      samples: 0,
      rawSamples: [],
      status: 'failed',
    };
  }

  // Reset breaker on success
  circuitBreakers.delete(target.id);

  const sorted = [...rtts].sort((a, b) => a - b);
  const sum = rtts.reduce((acc, v) => acc + v, 0);
  const minMs = round2(sorted[0]);
  const maxMs = round2(sorted[sorted.length - 1]);
  const medianMs = round2(percentile(sorted, 0.5));
  const p95Ms = round2(percentile(sorted, 0.95));
  const avgMs = round2(sum / rtts.length);
  const jitterMs = calculateJitter(rtts);

  const status: ProbeResult['status'] =
    lossPct >= 20 || jitterMs > 25 ? 'degraded' : 'ok';

  return {
    targetId: target.id,
    targetName: target.name,
    provider: target.provider,
    countryCode: target.countryCode,
    regionLabel: target.regionLabel,
    category: target.category,
    minMs,
    medianMs,
    avgMs,
    p95Ms,
    maxMs,
    jitterMs,
    lossPct,
    samples: rtts.length,
    rawSamples: rtts,
    status,
  };
}

async function measureDownloadStream(
  url: string,
  signal?: AbortSignal
): Promise<{ bytes: number; durationMs: number } | null> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 15000);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });

  const start = performance.now();
  try {
    const res = await fetch(url, {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return null;

    let bytes = 0;
    if (res.body) {
      const reader = res.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) bytes += value.byteLength;
      }
    } else {
      const buf = await res.arrayBuffer();
      bytes = buf.byteLength;
    }

    const durationMs = Math.max(1, performance.now() - start);
    return { bytes, durationMs };
  } catch (err) {
    if (signal?.aborted) throw err;
    return null;
  } finally {
    window.clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onAbort);
  }
}

async function runDownloadTest(
  runMode: RunMode,
  signal?: AbortSignal
): Promise<{ mbps: number | null; provider: string | null }> {
  const nonce = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  // Prefer Cloudflare's dedicated unthrottled speed edge (high capacity, CORS-enabled),
  // with automatic fallback to our same-origin Pages Function /api/speed/down.
  const endpoints = [
    {
      provider: 'Cloudflare Speed Edge',
      buildUrl: (bytes: number, idx: number) =>
        `https://speed.cloudflare.com/__down?bytes=${bytes}&measId=${nonce}_${idx}`,
    },
    {
      provider: 'Pages Edge Function',
      buildUrl: (bytes: number, idx: number) =>
        `/api/speed/down?bytes=${bytes}&_t=${nonce}_${idx}`,
    },
  ];

  for (const ep of endpoints) {
    // 1. Probe with 1 MB to estimate line speed without over-downloading
    const probeBytes = 1 * 1024 * 1024;
    const initial = await measureDownloadStream(ep.buildUrl(probeBytes, 0), signal);
    if (!initial || initial.bytes < 64 * 1024) continue;

    const initialMbps = (initial.bytes * 8) / (initial.durationMs * 1000);

    // Scheduled runs stay light (2 MB total) to avoid bandwidth waste or throttling
    if (runMode === 'scheduled') {
      const schedBytes = initialMbps > 40 ? 2 * 1024 * 1024 : 1 * 1024 * 1024;
      const run = await measureDownloadStream(ep.buildUrl(schedBytes, 1), signal);
      if (run && run.bytes > 0) {
        const mbps = (run.bytes * 8) / (run.durationMs * 1000);
        return { mbps: round2(mbps), provider: ep.provider };
      }
      return { mbps: round2(initialMbps), provider: ep.provider };
    }

    // Manual run: ramp up gracefully for fast fiber connections
    if (initialMbps < 35) {
      const mid = await measureDownloadStream(ep.buildUrl(2 * 1024 * 1024, 1), signal);
      if (mid && mid.bytes > 0) {
        return { mbps: round2((mid.bytes * 8) / (mid.durationMs * 1000)), provider: ep.provider };
      }
      return { mbps: round2(initialMbps), provider: ep.provider };
    }

    // Fast broadband / FTTH: 2 parallel 4 MB streams (8 MB total)
    const streamBytes = initialMbps > 150 ? 4 * 1024 * 1024 : 2 * 1024 * 1024;
    const startParallel = performance.now();
    const results = await Promise.all([
      measureDownloadStream(ep.buildUrl(streamBytes, 1), signal),
      measureDownloadStream(ep.buildUrl(streamBytes, 2), signal),
    ]);
    const parallelMs = Math.max(1, performance.now() - startParallel);
    const totalBytes = results.reduce((sum, r) => sum + (r?.bytes ?? 0), 0);

    if (totalBytes > 0) {
      return {
        mbps: round2((totalBytes * 8) / (parallelMs * 1000)),
        provider: ep.provider,
      };
    }

    return { mbps: round2(initialMbps), provider: ep.provider };
  }

  return { mbps: null, provider: null };
}

function createIncompressiblePayload(sizeBytes: number): Uint8Array {
  const buf = new Uint8Array(sizeBytes);
  // crypto.getRandomValues is limited to 65536 bytes per call
  const chunk = 65536;
  for (let offset = 0; offset < sizeBytes; offset += chunk) {
    const end = Math.min(offset + chunk, sizeBytes);
    crypto.getRandomValues(buf.subarray(offset, end));
  }
  return buf;
}

async function runUploadTest(
  runMode: RunMode,
  downloadMbps: number | null,
  signal?: AbortSignal
): Promise<number | null> {
  const sizeBytes =
    runMode === 'scheduled'
      ? 512 * 1024
      : downloadMbps && downloadMbps > 100
        ? 2 * 1024 * 1024
        : 1 * 1024 * 1024;

  const payload = createIncompressiblePayload(sizeBytes);
  const nonce = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const uploadUrls = [
    `/api/speed/up?_t=${nonce}`,
    `https://speed.cloudflare.com/__up?measId=${nonce}`,
  ];

  for (const url of uploadUrls) {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 15000);
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });

    const start = performance.now();
    try {
      const res = await fetch(url, {
        method: 'POST',
        body: payload as unknown as BodyInit,
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!res.ok) continue;
      await res.text().catch(() => '');
      const durationMs = Math.max(1, performance.now() - start);
      return round2((sizeBytes * 8) / (durationMs * 1000));
    } catch (err) {
      if (signal?.aborted) throw err;
    } finally {
      window.clearTimeout(timeoutId);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  return null;
}

export function scorePeeringQuality(
  probes: ProbeResult[],
  clientCountryCode = 'FR'
): { score: number; grade: string; insights: string[] } {
  const continent = getContinentBucket(clientCountryCode);
  const peeringProbes = probes.filter((p) => p.category !== 'baseline');
  const activeProbes = peeringProbes.length > 0 ? peeringProbes : probes;
  const okProbes = activeProbes.filter((p) => p.status !== 'failed' && p.medianMs !== null);

  if (okProbes.length === 0) {
    return {
      score: 0,
      grade: 'F',
      insights: ['No peering targets responded during this run.'],
    };
  }

  const targetMap = new Map(PEERING_TARGETS.map((t) => [t.id, t]));
  const insights: string[] = [];

  // 1. Latency efficiency vs expected optimal RTT for user's continent (45 pts)
  let totalRatio = 0;
  let ratioCount = 0;
  const slowTargets: { name: string; medianMs: number; expected: number; ratio: number }[] = [];

  for (const probe of okProbes) {
    const meta = targetMap.get(probe.targetId);
    if (!meta || probe.medianMs === null) continue;
    const expected = meta.expectedMs[continent];
    const ratio = probe.medianMs / Math.max(4, expected);
    totalRatio += ratio;
    ratioCount++;
    if (ratio > 1.85 && probe.medianMs > 25) {
      slowTargets.push({
        name: probe.targetName,
        medianMs: probe.medianMs,
        expected,
        ratio,
      });
    }
  }

  const avgRatio = ratioCount > 0 ? totalRatio / ratioCount : 1;
  // ratio <= 1.1 -> full 45 pts; ratio >= 2.8 -> 0 pts
  const latencyScore = Math.max(0, Math.min(45, 45 * (1 - Math.max(0, avgRatio - 1.1) / 1.7)));

  // 2. Jitter / Gigue stability (25 pts)
  const jitters = okProbes.map((p) => p.jitterMs ?? 0);
  const avgJitter = jitters.reduce((a, b) => a + b, 0) / jitters.length;
  const jitterScore = Math.max(0, Math.min(25, 25 * (1 - Math.max(0, avgJitter - 1.5) / 18)));

  // 3. Tail latency consistency p95 - median (15 pts)
  const tailSpikes = okProbes.map((p) => Math.max(0, (p.p95Ms ?? p.medianMs ?? 0) - (p.medianMs ?? 0)));
  const avgTail = tailSpikes.reduce((a, b) => a + b, 0) / tailSpikes.length;
  const tailScore = Math.max(0, Math.min(15, 15 * (1 - Math.max(0, avgTail - 3) / 30)));

  // 4. Probe reachability & loss (15 pts)
  const avgLoss = activeProbes.reduce((a, p) => a + p.lossPct, 0) / activeProbes.length;
  const lossScore = Math.max(0, Math.min(15, 15 * (1 - avgLoss / 25)));

  const score = Math.round(latencyScore + jitterScore + tailScore + lossScore);
  const grade =
    score >= 92
      ? 'A+'
      : score >= 84
        ? 'A'
        : score >= 74
          ? 'B'
          : score >= 62
            ? 'C'
            : score >= 45
              ? 'D'
              : 'F';

  // Detect intra-region peering asymmetry (e.g. France AWS vs Scaleway vs OVH)
  const byCountry = new Map<string, ProbeResult[]>();
  for (const p of okProbes) {
    if (p.countryCode === 'ANY' || p.countryCode === 'CDN') continue;
    const list = byCountry.get(p.countryCode) ?? [];
    list.push(p);
    byCountry.set(p.countryCode, list);
  }
  for (const [cc, group] of byCountry.entries()) {
    if (group.length < 2) continue;
    const sorted = [...group].sort((a, b) => (a.medianMs ?? 9999) - (b.medianMs ?? 9999));
    const fastest = sorted[0];
    const slowest = sorted[sorted.length - 1];
    if (
      fastest.medianMs &&
      slowest.medianMs &&
      slowest.medianMs > fastest.medianMs * 2.1 &&
      slowest.medianMs - fastest.medianMs > 12
    ) {
      insights.push(
        `Peering asymmetry in ${cc}: ${fastest.provider} (${fastest.medianMs} ms) vs ${slowest.provider} (${slowest.medianMs} ms).`
      );
    }
  }

  if (slowTargets.length > 0) {
    slowTargets.sort((a, b) => b.ratio - a.ratio);
    const worst = slowTargets[0];
    insights.push(
      `Elevated transit latency to ${worst.name} (${worst.medianMs} ms median vs ~${worst.expected} ms optimal).`
    );
  }

  if (avgJitter > 8) {
    insights.push(`Elevated jitter (gigue) at ${round2(avgJitter)} ms across peering routes.`);
  }

  if (insights.length === 0) {
    insights.push('Consistent, balanced peering across surveyed providers and regions.');
  }

  return { score, grade, insights };
}

export async function runFullMeasurement(options: ProbeEngineOptions): Promise<CompletedMeasurement> {
  const {
    targetIds,
    runMode,
    includeSpeedTest,
    clientCountryCode = 'FR',
    signal,
    onProgress,
  } = options;

  const baselineTargets = PEERING_TARGETS.filter((t) => t.category === 'baseline');
  const peeringTargets = PEERING_TARGETS.filter(
    (t) => t.category !== 'baseline' && (!targetIds || targetIds.includes(t.id))
  );

  const totalSteps =
    baselineTargets.length + peeringTargets.length + (includeSpeedTest ? 2 : 0);

  const collectedProbes: ProbeResult[] = [];
  let completedSteps = 0;

  const emit = (partial: Partial<LiveRunProgress>) => {
    onProgress?.({
      phase: 'baseline',
      currentLabel: '',
      completedSteps,
      totalSteps,
      localBaselineMs: null,
      connectionType: null,
      probes: [...collectedProbes],
      downloadMbps: null,
      uploadMbps: null,
      speedProvider: null,
      ...partial,
    });
  };

  // Phase 1: Local Anycast Baseline (1.1.1.1 & 8.8.8.8 -> < 5ms Wired check)
  for (const target of baselineTargets) {
    emit({
      phase: 'baseline',
      currentLabel: `Checking local service ${target.name} (< ${WIRED_THRESHOLD_MS} ms wired test)...`,
    });
    const res = await probeTarget(
      target,
      { warmups: 2, samples: 6, spacingMs: 85, timeoutMs: 3500 },
      signal
    );
    collectedProbes.push(res);
    completedSteps++;
    emit({
      phase: 'baseline',
      currentLabel: `${target.name}: ${res.minMs !== null ? `${res.minMs} ms min` : 'timeout'}`,
    });
  }

  const cfProbe = collectedProbes.find((p) => p.targetId === 'cf-1111');
  const googleProbe = collectedProbes.find((p) => p.targetId === 'google-8888');
  const ping1111Ms = cfProbe?.minMs ?? null;
  const ping8888Ms = googleProbe?.minMs ?? null;

  const validBaselines = [ping1111Ms, ping8888Ms].filter((v): v is number => v !== null && v > 0);
  const localBaselineMs =
    validBaselines.length > 0 ? round2(Math.min(...validBaselines)) : 99.9;
  const connectionType: ConnectionType =
    localBaselineMs < WIRED_THRESHOLD_MS ? 'wired' : 'wireless';

  emit({
    phase: 'peering',
    localBaselineMs,
    connectionType,
    currentLabel:
      connectionType === 'wired'
        ? `Classified as Wired (${localBaselineMs} ms < ${WIRED_THRESHOLD_MS} ms)`
        : `Classified as Wireless / Non-Wired (${localBaselineMs} ms ≥ ${WIRED_THRESHOLD_MS} ms)`,
  });

  // Phase 2: Multi-Country / Multi-Provider Peering Matrix (polite concurrency = 2)
  const samplesPerTarget = runMode === 'scheduled' ? 4 : 5;
  for (let i = 0; i < peeringTargets.length; i += 2) {
    const batch = peeringTargets.slice(i, i + 2);
    emit({
      phase: 'peering',
      localBaselineMs,
      connectionType,
      currentLabel: `Probing peering: ${batch.map((b) => b.name).join(' & ')}...`,
    });

    const batchResults = await Promise.all(
      batch.map((target) =>
        probeTarget(
          target,
          { warmups: 1, samples: samplesPerTarget, spacingMs: 115, timeoutMs: 4000 },
          signal
        )
      )
    );

    collectedProbes.push(...batchResults);
    completedSteps += batchResults.length;

    emit({
      phase: 'peering',
      localBaselineMs,
      connectionType,
      currentLabel: `Completed ${batch.map((b) => b.name).join(', ')}`,
    });

    // Polite pause between target batches
    if (i + 2 < peeringTargets.length) {
      await sleep(140, signal);
    }
  }

  // Phase 3: Download & Upload Throughput (unthrottled CORS edge)
  let downloadMbps: number | null = null;
  let uploadMbps: number | null = null;
  let speedProvider: string | null = null;

  if (includeSpeedTest) {
    emit({
      phase: 'speed-down',
      localBaselineMs,
      connectionType,
      currentLabel: 'Measuring unthrottled download speed...',
    });

    const down = await runDownloadTest(runMode, signal);
    downloadMbps = down.mbps;
    speedProvider = down.provider;
    completedSteps++;

    emit({
      phase: 'speed-up',
      localBaselineMs,
      connectionType,
      downloadMbps,
      speedProvider,
      currentLabel: 'Measuring upload throughput...',
    });

    uploadMbps = await runUploadTest(runMode, downloadMbps, signal);
    completedSteps++;
  }

  // Compute aggregate peering stats
  const peeringOnly = collectedProbes.filter((p) => p.category !== 'baseline' && p.medianMs !== null);
  const statsSet = peeringOnly.length > 0 ? peeringOnly : collectedProbes.filter((p) => p.medianMs !== null);

  const avgPeeringMs =
    statsSet.length > 0
      ? round2(statsSet.reduce((sum, p) => sum + (p.medianMs ?? 0), 0) / statsSet.length)
      : null;

  const sortedMedians = statsSet
    .map((p) => p.medianMs ?? 0)
    .sort((a, b) => a - b);
  const medianPeeringMs =
    sortedMedians.length > 0 ? round2(percentile(sortedMedians, 0.5)) : null;

  const avgJitterMs =
    statsSet.length > 0
      ? round2(statsSet.reduce((sum, p) => sum + (p.jitterMs ?? 0), 0) / statsSet.length)
      : null;

  const packetLossPct =
    collectedProbes.length > 0
      ? round2(collectedProbes.reduce((sum, p) => sum + p.lossPct, 0) / collectedProbes.length)
      : 0;

  const { score, grade, insights } = scorePeeringQuality(collectedProbes, clientCountryCode);

  emit({
    phase: 'complete',
    localBaselineMs,
    connectionType,
    downloadMbps,
    uploadMbps,
    speedProvider,
    currentLabel: 'Measurement complete.',
  });

  return {
    localBaselineMs,
    connectionType,
    ping1111Ms,
    ping8888Ms,
    avgPeeringMs,
    medianPeeringMs,
    avgJitterMs,
    packetLossPct,
    peeringScore: score,
    peeringGrade: grade,
    downloadMbps,
    uploadMbps,
    speedProvider,
    probes: collectedProbes,
    insights,
  };
}
