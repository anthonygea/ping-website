# PeerScope — Browser ISP Peering, Latency & Speed Monitor

PeerScope measures **ISP peering quality, ping, jitter (*gigue*), and speed** directly from the user's local web browser across multiple independent, high-capacity providers in main countries, while using **Cloudflare Pages + Pages Functions + Cloudflare D1** strictly for hosting, ISP/ASN + non-precise geolocation lookup, and recording/comparing results across locations.

## Key Features

- **Direct Browser-to-Provider Peering Tests:** Probes 14+ high-capacity regional endpoints across **Amazon AWS, Scaleway, OVHcloud, Hetzner, Fastly, Google, and Cloudflare** spanning France, Germany, UK, Netherlands, Ireland, US East, US West, Japan, and Singapore.
- **Automatic Wired vs. Wireless Split (`< 5 ms` Rule):** Measures warm HTTP/2–HTTP/3 latency to local Anycast services (`1.1.1.1` and `8.8.8.8`) first. If the best local ping is **< 5.0 ms**, the run is classified as **Wired**; otherwise **Wireless / Non-Wired**. All comparison views strictly separate the two.
- **Polite Multi-Times-A-Day Browser Scheduler:** Runs automatically while the tab stays open (every 2h, 3h, 4h, or 6h) with ±8% randomized anti-burst jitter, concurrency caps, automatic per-target circuit-breaker backoff, and a 24-hour budget cap to avoid triggering target rate limits or bans.
- **Privacy-Safe IP Source, ISP (ASN) & Coarse Location:** Uses Cloudflare's `request.cf` metadata (`asn`, `asOrganization`, `city`, `region`, `country`, `colo`) with no external GeoIP API keys. Raw client IPs are hashed (`SHA-256`) to group runs per IP source and masked (`82.64.*.*`) for display.
- **Cross-Location & ISP Comparison:** Compare recorded IP sources side-by-side in a Provider × Location peering matrix, inspect ISP/ASN aggregates, track 24-hour evening peak congestion, and export history as CSV or JSON.

## Local Development (with Real Local D1 SQLite)

```bash
npm install
npm run db:migrate:local
npm run dev:cf
```

This builds the Vite app and starts `wrangler pages dev` with a local Miniflare D1 database and full `/api/*` Pages Functions support.

## Deploying to Cloudflare Pages + D1

### Option A — Cloudflare Dashboard (Recommended, works out of the box)
1. Connect **`anthonygea/ping-website`** in **Workers & Pages → Create → Pages → Connect to Git** (Build command: `npm run build`, Build output directory: `dist`).
2. Create a D1 database in **Storage & Databases → D1 SQL Database** (e.g., `ping-website-db`).
3. In your Pages project, go to **Settings → Bindings → Add → D1 database**, set **Variable name** to `DB`, and select your database.
4. Redeploy. The database schema initializes automatically on the first request (see `functions/_lib/db.ts` and `migrations/0001_init.sql`).

> Note: `wrangler.toml` intentionally omits `pages_build_output_dir` so Cloudflare Pages uses your Dashboard bindings instead of the local development placeholder UUID.

### Option B — Wrangler CLI (Config-as-code)
1. Create your database: `npx wrangler d1 create ping-website-db`
2. In `wrangler.toml`, replace `local-dev-placeholder` with your real `database_id` UUID and add `pages_build_output_dir = "dist"`.
3. Apply migrations & deploy:
   ```bash
   npm run db:migrate:remote
   npm run deploy
   ```
