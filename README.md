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

1. **Create a Cloudflare D1 database:**
   ```bash
   npx wrangler d1 create ping-website-db
   ```
2. **Update `wrangler.toml`:** Replace `local-dev-placeholder` in `database_id` with the UUID returned by Wrangler.
3. **Apply the database migration to production:**
   ```bash
   npm run db:migrate:remote
   ```
4. **Deploy to Cloudflare Pages** (either via GitHub integration in the Cloudflare Dashboard or CLI):
   - **GitHub integration:** Connect `anthonygea/ping-website` in Cloudflare Pages, set Build Command to `npm run build` and Build Output Directory to `dist`, and bind your D1 database as variable name `DB` in **Settings → Functions → D1 database bindings** (optional: add an `IP_HASH_SALT` secret environment variable).
   - **Direct CLI deploy:**
     ```bash
     npm run deploy
     ```
