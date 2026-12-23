import { ensureSchema } from '../_lib/db';
import {
  DAILY_RUN_LIMIT,
  MIN_RUN_COOLDOWN_SECONDS,
  classifyConnection,
  extractCoarseLocation,
  getClientIp,
  hashIpSource,
  jsonResponse,
  maskIpAddress,
} from '../_lib/network';
import type { Env, IncomingProbeResult, IncomingTestRun } from '../_lib/types';

function clampNumber(value: unknown, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(max, Math.max(min, Math.round(value * 100) / 100));
}

function sanitizeString(value: unknown, fallback: string, maxLen = 64): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, maxLen) : fallback;
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  if (!env.DB) {
    return jsonResponse({ runs: [], storageMode: 'unconfigured' });
  }

  await ensureSchema(env.DB);

  const url = new URL(request.url);
  const connectionType = url.searchParams.get('connectionType');
  const ipHash = url.searchParams.get('ipHash');
  const isp = url.searchParams.get('isp');
  const limitRaw = Number(url.searchParams.get('limit') ?? '50');
  const limit = Math.min(150, Math.max(1, Number.isFinite(limitRaw) ? Math.trunc(limitRaw) : 50));

  const conditions: string[] = [];
  const bindings: unknown[] = [];

  if (connectionType === 'wired' || connectionType === 'wireless') {
    conditions.push('connection_type = ?');
    bindings.push(connectionType);
  }
  if (ipHash && ipHash.trim()) {
    conditions.push('ip_hash = ?');
    bindings.push(ipHash.trim());
  }
  if (isp && isp.trim()) {
    conditions.push('isp_name = ?');
    bindings.push(isp.trim());
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const runsResult = await env.DB.prepare(
    `SELECT * FROM test_runs ${whereClause} ORDER BY created_at DESC LIMIT ?`
  )
    .bind(...bindings, limit)
    .all<Record<string, unknown>>();

  const runs = runsResult.results ?? [];
  if (runs.length === 0) {
    return jsonResponse({ runs: [], storageMode: 'd1' });
  }

  const runIds = runs.map((r) => String(r.id));
  const placeholders = runIds.map(() => '?').join(', ');
  const probesResult = await env.DB.prepare(
    `SELECT * FROM probe_results WHERE run_id IN (${placeholders}) ORDER BY id ASC`
  )
    .bind(...runIds)
    .all<Record<string, unknown>>();

  const probesByRun = new Map<string, Record<string, unknown>[]>();
  for (const probe of probesResult.results ?? []) {
    const key = String(probe.run_id);
    const list = probesByRun.get(key) ?? [];
    list.push({
      targetId: probe.target_id,
      targetName: probe.target_name,
      provider: probe.provider,
      countryCode: probe.country_code,
      regionLabel: probe.region_label,
      category: probe.category,
      minMs: probe.min_ms,
      medianMs: probe.median_ms,
      avgMs: probe.avg_ms,
      p95Ms: probe.p95_ms,
      maxMs: probe.max_ms,
      jitterMs: probe.jitter_ms,
      lossPct: probe.loss_pct,
      samples: probe.samples,
      status: probe.status,
    });
    probesByRun.set(key, list);
  }

  const formattedRuns = runs.map((r) => ({
    id: r.id,
    createdAt: r.created_at,
    hourUtc: r.hour_utc,
    ipHash: r.ip_hash,
    ipMasked: r.ip_masked,
    locationLabel: r.location_label,
    asn: r.asn,
    ispName: r.isp_name,
    city: r.city,
    region: r.region,
    country: r.country,
    countryCode: r.country_code,
    cfColo: r.cf_colo,
    connectionType: r.connection_type,
    localBaselineMs: r.local_baseline_ms,
    ping1111Ms: r.ping_1111_ms,
    ping8888Ms: r.ping_8888_ms,
    avgPeeringMs: r.avg_peering_ms,
    medianPeeringMs: r.median_peering_ms,
    avgJitterMs: r.avg_jitter_ms,
    packetLossPct: r.packet_loss_pct,
    peeringScore: r.peering_score,
    peeringGrade: r.peering_grade,
    downloadMbps: r.download_mbps,
    uploadMbps: r.upload_mbps,
    speedProvider: r.speed_provider,
    rpm: r.rpm ?? null,
    rpmRating: r.rpm_rating ?? null,
    loadedRttMedianMs: r.loaded_rtt_median_ms ?? null,
    loadedRttP95Ms: r.loaded_rtt_p95_ms ?? null,
    appleRttMs: r.apple_rtt_ms ?? null,
    runMode: r.run_mode,
    probeCount: r.probe_count,
    probes: probesByRun.get(String(r.id)) ?? [],
  }));

  return jsonResponse({ runs: formattedRuns, storageMode: 'd1' });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!env.DB) {
    return jsonResponse({ error: 'D1 database binding "DB" is not configured.' }, 503);
  }

  let payload: IncomingTestRun;
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON payload.' }, 400);
  }

  const localBaselineMs = clampNumber(payload.localBaselineMs, 0.1, 10000);
  if (localBaselineMs === null) {
    return jsonResponse({ error: 'localBaselineMs is required and must be a valid positive number.' }, 400);
  }

  await ensureSchema(env.DB);

  const clientIp = getClientIp(request);
  const ipHash = await hashIpSource(clientIp, env.IP_HASH_SALT);
  const ipMasked = maskIpAddress(clientIp);
  const geo = extractCoarseLocation(request, clientIp);

  // Enforce polite anti-abuse cooldown & daily quota per IP source
  const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const quotaRow = await env.DB.prepare(
    `SELECT COUNT(*) AS run_count, MAX(created_at) AS last_run_at
     FROM test_runs
     WHERE ip_hash = ? AND created_at >= ?`
  )
    .bind(ipHash, sinceIso)
    .first<{ run_count: number; last_run_at: string | null }>();

  const runsLast24h = Number(quotaRow?.run_count ?? 0);
  if (runsLast24h >= DAILY_RUN_LIMIT) {
    return jsonResponse(
      {
        error: `Daily recording limit (${DAILY_RUN_LIMIT} runs/24h per IP source) reached to protect target services.`,
        code: 'DAILY_LIMIT_REACHED',
      },
      429
    );
  }

  if (quotaRow?.last_run_at) {
    const elapsedSeconds = (Date.now() - Date.parse(quotaRow.last_run_at)) / 1000;
    if (elapsedSeconds < MIN_RUN_COOLDOWN_SECONDS) {
      const waitSeconds = Math.ceil(MIN_RUN_COOLDOWN_SECONDS - elapsedSeconds);
      return jsonResponse(
        {
          error: `Please wait ${waitSeconds}s before recording another run.`,
          code: 'COOLDOWN_ACTIVE',
          retryAfterSeconds: waitSeconds,
        },
        429
      );
    }
  }

  // Strictly derive wired vs wireless from the < 5ms local service baseline rule
  const connectionType = classifyConnection(localBaselineMs);
  const runId = crypto.randomUUID();
  const nowDate = new Date();
  const createdAt = nowDate.toISOString();
  const hourUtc = nowDate.getUTCHours();

  // Check existing source label or incoming label
  let locationLabel: string | null = null;
  if (typeof payload.locationLabel === 'string' && payload.locationLabel.trim().length > 0) {
    locationLabel = payload.locationLabel.trim().slice(0, 48);
  } else {
    const existingLabel = await env.DB.prepare(
      'SELECT label FROM source_labels WHERE ip_hash = ?'
    )
      .bind(ipHash)
      .first<{ label: string }>();
    if (existingLabel?.label) {
      locationLabel = existingLabel.label;
    }
  }

  const probes: IncomingProbeResult[] = Array.isArray(payload.probes)
    ? payload.probes.slice(0, 32)
    : [];

  const peeringScore = Math.trunc(clampNumber(payload.peeringScore, 0, 100) ?? 0);
  const peeringGrade = sanitizeString(payload.peeringGrade, 'N/A', 4);
  const runMode = payload.runMode === 'scheduled' ? 'scheduled' : 'manual';

  const rpmVal = clampNumber(payload.rpm, 0, 100000);
  const rpm = rpmVal !== null ? Math.round(rpmVal) : null;
  const rpmRating =
    payload.rpmRating === 'High' || payload.rpmRating === 'Medium' || payload.rpmRating === 'Low'
      ? payload.rpmRating
      : rpm !== null
        ? rpm >= 1000
          ? 'High'
          : rpm >= 200
            ? 'Medium'
            : 'Low'
        : null;

  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO test_runs (
        id, created_at, hour_utc, ip_hash, ip_masked, location_label,
        asn, isp_name, city, region, country, country_code, cf_colo,
        connection_type, local_baseline_ms, ping_1111_ms, ping_8888_ms,
        avg_peering_ms, median_peering_ms, avg_jitter_ms, packet_loss_pct,
        peering_score, peering_grade, download_mbps, upload_mbps,
        speed_provider, rpm, rpm_rating, loaded_rtt_median_ms,
        loaded_rtt_p95_ms, apple_rtt_ms, run_mode, probe_count
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      runId,
      createdAt,
      hourUtc,
      ipHash,
      ipMasked,
      locationLabel,
      geo.asn,
      geo.ispName,
      geo.city,
      geo.region,
      geo.country,
      geo.countryCode,
      geo.cfColo,
      connectionType,
      localBaselineMs,
      clampNumber(payload.ping1111Ms, 0, 10000),
      clampNumber(payload.ping8888Ms, 0, 10000),
      clampNumber(payload.avgPeeringMs, 0, 10000),
      clampNumber(payload.medianPeeringMs, 0, 10000),
      clampNumber(payload.avgJitterMs, 0, 5000),
      clampNumber(payload.packetLossPct, 0, 100) ?? 0,
      peeringScore,
      peeringGrade,
      clampNumber(payload.downloadMbps, 0, 100000),
      clampNumber(payload.uploadMbps, 0, 100000),
      payload.speedProvider ? sanitizeString(payload.speedProvider, 'Edge', 48) : null,
      rpm,
      rpmRating,
      clampNumber(payload.loadedRttMedianMs, 0, 10000),
      clampNumber(payload.loadedRttP95Ms, 0, 10000),
      clampNumber(payload.appleRttMs, 0, 10000),
      runMode,
      probes.length
    ),
  ];

  for (const p of probes) {
    const status = p.status === 'ok' || p.status === 'degraded' || p.status === 'failed' ? p.status : 'failed';
    statements.push(
      env.DB.prepare(
        `INSERT INTO probe_results (
          run_id, target_id, target_name, provider, country_code, region_label,
          category, min_ms, median_ms, avg_ms, p95_ms, max_ms, jitter_ms,
          loss_pct, samples, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        runId,
        sanitizeString(p.targetId, 'unknown', 48),
        sanitizeString(p.targetName, 'Unknown Target', 64),
        sanitizeString(p.provider, 'Unknown', 48),
        sanitizeString(p.countryCode, 'XX', 8),
        sanitizeString(p.regionLabel, 'Global', 48),
        sanitizeString(p.category, 'peering', 24),
        clampNumber(p.minMs, 0, 10000),
        clampNumber(p.medianMs, 0, 10000),
        clampNumber(p.avgMs, 0, 10000),
        clampNumber(p.p95Ms, 0, 10000),
        clampNumber(p.maxMs, 0, 10000),
        clampNumber(p.jitterMs, 0, 5000),
        clampNumber(p.lossPct, 0, 100) ?? 0,
        Math.trunc(clampNumber(p.samples, 0, 100) ?? 0),
        status
      )
    );
  }

  await env.DB.batch(statements);

  return jsonResponse(
    {
      id: runId,
      createdAt,
      connectionType,
      ipHash,
      ipMasked,
      runsLast24h: runsLast24h + 1,
      dailyLimit: DAILY_RUN_LIMIT,
    },
    201
  );
};
