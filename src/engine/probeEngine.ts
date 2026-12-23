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
  RpmRating,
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
  closestTargetName: string;
  l4MinRttMs: number | null;
  edgeColo: string | null;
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
  rpm: number | null;
  rpmRating: RpmRating | null;
  loadedRttMedianMs: number | null;
  loadedRttP95Ms: number | null;
  appleRttMs: number | null;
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

export function percentile(sorted: number[], p: number): number {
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

export function rateRpm(rpm: number): RpmRating {
  // Apple networkQuality responsiveness rating thresholds
  if (rpm >= 1000) return 'High';
  if (rpm >= 200) return 'Medium';
  return 'Low';
}

function buildProbeUrl(target: PeeringTarget): string {
  const token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const param = target.cacheBustParam ?? '_t';
  const sep = target.url.includes('?') ? '&' : '?';
  return `${target.url}${sep}${param}=${token}`;
}

/**
 * Extracts wire-level HTTP RTT (responseStart - requestStart) from the browser's
 * native PerformanceResourceTiming entry when exposed (same-origin or Timing-Allow-Origin: *).
 * Eliminates JS event-loop and Renderer<->Network IPC inflation (+3 to +5 ms).
 */
function getResourceTimingRtt(fullUrl: string): number | null {
  try {
    const entries = performance.getEntriesByName(fullUrl, 'resource');
    if (entries.length === 0) return null;
    const entry = entries[entries.length - 1] as PerformanceResourceTiming;
    if (entry.requestStart > 0 && entry.responseStart > entry.requestStart) {
      const wireMs = entry.responseStart - entry.requestStart;
      if (wireMs > 0.1 && wireMs < 10000) {
        return round2(wireMs);
      }
    }
  } catch {
    // Ignore unsupported Performance API environments
  }
  return null;
}

/**
 * Parses Cloudflare's Layer-4 kernel TCP/QUIC RTT from the `server-timing` header
 * (e.g. `cfL4;desc="?proto=TCP&rtt=3240&min_rtt=3010&..."` -> microseconds -> ms).
 * Matches terminal ICMP `ping` closely because it has zero browser/HTTP overhead.
 */
function parseCfL4RttMs(serverTimingHeader: string | null): { minRttMs: number | null; rttMs: number | null } {
  if (!serverTimingHeader) return { minRttMs: null, rttMs: null };
  const minMatch = serverTimingHeader.match(/min_rtt=(\d+)/);
  const rttMatch = serverTimingHeader.match(/[?&]rtt=(\d+)/);

  const parseUs = (m: RegExpMatchArray | null): number | null => {
    if (!m) return null;
    const us = Number(m[1]);
    if (!Number.isFinite(us) || us < 200 || us > 5_000_000) return null;
    return round2(us / 1000);
  };

  return {
    minRttMs: parseUs(minMatch),
    rttMs: parseUs(rttMatch),
  };
}

function isLocalhostOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

interface NearestEdgeBaseline {
  l4MinRttMs: number | null;
  wireMinRttMs: number | null;
  edgeColo: string | null;
  samples: number[];
}

/**
 * Probes the user's nearest Cloudflare Anycast PoP using:
 * 1) Layer-4 kernel TCP/QUIC `min_rtt` exposed via `server-timing: cfL4`
 *    on `speed.cloudflare.com/__down?bytes=0` (matches terminal `ping 1.1.1.1` closely).
 * 2) Same-origin `/api/speed/ping` (204 No Content, Timing-Allow-Origin) when deployed
 *    on Cloudflare Pages (skipped on localhost to avoid loopback 0.3 ms skew).
 */
async function probeNearestEdgeL4(signal?: AbortSignal): Promise<NearestEdgeBaseline> {
  const l4Samples: number[] = [];
  const wireSamples: number[] = [];
  let edgeColo: string | null = null;

  // 1. Cloudflare Speed Edge (Anycast nearest PoP, Timing-Allow-Origin: *, cfL4 kernel RTT)
  const nonce = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  for (let i = 0; i < 6; i++) {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 3000);
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });

    const url = `https://speed.cloudflare.com/__down?bytes=0&measId=base_${nonce}_${i}`;
    try {
      const res = await fetch(url, {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        signal: controller.signal,
      });
      await res.arrayBuffer().catch(() => {});

      const colo = res.headers.get('cf-meta-colo') ?? res.headers.get('colo');
      if (colo && colo.trim()) edgeColo = colo.trim().toUpperCase();

      const { minRttMs, rttMs } = parseCfL4RttMs(res.headers.get('server-timing'));
      if (minRttMs !== null) {
        l4Samples.push(minRttMs);
      } else if (rttMs !== null) {
        l4Samples.push(rttMs);
      }

      // Skip first warm-up sample for wire HTTP timing
      if (i >= 1) {
        const wireMs = getResourceTimingRtt(url);
        if (wireMs !== null) wireSamples.push(wireMs);
      }
    } catch (err) {
      if (signal?.aborted) throw err;
    } finally {
      window.clearTimeout(timeoutId);
      signal?.removeEventListener('abort', onAbort);
    }

    if (i < 5) await sleep(65, signal);
  }

  // 2. Same-origin Cloudflare Pages Edge (/api/speed/ping -> 204 No Content, exact ResourceTiming)
  // Skipped on localhost/127.0.0.1 so local dev loopback never fakes a < 5 ms wired score.
  if (!isLocalhostOrigin()) {
    for (let i = 0; i < 6; i++) {
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 2500);
      const onAbort = () => controller.abort();
      signal?.addEventListener('abort', onAbort, { once: true });

      const url = `${window.location.origin}/api/speed/ping?_t=base_${nonce}_${i}`;
      try {
        await fetch(url, {
          method: 'GET',
          cache: 'no-store',
          signal: controller.signal,
        });
        if (i >= 1) {
          const wireMs = getResourceTimingRtt(url);
          if (wireMs !== null) wireSamples.push(wireMs);
        }
      } catch (err) {
        if (signal?.aborted) throw err;
      } finally {
        window.clearTimeout(timeoutId);
        signal?.removeEventListener('abort', onAbort);
      }

      if (i < 5) await sleep(60, signal);
    }
  }

  const l4MinRttMs = l4Samples.length > 0 ? round2(Math.min(...l4Samples)) : null;
  const wireMinRttMs = wireSamples.length > 0 ? round2(Math.min(...wireSamples)) : null;

  return {
    l4MinRttMs,
    wireMinRttMs,
    edgeColo,
    samples: l4Samples.length > 0 ? l4Samples : wireSamples,
  };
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

  const fullUrl = buildProbeUrl(target);
  const start = performance.now();
  try {
    const response = await fetch(fullUrl, {
      method: 'GET',
      mode: target.cors ? 'cors' : 'no-cors',
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    const fetchElapsed = performance.now() - start;
    try {
      await response.body?.cancel();
    } catch {
      // Opaque responses have null body; ignore
    }
    // Prefer wire-level PerformanceResourceTiming when exposed (removes browser IPC/JS overhead)
    const wireMs = getResourceTimingRtt(fullUrl);
    return round2(wireMs !== null ? Math.min(wireMs, fetchElapsed) : fetchElapsed);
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

async function rawUrlRtt(
  url: string,
  cors: boolean,
  timeoutMs: number,
  outerSignal?: AbortSignal
): Promise<number | null> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  const onOuterAbort = () => controller.abort();
  outerSignal?.addEventListener('abort', onOuterAbort, { once: true });

  const sep = url.includes('?') ? '&' : '?';
  const fullUrl = `${url}${sep}_t=${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

  const start = performance.now();
  try {
    const res = await fetch(fullUrl, {
      method: 'GET',
      mode: cors ? 'cors' : 'no-cors',
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    const fetchElapsed = performance.now() - start;
    try {
      await res.body?.cancel();
    } catch {
      // Ignore
    }
    const wireMs = getResourceTimingRtt(fullUrl);
    return round2(wireMs !== null ? Math.min(wireMs, fetchElapsed) : fetchElapsed);
  } catch (err) {
    if (outerSignal?.aborted) throw err;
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

  for (let w = 0; w < opts.warmups; w++) {
    await singleFetchRtt(target, opts.timeoutMs, signal);
    await sleep(55, signal);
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
  const timeoutId = window.setTimeout(() => controller.abort(), 16000);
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
): Promise<{ mbps: number | null; provider: string | null; endpointIndex: number }> {
  const nonce = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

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

  for (let epIdx = 0; epIdx < endpoints.length; epIdx++) {
    const ep = endpoints[epIdx];
    const probeBytes = 1 * 1024 * 1024;
    const initial = await measureDownloadStream(ep.buildUrl(probeBytes, 0), signal);
    if (!initial || initial.bytes < 64 * 1024) continue;

    const initialMbps = (initial.bytes * 8) / (initial.durationMs * 1000);

    // Scheduled runs stay light (2-4 MB total) so multiple daily tests never trigger throttling
    if (runMode === 'scheduled') {
      const streamBytes = initialMbps > 100 ? 2 * 1024 * 1024 : 1 * 1024 * 1024;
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
          endpointIndex: epIdx,
        };
      }
      return { mbps: round2(initialMbps), provider: ep.provider, endpointIndex: epIdx };
    }

    // Manual run: use parallel streams (4 streams for high-speed FTTH, inspired by benchmark report)
    if (initialMbps < 35) {
      const mid = await measureDownloadStream(ep.buildUrl(2 * 1024 * 1024, 1), signal);
      if (mid && mid.bytes > 0) {
        return {
          mbps: round2((mid.bytes * 8) / (mid.durationMs * 1000)),
          provider: ep.provider,
          endpointIndex: epIdx,
        };
      }
      return { mbps: round2(initialMbps), provider: ep.provider, endpointIndex: epIdx };
    }

    const streamCount = initialMbps > 180 ? 4 : 2;
    const streamBytes = initialMbps > 180 ? 4 * 1024 * 1024 : 3 * 1024 * 1024;
    const startParallel = performance.now();
    const results = await Promise.all(
      Array.from({ length: streamCount }, (_, idx) =>
        measureDownloadStream(ep.buildUrl(streamBytes, idx + 1), signal)
      )
    );
    const parallelMs = Math.max(1, performance.now() - startParallel);
    const totalBytes = results.reduce((sum, r) => sum + (r?.bytes ?? 0), 0);

    if (totalBytes > 0) {
      return {
        mbps: round2((totalBytes * 8) / (parallelMs * 1000)),
        provider: ep.provider,
        endpointIndex: epIdx,
      };
    }

    return { mbps: round2(initialMbps), provider: ep.provider, endpointIndex: epIdx };
  }

  return { mbps: null, provider: null, endpointIndex: 0 };
}

function createIncompressiblePayload(sizeBytes: number): Uint8Array {
  const buf = new Uint8Array(sizeBytes);
  const chunk = 65536;
  for (let offset = 0; offset < sizeBytes; offset += chunk) {
    const end = Math.min(offset + chunk, sizeBytes);
    crypto.getRandomValues(buf.subarray(offset, end));
  }
  return buf;
}

async function singleUploadStream(
  url: string,
  payload: Uint8Array,
  signal?: AbortSignal
): Promise<{ bytes: number; durationMs: number } | null> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 16000);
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
    if (!res.ok) return null;
    await res.text().catch(() => '');
    const durationMs = Math.max(1, performance.now() - start);
    return { bytes: payload.byteLength, durationMs };
  } catch (err) {
    if (signal?.aborted) throw err;
    return null;
  } finally {
    window.clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onAbort);
  }
}

async function runUploadTest(
  runMode: RunMode,
  downloadMbps: number | null,
  signal?: AbortSignal
): Promise<number | null> {
  const isFast = (downloadMbps ?? 0) > 120;
  const perStreamBytes =
    runMode === 'scheduled'
      ? 512 * 1024
      : isFast
        ? 2 * 1024 * 1024
        : 1 * 1024 * 1024;
  const streamCount = runMode === 'scheduled' ? 1 : isFast ? 2 : 1;

  const payload = createIncompressiblePayload(perStreamBytes);
  const nonce = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  // Prefer Cloudflare's dedicated upload endpoint (supports high-throughput parallel streams),
  // with fallback to same-origin /api/speed/up
  const uploadBuilders = [
    (idx: number) => `https://speed.cloudflare.com/__up?measId=${nonce}_${idx}`,
    (idx: number) => `/api/speed/up?_t=${nonce}_${idx}`,
  ];

  for (const buildUrl of uploadBuilders) {
    const startParallel = performance.now();
    const results = await Promise.all(
      Array.from({ length: streamCount }, (_, idx) =>
        singleUploadStream(buildUrl(idx), payload, signal)
      )
    );
    const parallelMs = Math.max(1, performance.now() - startParallel);
    const totalBytes = results.reduce((sum, r) => sum + (r?.bytes ?? 0), 0);
    if (totalBytes > 0) {
      return round2((totalBytes * 8) / (parallelMs * 1000));
    }
  }

  return null;
}

/**
 * Apple networkQuality-style Responsiveness Under Working Conditions (RPM).
 *
 * Generates simultaneous download + upload working load while measuring live
 * HTTP round-trip times against Apple's networkQuality probe endpoint
 * (mensura.cdn-apple.com/api/v1/gm/small) and 1.1.1.1.
 *
 * RPM = 60,000 / trimmedMeanLoadedRttMs (higher is better; >= 1000 = High).
 */
async function runResponsivenessUnderLoad(
  runMode: RunMode,
  downloadMbps: number | null,
  signal?: AbortSignal
): Promise<{
  rpm: number | null;
  rpmRating: RpmRating | null;
  loadedRttMedianMs: number | null;
  loadedRttP95Ms: number | null;
}> {
  const loadAbort = new AbortController();
  const onOuterAbort = () => loadAbort.abort();
  signal?.addEventListener('abort', onOuterAbort, { once: true });

  const loadDurationMs = runMode === 'scheduled' ? 2200 : 3200;
  const nonce = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const downBytes =
    runMode === 'scheduled'
      ? 2 * 1024 * 1024
      : (downloadMbps ?? 0) > 150
        ? 6 * 1024 * 1024
        : 3 * 1024 * 1024;
  const upPayload = createIncompressiblePayload(runMode === 'scheduled' ? 512 * 1024 : 1536 * 1024);

  let stopLoad = false;

  // Background saturating download worker
  const runDownloadWorker = async (workerId: number) => {
    let seq = 0;
    while (!stopLoad && !loadAbort.signal.aborted) {
      seq++;
      const url = `https://speed.cloudflare.com/__down?bytes=${downBytes}&measId=rpm_${nonce}_${workerId}_${seq}`;
      const ok = await measureDownloadStream(url, loadAbort.signal).catch(() => null);
      if (!ok) {
        await measureDownloadStream(
          `/api/speed/down?bytes=${Math.min(downBytes, 2 * 1024 * 1024)}&_t=rpm_${nonce}_${workerId}_${seq}`,
          loadAbort.signal
        ).catch(() => null);
      }
      if (seq >= 3) break; // Polite cap per worker
    }
  };

  // Background saturating upload worker
  const runUploadWorker = async () => {
    let seq = 0;
    while (!stopLoad && !loadAbort.signal.aborted) {
      seq++;
      const ok = await singleUploadStream(
        `https://speed.cloudflare.com/__up?measId=rpmup_${nonce}_${seq}`,
        upPayload,
        loadAbort.signal
      ).catch(() => null);
      if (!ok) {
        await singleUploadStream(
          `/api/speed/up?_t=rpmup_${nonce}_${seq}`,
          upPayload,
          loadAbort.signal
        ).catch(() => null);
      }
      if (seq >= 2) break;
    }
  };

  // Kick off concurrent working load
  const loadWorkers = [
    runDownloadWorker(1),
    runDownloadWorker(2),
    ...(runMode === 'manual' ? [runDownloadWorker(3)] : []),
    runUploadWorker(),
  ];

  // Give load streams 350ms to ramp TCP windows into working conditions
  try {
    await sleep(350, signal);

    const probeEndpoints: Array<{ url: string; cors: boolean }> = [
      { url: 'https://mensura.cdn-apple.com/api/v1/gm/small', cors: false },
      { url: 'https://1.1.1.1/cdn-cgi/trace', cors: false },
    ];

    const loadedSamples: number[] = [];
    const deadline = performance.now() + loadDurationMs;
    let idx = 0;

    while (performance.now() < deadline && loadedSamples.length < 18) {
      const ep = probeEndpoints[idx % probeEndpoints.length];
      idx++;
      const rtt = await rawUrlRtt(ep.url, ep.cors, 3500, signal);
      if (rtt !== null && rtt > 0) {
        loadedSamples.push(rtt);
      }
      if (performance.now() < deadline) {
        await sleep(95, signal);
      }
    }

    stopLoad = true;
    loadAbort.abort();
    await Promise.allSettled(loadWorkers);

    if (loadedSamples.length === 0) {
      return { rpm: null, rpmRating: null, loadedRttMedianMs: null, loadedRttP95Ms: null };
    }

    const sorted = [...loadedSamples].sort((a, b) => a - b);
    const loadedRttMedianMs = round2(percentile(sorted, 0.5));
    const loadedRttP95Ms = round2(percentile(sorted, 0.95));

    // Apple networkQuality uses a trimmed mean (dropping highest 5% outliers) for RPM
    const trimEnd = Math.max(1, Math.ceil(sorted.length * 0.95));
    const trimmed = sorted.slice(0, trimEnd);
    const trimmedMeanMs = trimmed.reduce((a, b) => a + b, 0) / trimmed.length;
    const rpm = Math.max(1, Math.round(60000 / Math.max(1, trimmedMeanMs)));
    const rpmRating = rateRpm(rpm);

    return { rpm, rpmRating, loadedRttMedianMs, loadedRttP95Ms };
  } finally {
    stopLoad = true;
    loadAbort.abort();
    signal?.removeEventListener('abort', onOuterAbort);
  }
}

export function scorePeeringQuality(
  probes: ProbeResult[],
  clientCountryCode = 'FR',
  rpm: number | null = null,
  loadedRttMedianMs: number | null = null,
  localBaselineMs: number | null = null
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
    if (ratio > 1.85 && probe.medianMs > 28) {
      slowTargets.push({
        name: probe.targetName,
        medianMs: probe.medianMs,
        expected,
        ratio,
      });
    }
  }

  const avgRatio = ratioCount > 0 ? totalRatio / ratioCount : 1;
  const latencyScore = Math.max(0, Math.min(45, 45 * (1 - Math.max(0, avgRatio - 1.15) / 1.75)));

  // 2. Jitter / Gigue stability (25 pts) — use median across targets so 1 noisy app doesn't skew score
  const sortedJitters = okProbes.map((p) => p.jitterMs ?? 0).sort((a, b) => a - b);
  const medianJitter = percentile(sortedJitters, 0.5);
  const jitterScore = Math.max(0, Math.min(25, 25 * (1 - Math.max(0, medianJitter - 2.0) / 20)));

  // 3. Tail latency consistency p95 - median (15 pts) — median across targets
  const sortedTails = okProbes
    .map((p) => Math.max(0, (p.p95Ms ?? p.medianMs ?? 0) - (p.medianMs ?? 0)))
    .sort((a, b) => a - b);
  const medianTail = percentile(sortedTails, 0.5);
  const tailScore = Math.max(0, Math.min(15, 15 * (1 - Math.max(0, medianTail - 4) / 35)));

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

  // Detect intra-region peering asymmetry
  const byCountry = new Map<string, ProbeResult[]>();
  for (const p of okProbes) {
    if (p.countryCode === 'ANY' || p.countryCode === 'CDN' || p.countryCode === 'APP') continue;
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

  if (rpm !== null) {
    const bloatDelta =
      loadedRttMedianMs !== null && localBaselineMs !== null
        ? round2(Math.max(0, loadedRttMedianMs - localBaselineMs))
        : null;
    if (rpm >= 1000) {
      insights.push(
        `High responsiveness under load (${rpm} RPM${bloatDelta !== null ? `, +${bloatDelta} ms bufferbloat` : ''}) — minimal queuing when the line is busy.`
      );
    } else if (rpm >= 200) {
      insights.push(
        `Moderate responsiveness under load (${rpm} RPM${bloatDelta !== null ? `, +${bloatDelta} ms loaded RTT` : ''}) — mild bufferbloat during saturation.`
      );
    } else {
      insights.push(
        `Low responsiveness under load (${rpm} RPM${bloatDelta !== null ? `, +${bloatDelta} ms bufferbloat` : ''}) — noticeable queuing delay under heavy download/upload.`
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

  if (medianJitter > 8) {
    insights.push(`Elevated median jitter (gigue) at ${round2(medianJitter)} ms across peering routes.`);
  }

  if (insights.length === 0) {
    insights.push('Consistent, balanced peering across surveyed providers and content networks.');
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

  // +1 step for Nearest Edge L4 TCP kernel RTT baseline, +3 when speed & RPM are enabled
  const totalSteps =
    1 + baselineTargets.length + peeringTargets.length + (includeSpeedTest ? 3 : 0);

  const collectedProbes: ProbeResult[] = [];
  let completedSteps = 0;

  let localBaselineMs: number | null = null;
  let closestTargetName: string | null = null;
  let l4MinRttMs: number | null = null;
  let edgeColo: string | null = null;
  let connectionType: ConnectionType | null = null;
  let downloadMbps: number | null = null;
  let uploadMbps: number | null = null;
  let speedProvider: string | null = null;
  let rpm: number | null = null;
  let rpmRating: RpmRating | null = null;
  let loadedRttMedianMs: number | null = null;
  let loadedRttP95Ms: number | null = null;
  let appleRttMs: number | null = null;

  const emit = (phase: LiveRunProgress['phase'], currentLabel: string) => {
    onProgress?.({
      phase,
      currentLabel,
      completedSteps,
      totalSteps,
      localBaselineMs,
      closestTargetName,
      l4MinRttMs,
      edgeColo,
      connectionType,
      probes: [...collectedProbes],
      downloadMbps,
      uploadMbps,
      speedProvider,
      rpm,
      rpmRating,
      loadedRttMedianMs,
      loadedRttP95Ms,
      appleRttMs,
    });
  };

  // Phase 1a: Nearest Cloudflare Anycast PoP Layer-4 TCP/QUIC min_rtt (no browser/HTTP inflation)
  emit('baseline', `Measuring L4 TCP RTT to nearest Anycast edge (< ${WIRED_THRESHOLD_MS} ms wired check)...`);
  const edgeBase = await probeNearestEdgeL4(signal);
  l4MinRttMs = edgeBase.l4MinRttMs;
  edgeColo = edgeBase.edgeColo;
  completedSteps++;

  // Phase 1b: Local Anycast Baseline (1.1.1.1 & 8.8.8.8)
  for (const target of baselineTargets) {
    emit('baseline', `Checking local service ${target.name} (< ${WIRED_THRESHOLD_MS} ms wired test)...`);
    const res = await probeTarget(
      target,
      { warmups: 2, samples: 6, spacingMs: 80, timeoutMs: 3500 },
      signal
    );
    collectedProbes.push(res);
    completedSteps++;
    emit('baseline', `${target.name}: ${res.minMs !== null ? `${res.minMs} ms min` : 'timeout'}`);
  }

  const cfProbe = collectedProbes.find((p) => p.targetId === 'cf-1111');
  const googleProbe = collectedProbes.find((p) => p.targetId === 'google-8888');
  const raw1111Ms = cfProbe?.minMs ?? null;
  const ping8888Ms = googleProbe?.minMs ?? null;
  // Prefer L4 kernel TCP min_rtt when lower (eliminates +3 to +5 ms browser JS/IPC overhead)
  const ping1111Ms =
    l4MinRttMs !== null && raw1111Ms !== null
      ? round2(Math.min(l4MinRttMs, raw1111Ms))
      : l4MinRttMs ?? raw1111Ms;

  const evaluateClosestBaseline = () => {
    const candidates: Array<{ name: string; ms: number }> = [];
    if (l4MinRttMs !== null && l4MinRttMs > 0) {
      candidates.push({
        name: edgeColo ? `Cloudflare Edge ${edgeColo} (L4 TCP)` : 'Cloudflare Edge (L4 TCP)',
        ms: l4MinRttMs,
      });
    }
    if (edgeBase.wireMinRttMs !== null && edgeBase.wireMinRttMs > 0) {
      candidates.push({
        name: edgeColo ? `Nearest Edge ${edgeColo} (Wire HTTP)` : 'Nearest Edge (Wire HTTP)',
        ms: edgeBase.wireMinRttMs,
      });
    }
    if (raw1111Ms !== null && raw1111Ms > 0) {
      candidates.push({ name: 'Cloudflare 1.1.1.1', ms: raw1111Ms });
    }
    if (ping8888Ms !== null && ping8888Ms > 0) {
      candidates.push({ name: 'Google 8.8.8.8', ms: ping8888Ms });
    }

    // Also include the closest local/Anycast/same-country peering endpoints probed in Phase 2
    const userCC = (clientCountryCode || '').toUpperCase();
    for (const p of collectedProbes) {
      if (p.category === 'baseline' || p.status === 'failed' || p.minMs === null || p.minMs <= 0) {
        continue;
      }
      const isLocalOrSameCountry =
        p.countryCode === 'CDN' ||
        p.countryCode === 'APP' ||
        p.countryCode === 'ANY' ||
        (userCC.length === 2 && p.countryCode.toUpperCase() === userCC);
      if (isLocalOrSameCountry) {
        candidates.push({ name: p.targetName, ms: p.minMs });
      }
    }

    if (candidates.length === 0) {
      localBaselineMs = 99.9;
      closestTargetName = 'No local endpoint responded';
    } else {
      candidates.sort((a, b) => a.ms - b.ms);
      localBaselineMs = round2(candidates[0].ms);
      closestTargetName = candidates[0].name;
    }
    connectionType = localBaselineMs < WIRED_THRESHOLD_MS ? 'wired' : 'wireless';
  };

  evaluateClosestBaseline();

  emit(
    'peering',
    connectionType === 'wired'
      ? `Classified as Wired via ${closestTargetName} (${localBaselineMs} ms < ${WIRED_THRESHOLD_MS} ms)`
      : `Classified as Wireless / Non-Wired via ${closestTargetName} (${localBaselineMs} ms ≥ ${WIRED_THRESHOLD_MS} ms)`
  );

  // Phase 2: Multi-Country & Content Peering Matrix (polite concurrency = 2)
  const samplesPerTarget = runMode === 'scheduled' ? 4 : 5;
  for (let i = 0; i < peeringTargets.length; i += 2) {
    const batch = peeringTargets.slice(i, i + 2);
    emit('peering', `Probing peering: ${batch.map((b) => b.name).join(' & ')}...`);

    const batchResults = await Promise.all(
      batch.map((target) =>
        probeTarget(
          target,
          { warmups: 1, samples: samplesPerTarget, spacingMs: 105, timeoutMs: 4000 },
          signal
        )
      )
    );

    collectedProbes.push(...batchResults);
    completedSteps += batchResults.length;

    const appleProbe = collectedProbes.find((p) => p.targetId === 'apple-mensura');
    if (appleProbe?.medianMs !== null && appleProbe?.medianMs !== undefined) {
      appleRttMs = appleProbe.medianMs;
    }

    // Re-check closest local/same-country endpoint as targets complete
    evaluateClosestBaseline();

    emit('peering', `Completed ${batch.map((b) => b.name).join(', ')}`);

    if (i + 2 < peeringTargets.length) {
      await sleep(120, signal);
    }
  }

  // Phase 3 & 4: Parallel Download, Parallel Upload, and Apple-Style Responsiveness Under Load (RPM)
  if (includeSpeedTest) {
    emit('speed-down', 'Measuring multi-stream download speed...');
    const down = await runDownloadTest(runMode, signal);
    downloadMbps = down.mbps;
    speedProvider = down.provider;
    completedSteps++;

    emit('speed-up', 'Measuring multi-stream upload speed...');
    uploadMbps = await runUploadTest(runMode, downloadMbps, signal);
    completedSteps++;

    emit('responsiveness', 'Measuring Apple-style responsiveness under load (RPM & bufferbloat)...');
    const resp = await runResponsivenessUnderLoad(runMode, downloadMbps, signal);
    rpm = resp.rpm;
    rpmRating = resp.rpmRating;
    loadedRttMedianMs = resp.loadedRttMedianMs;
    loadedRttP95Ms = resp.loadedRttP95Ms;
    completedSteps++;
  }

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

  const finalBaselineMs = localBaselineMs ?? 99.9;
  const finalConnType: ConnectionType = connectionType ?? 'wireless';
  const finalClosestName = closestTargetName ?? 'Local Baseline';

  const { score, grade, insights } = scorePeeringQuality(
    collectedProbes,
    clientCountryCode,
    rpm,
    loadedRttMedianMs,
    finalBaselineMs
  );

  emit('complete', 'Measurement complete.');

  return {
    localBaselineMs: finalBaselineMs,
    closestTargetName: finalClosestName,
    l4MinRttMs,
    edgeColo,
    connectionType: finalConnType,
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
    rpm,
    rpmRating,
    loadedRttMedianMs,
    loadedRttP95Ms,
    appleRttMs,
    probes: collectedProbes,
    insights,
  };
}
