import { ensureSchema } from '../_lib/db';
import { jsonResponse } from '../_lib/network';
import type { Env } from '../_lib/types';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  if (!env.DB) {
    return jsonResponse({
      storageMode: 'unconfigured',
      connectionType: 'wired',
      days: 30,
      splitCounts: { wired: 0, wireless: 0 },
      bySource: [],
      byIsp: [],
      byHour: [],
      timeOfDayRuns: [],
      peeringMatrix: [],
    });
  }

  await ensureSchema(env.DB);

  const url = new URL(request.url);
  const rawConn = url.searchParams.get('connectionType');
  const connectionType = rawConn === 'wireless' ? 'wireless' : 'wired';
  const daysRaw = Number(url.searchParams.get('days') ?? '30');
  const days = Math.min(365, Math.max(1, Number.isFinite(daysRaw) ? Math.trunc(daysRaw) : 30));
  const sinceIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

  // Total counts per split so UI displays wired vs wireless sample counts clearly
  const splitRows = await env.DB.prepare(
    `SELECT connection_type, COUNT(*) AS cnt
     FROM test_runs
     WHERE created_at >= ?
     GROUP BY connection_type`
  )
    .bind(sinceIso)
    .all<{ connection_type: string; cnt: number }>();

  const splitCounts = { wired: 0, wireless: 0 };
  for (const row of splitRows.results ?? []) {
    if (row.connection_type === 'wired') splitCounts.wired = Number(row.cnt);
    if (row.connection_type === 'wireless') splitCounts.wireless = Number(row.cnt);
  }

  // 1. Comparison grouped by IP source (includes RPM, loaded RTT, and Apple RTT)
  const bySourceRows = await env.DB.prepare(
    `SELECT
       ip_hash AS ipHash,
       MAX(ip_masked) AS ipMasked,
       MAX(location_label) AS locationLabel,
       MAX(asn) AS asn,
       MAX(isp_name) AS ispName,
       MAX(city) AS city,
       MAX(region) AS region,
       MAX(country) AS country,
       MAX(country_code) AS countryCode,
       MAX(cf_colo) AS cfColo,
       COUNT(*) AS runCount,
       ROUND(AVG(local_baseline_ms), 2) AS avgLocalBaselineMs,
       ROUND(AVG(avg_peering_ms), 2) AS avgPeeringMs,
       ROUND(AVG(avg_jitter_ms), 2) AS avgJitterMs,
       ROUND(AVG(peering_score), 1) AS avgPeeringScore,
       ROUND(AVG(download_mbps), 1) AS avgDownloadMbps,
       ROUND(AVG(upload_mbps), 1) AS avgUploadMbps,
       ROUND(AVG(rpm), 0) AS avgRpm,
       ROUND(AVG(loaded_rtt_median_ms), 2) AS avgLoadedRttMs,
       ROUND(AVG(loaded_rtt_p95_ms), 2) AS avgLoadedRttP95Ms,
       ROUND(AVG(apple_rtt_ms), 2) AS avgAppleRttMs,
       ROUND(AVG(packet_loss_pct), 2) AS avgLossPct,
       MAX(created_at) AS lastRunAt
     FROM test_runs
     WHERE connection_type = ? AND created_at >= ?
     GROUP BY ip_hash
     ORDER BY runCount DESC, lastRunAt DESC
     LIMIT 60`
  )
    .bind(connectionType, sinceIso)
    .all();

  // 2. Comparison grouped by ISP / ASN
  const byIspRows = await env.DB.prepare(
    `SELECT
       isp_name AS ispName,
       MAX(asn) AS asn,
       COUNT(DISTINCT ip_hash) AS sourceCount,
       COUNT(*) AS runCount,
       ROUND(AVG(local_baseline_ms), 2) AS avgLocalBaselineMs,
       ROUND(AVG(avg_peering_ms), 2) AS avgPeeringMs,
       ROUND(AVG(avg_jitter_ms), 2) AS avgJitterMs,
       ROUND(AVG(peering_score), 1) AS avgPeeringScore,
       ROUND(AVG(download_mbps), 1) AS avgDownloadMbps,
       ROUND(AVG(upload_mbps), 1) AS avgUploadMbps,
       ROUND(AVG(rpm), 0) AS avgRpm,
       ROUND(AVG(loaded_rtt_median_ms), 2) AS avgLoadedRttMs,
       ROUND(AVG(packet_loss_pct), 2) AS avgLossPct
     FROM test_runs
     WHERE connection_type = ? AND created_at >= ?
     GROUP BY isp_name
     ORDER BY avgPeeringScore DESC, runCount DESC
     LIMIT 30`
  )
    .bind(connectionType, sinceIso)
    .all();

  // 3. 24-hour UTC aggregated trend (latency, jitter, download, upload, RPM)
  const byHourRows = await env.DB.prepare(
    `SELECT
       hour_utc AS hourUtc,
       COUNT(*) AS runCount,
       ROUND(AVG(local_baseline_ms), 2) AS avgLocalBaselineMs,
       ROUND(AVG(avg_peering_ms), 2) AS avgPeeringMs,
       ROUND(AVG(avg_jitter_ms), 2) AS avgJitterMs,
       ROUND(AVG(peering_score), 1) AS avgPeeringScore,
       ROUND(AVG(download_mbps), 1) AS avgDownloadMbps,
       ROUND(AVG(upload_mbps), 1) AS avgUploadMbps,
       ROUND(AVG(rpm), 0) AS avgRpm,
       ROUND(AVG(loaded_rtt_median_ms), 2) AS avgLoadedRttMs
     FROM test_runs
     WHERE connection_type = ? AND created_at >= ?
     GROUP BY hour_utc
     ORDER BY hour_utc ASC`
  )
    .bind(connectionType, sinceIso)
    .all();

  // 4. Individual time-of-day data points per IP source (for multi-line comparison charts,
  //    p5/median percentiles, and all-day vs 19-23h evening congestion breakdown)
  const timeOfDayRows = await env.DB.prepare(
    `SELECT
       id,
       created_at AS createdAt,
       hour_utc AS hourUtc,
       ip_hash AS ipHash,
       location_label AS locationLabel,
       isp_name AS ispName,
       city,
       country_code AS countryCode,
       local_baseline_ms AS localBaselineMs,
       ping_1111_ms AS ping1111Ms,
       ping_8888_ms AS ping8888Ms,
       avg_peering_ms AS avgPeeringMs,
       avg_jitter_ms AS avgJitterMs,
       packet_loss_pct AS packetLossPct,
       download_mbps AS downloadMbps,
       upload_mbps AS uploadMbps,
       rpm,
       loaded_rtt_median_ms AS loadedRttMedianMs,
       loaded_rtt_p95_ms AS loadedRttP95Ms,
       apple_rtt_ms AS appleRttMs
     FROM test_runs
     WHERE connection_type = ? AND created_at >= ?
     ORDER BY created_at DESC
     LIMIT 600`
  )
    .bind(connectionType, sinceIso)
    .all();

  // 5. Per-IP-Source x Target Provider Peering Matrix (all-day + 19-23h UTC evening peak)
  const matrixRows = await env.DB.prepare(
    `SELECT
       r.ip_hash AS ipHash,
       MAX(r.isp_name) AS ispName,
       MAX(r.city) AS city,
       MAX(r.country_code) AS sourceCountryCode,
       MAX(r.location_label) AS locationLabel,
       p.target_id AS targetId,
       MAX(p.target_name) AS targetName,
       MAX(p.provider) AS provider,
       MAX(p.country_code) AS targetCountryCode,
       MAX(p.region_label) AS regionLabel,
       COUNT(*) AS samplesCount,
       ROUND(AVG(p.median_ms), 2) AS avgMedianMs,
       ROUND(AVG(p.min_ms), 2) AS avgMinMs,
       ROUND(AVG(p.p95_ms), 2) AS avgP95Ms,
       ROUND(AVG(p.jitter_ms), 2) AS avgJitterMs,
       ROUND(AVG(p.loss_pct), 2) AS avgLossPct,
       ROUND(AVG(CASE WHEN r.hour_utc >= 18 AND r.hour_utc <= 22 THEN p.median_ms END), 2) AS eveningMedianMs
     FROM probe_results p
     INNER JOIN test_runs r ON r.id = p.run_id
     WHERE r.connection_type = ? AND r.created_at >= ? AND p.status != 'failed'
     GROUP BY r.ip_hash, p.target_id
     ORDER BY p.country_code ASC, p.provider ASC`
  )
    .bind(connectionType, sinceIso)
    .all();

  return jsonResponse({
    storageMode: 'd1',
    connectionType,
    days,
    splitCounts,
    bySource: bySourceRows.results ?? [],
    byIsp: byIspRows.results ?? [],
    byHour: byHourRows.results ?? [],
    timeOfDayRuns: timeOfDayRows.results ?? [],
    peeringMatrix: matrixRows.results ?? [],
  });
};
