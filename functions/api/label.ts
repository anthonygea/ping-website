import { ensureSchema } from '../_lib/db';
import { getClientIp, hashIpSource, jsonResponse } from '../_lib/network';
import type { Env } from '../_lib/types';

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!env.DB) {
    return jsonResponse({ error: 'D1 database binding "DB" is not configured.' }, 503);
  }

  let body: { label?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON body.' }, 400);
  }

  const rawLabel = typeof body.label === 'string' ? body.label.trim() : '';
  const cleanLabel = rawLabel.slice(0, 48);

  const clientIp = getClientIp(request);
  const ipHash = await hashIpSource(clientIp, env.IP_HASH_SALT);
  const now = new Date().toISOString();

  await ensureSchema(env.DB);

  if (cleanLabel.length === 0) {
    await env.DB.prepare('DELETE FROM source_labels WHERE ip_hash = ?').bind(ipHash).run();
    await env.DB.prepare('UPDATE test_runs SET location_label = NULL WHERE ip_hash = ?')
      .bind(ipHash)
      .run();
    return jsonResponse({ ipHash, label: null });
  }

  await env.DB.prepare(
    `INSERT INTO source_labels (ip_hash, label, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(ip_hash) DO UPDATE SET label = excluded.label, updated_at = excluded.updated_at`
  )
    .bind(ipHash, cleanLabel, now)
    .run();

  await env.DB.prepare('UPDATE test_runs SET location_label = ? WHERE ip_hash = ?')
    .bind(cleanLabel, ipHash)
    .run();

  return jsonResponse({ ipHash, label: cleanLabel });
};
