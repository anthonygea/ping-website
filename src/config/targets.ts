import type { PeeringTarget } from '../types/telemetry';

export const WIRED_THRESHOLD_MS = 5.0;

/**
 * Curated high-capacity, unthrottled HTTPS endpoints across major independent
 * providers and main countries.
 *
 * - Baseline targets (1.1.1.1 & 8.8.8.8) determine the Wired (< 5 ms) vs
 *   Wireless (>= 5 ms) split.
 * - Regional targets span 7 independent transit/cloud providers across
 *   France, Germany, UK, Netherlands, Ireland, US East, US West, Japan, and
 *   Singapore so browser tests expose true ISP peering quality & asymmetry.
 */
export const PEERING_TARGETS: PeeringTarget[] = [
  // Local Anycast Baseline (Wired < 5 ms classification)
  {
    id: 'cf-1111',
    name: 'Cloudflare 1.1.1.1',
    provider: 'Cloudflare',
    countryCode: 'ANY',
    countryName: 'Local Anycast',
    regionLabel: 'Nearest IXP / PoP',
    category: 'baseline',
    url: 'https://1.1.1.1/cdn-cgi/trace',
    cors: false,
    capacityNote: 'Anycast 100G+ Tier-1 edge, tiny trace response',
    expectedMs: { EU: 5, NA: 6, AP: 8, OTHER: 15 },
  },
  {
    id: 'google-8888',
    name: 'Google 8.8.8.8',
    provider: 'Google',
    countryCode: 'ANY',
    countryName: 'Local Anycast',
    regionLabel: 'Nearest Google Edge',
    category: 'baseline',
    url: 'https://8.8.8.8/resolve?name=a.root-servers.net&type=A',
    cors: true,
    cacheBustParam: 'random_padding',
    capacityNote: 'Anycast Public DNS HTTPS endpoint, CORS-enabled',
    expectedMs: { EU: 6, NA: 7, AP: 10, OTHER: 18 },
  },

  // France (Major independent providers to expose local peering asymmetry)
  {
    id: 'aws-fr-par',
    name: 'AWS Paris',
    provider: 'Amazon AWS',
    countryCode: 'FR',
    countryName: 'France',
    regionLabel: 'Paris (eu-west-3)',
    category: 'europe',
    url: 'https://dynamodb.eu-west-3.amazonaws.com/ping',
    cors: false,
    capacityNote: 'AWS regional health ping endpoint (multi-Tbps backbone)',
    expectedMs: { EU: 16, NA: 95, AP: 225, OTHER: 140 },
  },
  {
    id: 'scw-fr-par',
    name: 'Scaleway Paris',
    provider: 'Scaleway / Iliad',
    countryCode: 'FR',
    countryName: 'France',
    regionLabel: 'Paris (fr-par)',
    category: 'europe',
    url: 'https://s3.fr-par.scw.cloud/',
    cors: false,
    capacityNote: 'Iliad/Scaleway Object Storage gateway in Paris',
    expectedMs: { EU: 18, NA: 98, AP: 230, OTHER: 145 },
  },
  {
    id: 'ovh-fr',
    name: 'OVHcloud France',
    provider: 'OVHcloud',
    countryCode: 'FR',
    countryName: 'France',
    regionLabel: 'Gravelines / Roubaix',
    category: 'europe',
    url: 'https://proof.ovh.net/',
    cors: false,
    capacityNote: 'OVHcloud official network speed/peering proof cluster',
    expectedMs: { EU: 20, NA: 100, AP: 235, OTHER: 145 },
  },

  // Germany
  {
    id: 'aws-de-fra',
    name: 'AWS Frankfurt',
    provider: 'Amazon AWS',
    countryCode: 'DE',
    countryName: 'Germany',
    regionLabel: 'Frankfurt (eu-central-1)',
    category: 'europe',
    url: 'https://dynamodb.eu-central-1.amazonaws.com/ping',
    cors: false,
    capacityNote: 'DE-CIX adjacent AWS regional ping endpoint',
    expectedMs: { EU: 22, NA: 105, AP: 215, OTHER: 145 },
  },
  {
    id: 'hetzner-de-fsn',
    name: 'Hetzner Germany',
    provider: 'Hetzner',
    countryCode: 'DE',
    countryName: 'Germany',
    regionLabel: 'Germany (Hetzner AS24940)',
    category: 'europe',
    url: 'https://www.hetzner.com/favicon.ico',
    cors: false,
    capacityNote: 'Hetzner AS24940 German backbone HTTP/2 endpoint',
    expectedMs: { EU: 26, NA: 110, AP: 225, OTHER: 150 },
  },

  // United Kingdom & Netherlands & Ireland
  {
    id: 'aws-gb-lon',
    name: 'AWS London',
    provider: 'Amazon AWS',
    countryCode: 'GB',
    countryName: 'United Kingdom',
    regionLabel: 'London (eu-west-2)',
    category: 'europe',
    url: 'https://dynamodb.eu-west-2.amazonaws.com/ping',
    cors: false,
    capacityNote: 'LINX adjacent AWS London ping endpoint',
    expectedMs: { EU: 20, NA: 85, AP: 230, OTHER: 140 },
  },
  {
    id: 'scw-nl-ams',
    name: 'Scaleway Amsterdam',
    provider: 'Scaleway / Iliad',
    countryCode: 'NL',
    countryName: 'Netherlands',
    regionLabel: 'Amsterdam (nl-ams)',
    category: 'europe',
    url: 'https://s3.nl-ams.scw.cloud/',
    cors: false,
    capacityNote: 'AMS-IX adjacent Scaleway gateway',
    expectedMs: { EU: 22, NA: 96, AP: 225, OTHER: 145 },
  },
  {
    id: 'aws-ie-dub',
    name: 'AWS Dublin',
    provider: 'Amazon AWS',
    countryCode: 'IE',
    countryName: 'Ireland',
    regionLabel: 'Dublin (eu-west-1)',
    category: 'europe',
    url: 'https://dynamodb.eu-west-1.amazonaws.com/ping',
    cors: false,
    capacityNote: 'AWS Ireland regional endpoint (transatlantic gateway)',
    expectedMs: { EU: 28, NA: 80, AP: 240, OTHER: 145 },
  },

  // Independent Global CDNs (transit peering contrast)
  {
    id: 'fastly-cdn',
    name: 'Fastly Edge',
    provider: 'Fastly',
    countryCode: 'CDN',
    countryName: 'Global CDN',
    regionLabel: 'Fastly Anycast PoP',
    category: 'cdn',
    url: 'https://fastly.jsdelivr.net/gh/jquery/jquery@3.7.1/LICENSE.txt',
    cors: true,
    capacityNote: 'Fastly dedicated CDN PoP (independent transit from CF/Google)',
    expectedMs: { EU: 14, NA: 16, AP: 20, OTHER: 35 },
  },
  {
    id: 'google-edge',
    name: 'Google GStatic',
    provider: 'Google',
    countryCode: 'CDN',
    countryName: 'Global CDN',
    regionLabel: 'Google Edge (204)',
    category: 'cdn',
    url: 'https://www.gstatic.com/generate_204',
    cors: false,
    capacityNote: 'Zero-byte HTTP 204 connectivity probe on Google edge',
    expectedMs: { EU: 12, NA: 14, AP: 18, OTHER: 30 },
  },

  // Americas (Transatlantic peering & Tier-1 transit quality)
  {
    id: 'aws-us-east',
    name: 'AWS US East',
    provider: 'Amazon AWS',
    countryCode: 'US',
    countryName: 'United States',
    regionLabel: 'N. Virginia (us-east-1)',
    category: 'americas',
    url: 'https://dynamodb.us-east-1.amazonaws.com/ping',
    cors: false,
    capacityNote: 'Ashburn Equinix/AWS US-East peering benchmark',
    expectedMs: { EU: 92, NA: 28, AP: 185, OTHER: 130 },
  },
  {
    id: 'aws-us-west',
    name: 'AWS US West',
    provider: 'Amazon AWS',
    countryCode: 'US',
    countryName: 'United States',
    regionLabel: 'N. California (us-west-1)',
    category: 'americas',
    url: 'https://dynamodb.us-west-1.amazonaws.com/ping',
    cors: false,
    capacityNote: 'US West Coast long-haul transit benchmark',
    expectedMs: { EU: 155, NA: 45, AP: 130, OTHER: 165 },
  },

  // Asia-Pacific (Intercontinental routing quality)
  {
    id: 'aws-jp-tyo',
    name: 'AWS Tokyo',
    provider: 'Amazon AWS',
    countryCode: 'JP',
    countryName: 'Japan',
    regionLabel: 'Tokyo (ap-northeast-1)',
    category: 'apac',
    url: 'https://dynamodb.ap-northeast-1.amazonaws.com/ping',
    cors: false,
    capacityNote: 'East Asia routing & submarine cable benchmark',
    expectedMs: { EU: 235, NA: 135, AP: 35, OTHER: 190 },
  },
  {
    id: 'aws-sg-sin',
    name: 'AWS Singapore',
    provider: 'Amazon AWS',
    countryCode: 'SG',
    countryName: 'Singapore',
    regionLabel: 'Singapore (ap-southeast-1)',
    category: 'apac',
    url: 'https://dynamodb.ap-southeast-1.amazonaws.com/ping',
    cors: false,
    capacityNote: 'SEA submarine routing benchmark (Suez / Marseille path)',
    expectedMs: { EU: 185, NA: 195, AP: 35, OTHER: 175 },
  },
];

export const EUROPEAN_COUNTRY_CODES = new Set([
  'FR', 'DE', 'GB', 'NL', 'BE', 'CH', 'ES', 'IT', 'IE', 'SE', 'NO', 'DK', 'FI',
  'PL', 'PT', 'AT', 'CZ', 'RO', 'HU', 'GR', 'LU',
]);

export const NORTH_AMERICA_CODES = new Set(['US', 'CA', 'MX']);
export const APAC_CODES = new Set(['JP', 'SG', 'AU', 'NZ', 'KR', 'HK', 'TW', 'IN', 'MY', 'TH', 'ID', 'VN']);

export function getContinentBucket(countryCode: string): 'EU' | 'NA' | 'AP' | 'OTHER' {
  const code = (countryCode || '').toUpperCase();
  if (EUROPEAN_COUNTRY_CODES.has(code)) return 'EU';
  if (NORTH_AMERICA_CODES.has(code)) return 'NA';
  if (APAC_CODES.has(code)) return 'AP';
  return 'OTHER';
}
