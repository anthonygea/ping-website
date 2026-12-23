import { Fragment, useState } from 'react';
import type { ConnectionType, TestRunSummary } from '../types/telemetry';

interface HistoryViewProps {
  runs: TestRunSummary[];
  loading: boolean;
  filterConnection: ConnectionType | 'all';
  onChangeFilterConnection: (val: ConnectionType | 'all') => void;
  onRefresh: () => void;
}

function downloadFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function formatDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function HistoryView({
  runs,
  loading,
  filterConnection,
  onChangeFilterConnection,
  onRefresh,
}: HistoryViewProps) {
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);

  const exportCsv = () => {
    const header = [
      'id',
      'created_at',
      'connection_type',
      'local_baseline_ms',
      'ping_1111_ms',
      'ping_8888_ms',
      'ip_hash',
      'ip_masked',
      'location_label',
      'isp_name',
      'asn',
      'city',
      'region',
      'country_code',
      'avg_peering_ms',
      'avg_jitter_ms',
      'packet_loss_pct',
      'peering_score',
      'peering_grade',
      'download_mbps',
      'upload_mbps',
      'rpm',
      'rpm_rating',
      'loaded_rtt_median_ms',
      'loaded_rtt_p95_ms',
      'apple_rtt_ms',
      'run_mode',
    ];
    const rows = runs.map((r) =>
      [
        r.id,
        r.createdAt,
        r.connectionType,
        r.localBaselineMs,
        r.ping1111Ms ?? '',
        r.ping8888Ms ?? '',
        r.ipHash,
        r.ipMasked,
        r.locationLabel ?? '',
        r.ispName,
        r.asn ?? '',
        r.city,
        r.region,
        r.countryCode,
        r.avgPeeringMs ?? '',
        r.avgJitterMs ?? '',
        r.packetLossPct,
        r.peeringScore,
        r.peeringGrade,
        r.downloadMbps ?? '',
        r.uploadMbps ?? '',
        r.rpm ?? '',
        r.rpmRating ?? '',
        r.loadedRttMedianMs ?? '',
        r.loadedRttP95Ms ?? '',
        r.appleRttMs ?? '',
        r.runMode,
      ]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(',')
    );
    downloadFile(
      `peerscope-runs-${new Date().toISOString().slice(0, 10)}.csv`,
      [header.join(','), ...rows].join('\n'),
      'text/csv;charset=utf-8'
    );
  };

  const exportJson = () => {
    downloadFile(
      `peerscope-runs-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(runs, null, 2),
      'application/json;charset=utf-8'
    );
  };

  return (
    <section className="panel" aria-label="Recorded measurement history">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Recorded Measurement History</h2>
          <p className="panel-subtitle">
            Click any row to inspect the full multi-provider peering, Apple RPM, and loaded RTT breakdown.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div className="cadence-pills" role="group" aria-label="Filter by connection type">
            {(['all', 'wired', 'wireless'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                className={`cadence-pill ${filterConnection === mode ? 'active' : ''}`}
                onClick={() => onChangeFilterConnection(mode)}
              >
                {mode === 'all' ? 'All' : mode === 'wired' ? 'Wired (< 5 ms)' : 'Wireless (≥ 5 ms)'}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={runs.length === 0}
            onClick={exportCsv}
          >
            Export CSV
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={runs.length === 0}
            onClick={exportJson}
          >
            Export JSON
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={loading}
            onClick={onRefresh}
          >
            {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      {runs.length === 0 ? (
        <div className="empty-state">
          <h3>No recorded runs found</h3>
          <p>Run a manual or scheduled test in Live Probe &amp; Monitor to start logging results.</p>
        </div>
      ) : (
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>Link Split</th>
                <th>Location &amp; ISP</th>
                <th className="num">Base</th>
                <th className="num">Peering</th>
                <th className="num">RPM</th>
                <th className="num">Score</th>
                <th className="num">Down / Up</th>
                <th>Mode</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => {
                const isExpanded = expandedRunId === run.id;
                return (
                  <Fragment key={run.id}>
                    <tr
                      onClick={() => setExpandedRunId(isExpanded ? null : run.id)}
                      style={{ cursor: 'pointer' }}
                    >
                      <td className="mono">{formatDateTime(run.createdAt)}</td>
                      <td>
                        <span
                          className={`badge ${run.connectionType === 'wired' ? 'badge-wired' : 'badge-wireless'}`}
                        >
                          {run.connectionType === 'wired' ? 'Wired' : 'Wireless'}
                        </span>
                      </td>
                      <td>
                        <strong>{run.locationLabel ?? `${run.city}, ${run.countryCode}`}</strong>
                        <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                          {run.ispName} {run.asn ? `· AS${run.asn}` : ''} ·{' '}
                          <span className="mono">{run.ipMasked}</span>
                        </div>
                      </td>
                      <td className="num mono">{run.localBaselineMs} ms</td>
                      <td className="num mono">
                        {run.avgPeeringMs ?? '--'} ms
                        <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                          ±{run.avgJitterMs ?? '--'} ms
                        </div>
                      </td>
                      <td className="num mono" style={{ fontWeight: 600 }}>
                        {run.rpm !== null && run.rpm !== undefined ? `${run.rpm}` : '--'}
                        {run.loadedRttMedianMs !== null && run.loadedRttMedianMs !== undefined ? (
                          <div style={{ fontSize: 11, color: 'var(--ink-muted)', fontWeight: 400 }}>
                            {run.loadedRttMedianMs} ms load
                          </div>
                        ) : null}
                      </td>
                      <td className="num mono" style={{ fontWeight: 700 }}>
                        {run.peeringScore} ({run.peeringGrade})
                      </td>
                      <td className="num mono">
                        {run.downloadMbps !== null ? `${run.downloadMbps}` : '--'} /{' '}
                        {run.uploadMbps !== null ? `${run.uploadMbps}` : '--'} Mbps
                      </td>
                      <td>
                        <span className="badge badge-neutral">{run.runMode}</span>
                      </td>
                    </tr>

                    {isExpanded ? (
                      <tr>
                        <td colSpan={9} style={{ background: 'var(--bg-subtle)', padding: '14px 16px' }}>
                          <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8, color: 'var(--ink-secondary)' }}>
                            Per-Target Breakdown ({run.probes.length} endpoints · Source {run.ipHash}
                            {run.rpm ? ` · Apple RPM ${run.rpm} (${run.rpmRating ?? ''}), Loaded RTT ${run.loadedRttMedianMs ?? '--'}/${run.loadedRttP95Ms ?? '--'} ms` : ''})
                          </div>
                          <div className="table-scroll">
                            <table className="data-table">
                              <thead>
                                <tr>
                                  <th>Target</th>
                                  <th>Provider</th>
                                  <th className="num">Min</th>
                                  <th className="num">Median</th>
                                  <th className="num">P95</th>
                                  <th className="num">Jitter</th>
                                  <th className="num">Loss</th>
                                  <th>Status</th>
                                </tr>
                              </thead>
                              <tbody>
                                {run.probes.map((p) => (
                                  <tr key={`${run.id}-${p.targetId}`}>
                                    <td>
                                      <span className="country-tag">{p.countryCode}</span>
                                      {p.targetName}
                                    </td>
                                    <td>{p.provider}</td>
                                    <td className="num mono">{p.minMs ?? '--'} ms</td>
                                    <td className="num mono">{p.medianMs ?? '--'} ms</td>
                                    <td className="num mono">{p.p95Ms ?? '--'} ms</td>
                                    <td className="num mono">{p.jitterMs ?? '--'} ms</td>
                                    <td className="num mono">{p.lossPct}%</td>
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
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
