const BASE_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS source_labels (
    ip_hash TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS test_runs (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    hour_utc INTEGER NOT NULL,
    ip_hash TEXT NOT NULL,
    ip_masked TEXT NOT NULL,
    location_label TEXT,
    asn INTEGER,
    isp_name TEXT NOT NULL,
    city TEXT NOT NULL,
    region TEXT NOT NULL,
    country TEXT NOT NULL,
    country_code TEXT NOT NULL,
    cf_colo TEXT NOT NULL,
    connection_type TEXT NOT NULL CHECK (connection_type IN ('wired', 'wireless')),
    local_baseline_ms REAL NOT NULL,
    ping_1111_ms REAL,
    ping_8888_ms REAL,
    avg_peering_ms REAL,
    median_peering_ms REAL,
    avg_jitter_ms REAL,
    packet_loss_pct REAL NOT NULL DEFAULT 0,
    peering_score INTEGER NOT NULL,
    peering_grade TEXT NOT NULL,
    download_mbps REAL,
    upload_mbps REAL,
    speed_provider TEXT,
    rpm INTEGER,
    rpm_rating TEXT,
    loaded_rtt_median_ms REAL,
    loaded_rtt_p95_ms REAL,
    apple_rtt_ms REAL,
    run_mode TEXT NOT NULL CHECK (run_mode IN ('manual', 'scheduled')),
    probe_count INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS probe_results (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id TEXT NOT NULL,
    target_id TEXT NOT NULL,
    target_name TEXT NOT NULL,
    provider TEXT NOT NULL,
    country_code TEXT NOT NULL,
    region_label TEXT NOT NULL,
    category TEXT NOT NULL,
    min_ms REAL,
    median_ms REAL,
    avg_ms REAL,
    p95_ms REAL,
    max_ms REAL,
    jitter_ms REAL,
    loss_pct REAL NOT NULL DEFAULT 0,
    samples INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK (status IN ('ok', 'degraded', 'failed')),
    FOREIGN KEY (run_id) REFERENCES test_runs(id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS idx_runs_created_at ON test_runs(created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_runs_conn_type ON test_runs(connection_type, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_runs_ip_hash ON test_runs(ip_hash, connection_type, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_runs_isp ON test_runs(isp_name, connection_type)`,
  `CREATE INDEX IF NOT EXISTS idx_probes_run_id ON probe_results(run_id)`,
  `CREATE INDEX IF NOT EXISTS idx_probes_target_id ON probe_results(target_id)`,
];

const EXTRA_COLUMNS: Array<{ name: string; sql: string }> = [
  { name: 'rpm', sql: 'ALTER TABLE test_runs ADD COLUMN rpm INTEGER' },
  { name: 'rpm_rating', sql: 'ALTER TABLE test_runs ADD COLUMN rpm_rating TEXT' },
  { name: 'loaded_rtt_median_ms', sql: 'ALTER TABLE test_runs ADD COLUMN loaded_rtt_median_ms REAL' },
  { name: 'loaded_rtt_p95_ms', sql: 'ALTER TABLE test_runs ADD COLUMN loaded_rtt_p95_ms REAL' },
  { name: 'apple_rtt_ms', sql: 'ALTER TABLE test_runs ADD COLUMN apple_rtt_ms REAL' },
];

let schemaInitialized = false;

export async function ensureSchema(db: D1Database): Promise<void> {
  if (schemaInitialized) return;
  await db.batch(BASE_SCHEMA_STATEMENTS.map((sql) => db.prepare(sql)));

  // Safely migrate existing production D1 tables that predate 0002_responsiveness.sql
  const pragmaRes = await db.prepare('PRAGMA table_info(test_runs)').all<{ name: string }>();
  const existingCols = new Set((pragmaRes.results ?? []).map((c) => c.name));
  const missingAlters = EXTRA_COLUMNS.filter((col) => !existingCols.has(col.name));
  if (missingAlters.length > 0) {
    for (const col of missingAlters) {
      try {
        await db.prepare(col.sql).run();
      } catch {
        // Ignore if concurrently added by another isolate
      }
    }
  }

  schemaInitialized = true;
}
