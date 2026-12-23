-- Migration 0002: Add Apple networkQuality-style Responsiveness under load (RPM),
-- loaded RTT (median & p95), and Apple CDN idle RTT metrics to test_runs.

ALTER TABLE test_runs ADD COLUMN rpm INTEGER;
ALTER TABLE test_runs ADD COLUMN rpm_rating TEXT;
ALTER TABLE test_runs ADD COLUMN loaded_rtt_median_ms REAL;
ALTER TABLE test_runs ADD COLUMN loaded_rtt_p95_ms REAL;
ALTER TABLE test_runs ADD COLUMN apple_rtt_ms REAL;
