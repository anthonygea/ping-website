import { ensureSchema } from '../_lib/db';
import {
  DAILY_RUN_LIMIT,
  MIN_RUN_COOLDOWN_SECONDS,
  extractCoarseLocation,
  getClientIp,
  hashIpSource,
  jsonResponse,
  maskIpAddress,
} from '../_lib/network';
import type { ClientNetworkContext, Env } from '../_lib/types';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const clientIp = getClientIp(request);
  const ipHash = await hashIpSource(clientIp, env.IP_HASH_SALT);
  const ipMasked = maskIpAddress(clientIp);
  const geo = extractCoarseLocation(request, clientIp);

  let locationLabel: string | null = null;
  let runsLast24h = 0;
  let cooldownSecondsRemaining = 0;
  let storageMode: 'd1' | 'unconfigured' = 'unconfigured';

  if (env.DB) {
    storageMode = 'd1';
    try {
      await ensureSchema(env.DB);

      const labelRow = await env.DB.prepare(
        'SELECT label FROM source_labels WHERE ip_hash = ?'
      )
        .bind(ipHash)
        .first<{ label: string }>();

      if (labelRow?.label) {
        locationLabel = labelRow.label;
      }

      const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const statsRow = await env.DB.prepare(
        `SELECT COUNT(*) AS run_count, MAX(created_at) AS last_run_at
         FROM test_runs
         WHERE ip_hash = ? AND created_at >= ?`
      )
        .bind(ipHash, sinceIso)
        .first<{ run_count: number; last_run_at: string | null }>();

      runsLast24h = Number(statsRow?.run_count ?? 0);
      if (statsRow?.last_run_at) {
        const elapsedSeconds = (Date.now() - Date.parse(statsRow.last_run_at)) / 1000;
        if (elapsedSeconds < MIN_RUN_COOLDOWN_SECONDS) {
          cooldownSecondsRemaining = Math.ceil(MIN_RUN_COOLDOWN_SECONDS - elapsedSeconds);
        }
      }
    } catch (err) {
      console.error('Error querying D1 in /api/context:', err);
    }
  }

  const payload: ClientNetworkContext = {
    ipHash,
    ipMasked,
    asn: geo.asn,
    ispName: geo.ispName,
    city: geo.city,
    region: geo.region,
    country: geo.country,
    countryCode: geo.countryCode,
    cfColo: geo.cfColo,
    timezone: geo.timezone,
    isLocalDev: geo.isLocalDev,
    locationLabel,
    runsLast24h,
    dailyLimit: DAILY_RUN_LIMIT,
    cooldownSecondsRemaining,
    storageMode,
  };

  return jsonResponse(payload);
};
