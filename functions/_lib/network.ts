import type { ConnectionType } from './types';

export const WIRED_THRESHOLD_MS = 5.0;
export const DAILY_RUN_LIMIT = 24;
export const MIN_RUN_COOLDOWN_SECONDS = 30;

const COUNTRY_NAMES: Record<string, string> = {
  FR: 'France',
  DE: 'Germany',
  GB: 'United Kingdom',
  NL: 'Netherlands',
  BE: 'Belgium',
  CH: 'Switzerland',
  ES: 'Spain',
  IT: 'Italy',
  IE: 'Ireland',
  SE: 'Sweden',
  PL: 'Poland',
  PT: 'Portugal',
  AT: 'Austria',
  US: 'United States',
  CA: 'Canada',
  JP: 'Japan',
  SG: 'Singapore',
  AU: 'Australia',
  BR: 'Brazil',
  IN: 'India',
  XX: 'Unknown',
};

export function classifyConnection(localBaselineMs: number): ConnectionType {
  return Number.isFinite(localBaselineMs) && localBaselineMs > 0 && localBaselineMs < WIRED_THRESHOLD_MS
    ? 'wired'
    : 'wireless';
}

export function getClientIp(request: Request): string {
  const cfIp = request.headers.get('CF-Connecting-IP');
  if (cfIp && cfIp.trim()) return cfIp.trim();

  const forwarded = request.headers.get('X-Forwarded-For');
  if (forwarded && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }

  return '127.0.0.1';
}

export function isLoopbackIp(ip: string): boolean {
  return (
    ip === '127.0.0.1' ||
    ip === '::1' ||
    ip === '0.0.0.0' ||
    ip.startsWith('127.') ||
    ip.startsWith('::ffff:127.')
  );
}

export function maskIpAddress(ip: string): string {
  if (isLoopbackIp(ip)) return '127.0.*.* (local)';

  if (ip.includes('.')) {
    const parts = ip.split('.');
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.*.*`;
    }
  }

  if (ip.includes(':')) {
    const parts = ip.split(':').filter((p) => p.length > 0);
    return `${parts.slice(0, 3).join(':')}::*`;
  }

  return 'masked';
}

export async function hashIpSource(ip: string, salt?: string): Promise<string> {
  const effectiveSalt = salt && salt.length > 0 ? salt : 'peerscope-ip-source-v1';
  const payload = new TextEncoder().encode(`${effectiveSalt}:${ip}`);
  const digest = await crypto.subtle.digest('SHA-256', payload);
  const bytes = Array.from(new Uint8Array(digest));
  const hex = bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
  return `src_${hex.slice(0, 14)}`;
}

export interface RawCfGeo {
  asn: number | null;
  ispName: string;
  city: string;
  region: string;
  country: string;
  countryCode: string;
  cfColo: string;
  timezone: string;
  isLocalDev: boolean;
}

export function extractCoarseLocation(request: Request, ip: string): RawCfGeo {
  const cf = (request as Request & { cf?: Record<string, unknown> }).cf ?? {};
  const isLocal = isLoopbackIp(ip);

  const countryCodeRaw = typeof cf.country === 'string' && cf.country.length === 2 ? cf.country.toUpperCase() : '';
  const countryCode = isLocal && !countryCodeRaw ? 'FR' : countryCodeRaw || 'XX';
  const country = COUNTRY_NAMES[countryCode] ?? countryCode;

  const rawAsn = typeof cf.asn === 'number' ? cf.asn : typeof cf.asn === 'string' ? Number(cf.asn) : null;
  const asn = rawAsn && Number.isFinite(rawAsn) && rawAsn > 0 ? Math.trunc(rawAsn) : null;

  const asOrg =
    typeof cf.asOrganization === 'string' && cf.asOrganization.trim().length > 0
      ? cf.asOrganization.trim()
      : isLocal
        ? 'Local Development Network'
        : 'Unknown ISP';

  const city =
    typeof cf.city === 'string' && cf.city.trim().length > 0
      ? cf.city.trim()
      : isLocal
        ? 'Localhost'
        : 'Unknown City';

  const region =
    typeof cf.region === 'string' && cf.region.trim().length > 0
      ? cf.region.trim()
      : isLocal
        ? 'Local Dev'
        : 'Unknown Region';

  const cfColo =
    typeof cf.colo === 'string' && cf.colo.trim().length > 0 ? cf.colo.trim().toUpperCase() : isLocal ? 'DEV' : 'UNK';

  const timezone =
    typeof cf.timezone === 'string' && cf.timezone.trim().length > 0 ? cf.timezone.trim() : 'UTC';

  return {
    asn,
    ispName: asOrg,
    city,
    region,
    country,
    countryCode,
    cfColo,
    timezone,
    isLocalDev: isLocal,
  };
}

export function jsonResponse(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      ...extraHeaders,
    },
  });
}
