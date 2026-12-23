import { useState } from 'react';
import { PEERING_TARGETS, WIRED_THRESHOLD_MS } from '../config/targets';
import type { CompletedMeasurement } from '../engine/probeEngine';
import { MAX_AUTO_RUNS_PER_24H, formatCountdown } from '../engine/scheduler';
import type {
  ClientNetworkContext,
  LiveRunProgress,
  ProbeResult,
  SchedulerConfig,
} from '../types/telemetry';

interface LiveMonitorViewProps {
  context: ClientNetworkContext | null;
  isRunning: boolean;
  progress: LiveRunProgress;
  latestResult: CompletedMeasurement | null;
  lastSavedStatus: { savedTo: 'd1' | 'local'; warning?: string } | null;
  selectedTargetIds: string[];
  onToggleTarget: (id: string) => void;
  includeSpeedManual: boolean;
  onToggleIncludeSpeedManual: (value: boolean) => void;
  onRunNow: () => void;
  onCancelRun: () => void;
  schedulerConfig: SchedulerConfig;
  onUpdateScheduler: (next: SchedulerConfig) => void;
  nextScheduledAt: number | null;
  nowMs: number;
  autoRunsToday: number;
  wakeLockActive: boolean;
}

function getLatencyColor(ms: number | null): string {
  if (ms === null) return '#b42318';
  if (ms < 20) return '#0b6e4f';
  if (ms < 55) return '#1b6b85';
  if (ms < 130) return '#9a5108';
  return '#b42318';
}

function getGradeBadgeClass(grade: string): string {
  if (grade === 'A+' || grade === 'A') return 'badge-good';
  if (grade === 'B') return 'badge-fair';
  if (grade === 'C') return 'badge-warn';
  return 'badge-bad';
}

export function LiveMonitorView({
  context,
  isRunning,
  progress,
  latestResult,
  lastSavedStatus,
  selectedTargetIds,
  onToggleTarget,
  includeSpeedManual,
  onToggleIncludeSpeedManual,
  onRunNow,
  onCancelRun,
  schedulerConfig,
  onUpdateScheduler,
  nextScheduledAt,
  nowMs,
  autoRunsToday,
  wakeLockActive,
}: LiveMonitorViewProps) {
  const [showTargetPicker, setShowTargetPicker] = useState(false);

  const probesToDisplay: ProbeResult[] =
    isRunning && progress.probes.length > 0
      ? progress.probes
      : latestResult?.probes ?? [];

  const cfBaseline = probesToDisplay.find((p) => p.targetId === 'cf-1111');
  const googleBaseline = probesToDisplay.find((p) => p.targetId === 'google-8888');
  const activeBaselineMs = isRunning ? progress.localBaselineMs : latestResult?.localBaselineMs ?? null;
  const activeConnType = isRunning ? progress.connectionType : latestResult?.connectionType ?? null;

  const progressPct =
    progress.totalSteps > 0
      ? Math.min(100, Math.round((progress.completedSteps / progress.totalSteps) * 100))
      : 0;

  const peeringTargetsOnly = PEERING_TARGETS.filter((t) => t.category !== 'baseline');
  const maxDisplayedMs = Math.max(
    100,
    ...probesToDisplay.map((p) => p.p95Ms ?? p.medianMs ?? 0)
  );

  return (
    <>
      {lastSavedStatus?.warning ? (
        <div className="notice-bar notice-warn" role="status">
          <span>{lastSavedStatus.warning}</span>
        </div>
      ) : null}

      {context?.storageMode === 'local-fallback' ? (
        <div className="notice-bar notice-info" role="status">
          <span>
            Running in local browser storage mode. Deploy to Cloudflare Pages with a D1 binding (`DB`) to record &amp; compare real client IPs, ISPs, and locations globally.
          </span>
        </div>
      ) : null}

      {/* Top Control Deck: Manual Probe + Polite Auto-Monitor */}
      <section className="control-deck" aria-label="Test controls and automated scheduler">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Browser Peering &amp; Speed Probe</h2>
              <p className="panel-subtitle">
                Tests directly from your browser to {selectedTargetIds.length} high-capacity regional providers + 1.1.1.1 &amp; 8.8.8.8 baseline.
              </p>
            </div>
            {lastSavedStatus ? (
              <span className="badge badge-neutral">
                {lastSavedStatus.savedTo === 'd1' ? 'Saved to Cloudflare D1' : 'Saved locally'}
              </span>
            ) : null}
          </div>

          <div className="run-actions-row">
            {isRunning ? (
              <button
                id="cancel-test-btn"
                type="button"
                className="btn btn-danger"
                onClick={onCancelRun}
              >
                Stop Current Test
              </button>
            ) : (
              <button
                id="run-test-btn"
                type="button"
                className="btn btn-primary"
                onClick={onRunNow}
              >
                Run Peering &amp; Speed Test
              </button>
            )}

            <label className="checkbox-inline">
              <input
                id="toggle-manual-speed"
                type="checkbox"
                checked={includeSpeedManual}
                disabled={isRunning}
                onChange={(e) => onToggleIncludeSpeedManual(e.target.checked)}
              />
              Include download &amp; upload speed
            </label>

            <button
              id="toggle-target-picker-btn"
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowTargetPicker((v) => !v)}
            >
              {showTargetPicker ? 'Hide Targets' : `Select Targets (${selectedTargetIds.length})`}
            </button>
          </div>

          {showTargetPicker ? (
            <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border-hairline)' }}>
              <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginBottom: 8 }}>
                Toggle regional peering providers (1.1.1.1 &amp; 8.8.8.8 baseline always run first):
              </div>
              <div className="target-chips">
                {peeringTargetsOnly.map((t) => {
                  const selected = selectedTargetIds.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      className={`target-chip ${selected ? 'selected' : ''}`}
                      onClick={() => onToggleTarget(t.id)}
                      disabled={isRunning}
                    >
                      {t.countryCode} · {t.name}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {isRunning || progress.phase === 'error' ? (
            <div className="progress-wrap" role="status" aria-live="polite">
              <div className="progress-meta">
                <span>{progress.errorMessage ?? progress.currentLabel}</span>
                <span className="mono">
                  {progress.completedSteps}/{progress.totalSteps} ({progressPct}%)
                </span>
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${progressPct}%` }} />
              </div>
            </div>
          ) : null}

          {/* Local Service Wired/Wireless Classification Breakdown */}
          <div className="baseline-grid">
            <div className="baseline-cell">
              <div className="baseline-cell-label">Cloudflare 1.1.1.1</div>
              <div className="baseline-cell-value mono">
                {cfBaseline?.minMs !== null && cfBaseline?.minMs !== undefined
                  ? `${cfBaseline.minMs} ms`
                  : '--'}
              </div>
              <div className="baseline-cell-note mono">
                {cfBaseline?.medianMs !== null && cfBaseline?.medianMs !== undefined
                  ? `med ${cfBaseline.medianMs} ms · jitter ${cfBaseline.jitterMs ?? 0} ms`
                  : 'Warm HTTP/2 RTT'}
              </div>
            </div>

            <div className="baseline-cell">
              <div className="baseline-cell-label">Google 8.8.8.8</div>
              <div className="baseline-cell-value mono">
                {googleBaseline?.minMs !== null && googleBaseline?.minMs !== undefined
                  ? `${googleBaseline.minMs} ms`
                  : '--'}
              </div>
              <div className="baseline-cell-note mono">
                {googleBaseline?.medianMs !== null && googleBaseline?.medianMs !== undefined
                  ? `med ${googleBaseline.medianMs} ms · jitter ${googleBaseline.jitterMs ?? 0} ms`
                  : 'Warm DoH HTTPS RTT'}
              </div>
            </div>

            <div className="baseline-cell">
              <div className="baseline-cell-label">Split Classification Rule</div>
              <div className="baseline-cell-value" style={{ fontSize: 15 }}>
                {activeConnType ? (
                  <span className={`badge ${activeConnType === 'wired' ? 'badge-wired' : 'badge-wireless'}`}>
                    {activeConnType === 'wired' ? 'Wired (Ethernet)' : 'Wireless / Non-Wired'}
                  </span>
                ) : (
                  <span style={{ color: 'var(--ink-muted)' }}>Pending baseline</span>
                )}
              </div>
              <div className="baseline-cell-note mono">
                Best local: {activeBaselineMs !== null ? `${activeBaselineMs} ms` : '--'} (threshold &lt;{' '}
                {WIRED_THRESHOLD_MS} ms)
              </div>
            </div>
          </div>
        </div>

        {/* Polite Automated Multi-Times-A-Day Scheduler */}
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Polite Daily Auto-Monitor</h2>
              <p className="panel-subtitle">
                Runs automatically while this tab stays open, using low cadence &amp; randomized jitter to avoid bans.
              </p>
            </div>
            <span className={`badge ${schedulerConfig.enabled ? 'badge-good' : 'badge-neutral'}`}>
              {schedulerConfig.enabled ? 'Active' : 'Paused'}
            </span>
          </div>

          <div className="scheduler-controls">
            <div className="scheduler-row">
              <label
                className="switch-toggle"
                onClick={() =>
                  onUpdateScheduler({ ...schedulerConfig, enabled: !schedulerConfig.enabled })
                }
              >
                <span className={`switch-track ${schedulerConfig.enabled ? 'on' : ''}`}>
                  <span className="switch-thumb" />
                </span>
                <span>{schedulerConfig.enabled ? 'Scheduled monitoring enabled' : 'Enable automated testing'}</span>
              </label>

              <span className="mono" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                {autoRunsToday} / {MAX_AUTO_RUNS_PER_24H} auto runs (24h)
              </span>
            </div>

            <div className="scheduler-row">
              <span style={{ fontSize: 12.5, color: 'var(--ink-secondary)', fontWeight: 600 }}>
                Interval (~runs/day)
              </span>
              <div className="cadence-pills" role="group" aria-label="Test frequency">
                {([2, 3, 4, 6] as const).map((hrs) => (
                  <button
                    key={hrs}
                    type="button"
                    className={`cadence-pill ${schedulerConfig.intervalHours === hrs ? 'active' : ''}`}
                    onClick={() => onUpdateScheduler({ ...schedulerConfig, intervalHours: hrs })}
                  >
                    {hrs}h ({Math.round(24 / hrs)}/d)
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
              <label className="checkbox-inline">
                <input
                  type="checkbox"
                  checked={schedulerConfig.includeSpeedTest}
                  onChange={(e) =>
                    onUpdateScheduler({ ...schedulerConfig, includeSpeedTest: e.target.checked })
                  }
                />
                Light speed check (2 MB cap)
              </label>
              <label className="checkbox-inline">
                <input
                  type="checkbox"
                  checked={schedulerConfig.keepAwake}
                  onChange={(e) =>
                    onUpdateScheduler({ ...schedulerConfig, keepAwake: e.target.checked })
                  }
                />
                Keep screen awake {wakeLockActive ? '(locked)' : ''}
              </label>
            </div>

            <div className="scheduler-status-line">
              <span style={{ color: 'var(--ink-secondary)' }}>
                {schedulerConfig.enabled
                  ? 'Next scheduled probe (±8% anti-burst jitter):'
                  : 'Anti-ban guardrails: max 12 auto runs/day, concurrency 2, auto backoff.'}
              </span>
              {schedulerConfig.enabled ? (
                <strong className="mono">{formatCountdown(nextScheduledAt, nowMs)}</strong>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      {/* Headline KPI Strip */}
      <section className="kpi-strip" aria-label="Latest measurement summary">
        <div className="kpi-card">
          <div className="kpi-label">Peering Quality</div>
          <div className="kpi-value-row">
            <span className="kpi-value mono">
              {latestResult ? `${latestResult.peeringScore}` : '--'}
            </span>
            <span className="kpi-unit">/ 100</span>
            {latestResult ? (
              <span className={`badge ${getGradeBadgeClass(latestResult.peeringGrade)}`}>
                Grade {latestResult.peeringGrade}
              </span>
            ) : null}
          </div>
          <div className="kpi-sub">
            {latestResult
              ? `Packet/probe loss: ${latestResult.packetLossPct}%`
              : 'Across surveyed EU, US & APAC networks'}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Peering Latency &amp; Jitter (Gigue)</div>
          <div className="kpi-value-row">
            <span className="kpi-value mono">
              {latestResult?.avgPeeringMs !== null && latestResult?.avgPeeringMs !== undefined
                ? latestResult.avgPeeringMs
                : '--'}
            </span>
            <span className="kpi-unit">ms avg</span>
          </div>
          <div className="kpi-sub mono">
            Jitter (gigue): {latestResult?.avgJitterMs ?? '--'} ms · Median: {latestResult?.medianPeeringMs ?? '--'} ms
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Download Throughput</div>
          <div className="kpi-value-row">
            <span className="kpi-value mono">
              {latestResult?.downloadMbps !== null && latestResult?.downloadMbps !== undefined
                ? latestResult.downloadMbps
                : '--'}
            </span>
            <span className="kpi-unit">Mbps</span>
          </div>
          <div className="kpi-sub">
            {latestResult?.speedProvider ? `Via ${latestResult.speedProvider}` : 'Unthrottled multi-stream edge'}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Upload Throughput</div>
          <div className="kpi-value-row">
            <span className="kpi-value mono">
              {latestResult?.uploadMbps !== null && latestResult?.uploadMbps !== undefined
                ? latestResult.uploadMbps
                : '--'}
            </span>
            <span className="kpi-unit">Mbps</span>
          </div>
          <div className="kpi-sub">
            {latestResult
              ? `${latestResult.probes.filter((p) => p.status !== 'failed').length}/${latestResult.probes.length} endpoints healthy`
              : 'Incompressible HTTPS payload'}
          </div>
        </div>
      </section>

      {/* Multi-Provider Multi-Country Peering Table */}
      <section className="panel" aria-label="Peering breakdown by provider and country">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Multi-Country Peering Matrix (Direct From Your Browser)</h2>
            <p className="panel-subtitle">
              Warm HTTP/2–HTTP/3 round-trip times, jitter (gigue), and p95 spikes across independent cloud &amp; transit networks.
            </p>
          </div>
          <span className="badge badge-neutral mono">
            {probesToDisplay.length} / {2 + selectedTargetIds.length} probes
          </span>
        </div>

        {probesToDisplay.length === 0 ? (
          <div className="empty-state">
            <h3>Ready to probe your ISP&apos;s peering routes</h3>
            <p>
              Click <strong>Run Peering &amp; Speed Test</strong> above to measure 1.1.1.1 / 8.8.8.8 wired classification,
              multi-country peering across 7 providers, and unthrottled throughput.
            </p>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Target &amp; Country</th>
                  <th>Provider / Transit</th>
                  <th className="num">Min</th>
                  <th className="num">Median</th>
                  <th className="num">P95</th>
                  <th className="num">Jitter (Gigue)</th>
                  <th className="num">Loss</th>
                  <th className="latency-bar-cell">Relative RTT</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {probesToDisplay.map((p) => {
                  const barWidth =
                    p.medianMs !== null
                      ? Math.max(4, Math.min(100, (p.medianMs / maxDisplayedMs) * 100))
                      : 0;
                  return (
                    <tr key={p.targetId}>
                      <td>
                        <span className="country-tag">{p.countryCode}</span>
                        <strong>{p.targetName}</strong>
                        <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>{p.regionLabel}</div>
                      </td>
                      <td>{p.provider}</td>
                      <td className="num mono">{p.minMs !== null ? `${p.minMs} ms` : '--'}</td>
                      <td className="num mono" style={{ fontWeight: 600 }}>
                        {p.medianMs !== null ? `${p.medianMs} ms` : '--'}
                      </td>
                      <td className="num mono">{p.p95Ms !== null ? `${p.p95Ms} ms` : '--'}</td>
                      <td className="num mono">{p.jitterMs !== null ? `${p.jitterMs} ms` : '--'}</td>
                      <td className="num mono">{p.lossPct}%</td>
                      <td className="latency-bar-cell">
                        <div className="latency-bar-track">
                          <div
                            className="latency-bar-fill"
                            style={{
                              width: `${barWidth}%`,
                              backgroundColor: getLatencyColor(p.medianMs),
                            }}
                          />
                        </div>
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            p.status === 'ok'
                              ? 'badge-good'
                              : p.status === 'degraded'
                                ? 'badge-warn'
                                : 'badge-bad'
                          }`}
                        >
                          {p.status}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {latestResult && latestResult.insights.length > 0 ? (
          <div className="insights-list">
            <div style={{ fontSize: 11.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--ink-muted)' }}>
              Peering Analysis
            </div>
            {latestResult.insights.map((msg, idx) => (
              <div key={idx} className="insight-item">
                <span className="insight-dot" />
                <span>{msg}</span>
              </div>
            ))}
          </div>
        ) : null}
      </section>
    </>
  );
}
