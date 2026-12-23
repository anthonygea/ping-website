import { useMemo, useState } from 'react';
import { HourlyPeakChart } from './PeeringCharts';
import type { ComparePayload, ConnectionType, PeeringMatrixCell } from '../types/telemetry';

interface CompareViewProps {
  connectionType: ConnectionType;
  onChangeConnectionType: (type: ConnectionType) => void;
  days: number;
  onChangeDays: (days: number) => void;
  data: ComparePayload | null;
  loading: boolean;
  currentIpHash: string | null;
  onRefresh: () => void;
}

function getMatrixCellStyle(ms: number | null): { background: string; color: string } {
  if (ms === null) return { background: '#f4f3ee', color: '#707c8a' };
  if (ms < 18) return { background: '#e7f6f0', color: '#0b6e4f' };
  if (ms < 45) return { background: '#e8f4f8', color: '#1b6b85' };
  if (ms < 120) return { background: '#fcf2e3', color: '#9a5108' };
  return { background: '#fcebe9', color: '#b42318' };
}

export function CompareView({
  connectionType,
  onChangeConnectionType,
  days,
  onChangeDays,
  data,
  loading,
  currentIpHash,
  onRefresh,
}: CompareViewProps) {
  const [selectedSources, setSelectedSources] = useState<string[]>([]);

  const sources = useMemo(() => data?.bySource ?? [], [data?.bySource]);

  // Default to comparing up to the first 5 recorded IP sources if user hasn't picked a subset
  const activeSourceHashes = useMemo(() => {
    const validSelected = selectedSources.filter((h) => sources.some((s) => s.ipHash === h));
    if (validSelected.length > 0) return validSelected;
    return sources.slice(0, 5).map((s) => s.ipHash);
  }, [selectedSources, sources]);

  const toggleSource = (ipHash: string) => {
    setSelectedSources((prev) => {
      const base = prev.length > 0 ? prev : activeSourceHashes;
      if (base.includes(ipHash)) {
        return base.filter((x) => x !== ipHash);
      }
      return [...base, ipHash].slice(0, 8);
    });
  };

  // Build lookup for Provider x IP Source matrix
  const { matrixTargets, cellMap, activeSourceObjects } = useMemo(() => {
    const targetList: { targetId: string; targetName: string; provider: string; countryCode: string; regionLabel: string }[] = [];
    const seenTargets = new Set<string>();
    const map = new Map<string, PeeringMatrixCell>();

    for (const cell of data?.peeringMatrix ?? []) {
      if (!activeSourceHashes.includes(cell.ipHash)) continue;
      map.set(`${cell.targetId}::${cell.ipHash}`, cell);
      if (!seenTargets.has(cell.targetId)) {
        seenTargets.add(cell.targetId);
        targetList.push({
          targetId: cell.targetId,
          targetName: cell.targetName,
          provider: cell.provider,
          countryCode: cell.targetCountryCode,
          regionLabel: cell.regionLabel,
        });
      }
    }

    const srcObjs = activeSourceHashes
      .map((h) => sources.find((s) => s.ipHash === h))
      .filter((s): s is NonNullable<typeof s> => Boolean(s));

    return { matrixTargets: targetList, cellMap: map, activeSourceObjects: srcObjs };
  }, [data?.peeringMatrix, activeSourceHashes, sources]);

  return (
    <>
      {/* Strict Wired vs Wireless Split Control */}
      <section className="panel" aria-label="Connection split and timeframe controls">
        <div className="split-banner">
          <div>
            <h2 className="panel-title">Location &amp; ISP Comparison (Strictly Split by Link Type)</h2>
            <p className="panel-subtitle">
              Wired (&lt; 5 ms to 1.1.1.1 / 8.8.8.8) and Wireless (≥ 5 ms) measurements are strictly separated so Wi-Fi jitter never pollutes Ethernet peering benchmarks.
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div className="split-switcher" role="tablist" aria-label="Split comparison by connection type">
              <button
                id="split-wired-btn"
                type="button"
                role="tab"
                aria-selected={connectionType === 'wired'}
                className={`split-btn ${connectionType === 'wired' ? 'active-wired' : ''}`}
                onClick={() => onChangeConnectionType('wired')}
              >
                Wired (&lt; 5 ms)
                <span className="split-count">{data?.splitCounts.wired ?? 0}</span>
              </button>
              <button
                id="split-wireless-btn"
                type="button"
                role="tab"
                aria-selected={connectionType === 'wireless'}
                className={`split-btn ${connectionType === 'wireless' ? 'active-wireless' : ''}`}
                onClick={() => onChangeConnectionType('wireless')}
              >
                Wireless / Non-Wired (≥ 5 ms)
                <span className="split-count">{data?.splitCounts.wireless ?? 0}</span>
              </button>
            </div>

            <div className="cadence-pills" aria-label="Time window">
              {[7, 30, 90].map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`cadence-pill ${days === d ? 'active' : ''}`}
                  onClick={() => onChangeDays(d)}
                >
                  {d}d
                </button>
              ))}
            </div>

            <button
              id="refresh-compare-btn"
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={loading}
              onClick={onRefresh}
            >
              {loading ? 'Loading...' : 'Refresh'}
            </button>
          </div>
        </div>
      </section>

      {/* Recorded IP Sources / Locations Table */}
      <section className="panel" aria-label="Comparison by IP source and location">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Recorded IP Sources &amp; Locations ({connectionType === 'wired' ? 'Wired' : 'Wireless'})</h2>
            <p className="panel-subtitle">
              Select up to 8 IP sources below to compare their peering latency side-by-side across every destination provider.
            </p>
          </div>
          <span className="badge badge-neutral mono">{sources.length} IP sources</span>
        </div>

        {sources.length === 0 ? (
          <div className="empty-state">
            <h3>No {connectionType} measurements in the last {days} days</h3>
            <p>
              Run a probe from the Live Probe tab or switch to the{' '}
              <strong>{connectionType === 'wired' ? 'Wireless' : 'Wired'}</strong> split to view existing runs.
            </p>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: 34 }}>Cmp</th>
                  <th>Location / IP Source</th>
                  <th>ISP &amp; ASN</th>
                  <th className="num">Runs</th>
                  <th className="num">Local Ping</th>
                  <th className="num">Avg Peering</th>
                  <th className="num">Jitter (Gigue)</th>
                  <th className="num">Score</th>
                  <th className="num">Down / Up</th>
                </tr>
              </thead>
              <tbody>
                {sources.map((src) => {
                  const checked = activeSourceHashes.includes(src.ipHash);
                  const isYou = currentIpHash === src.ipHash;
                  return (
                    <tr key={src.ipHash}>
                      <td>
                        <input
                          type="checkbox"
                          checked={checked}
                          aria-label={`Include ${src.locationLabel ?? src.city} in matrix`}
                          onChange={() => toggleSource(src.ipHash)}
                          style={{ accentColor: 'var(--accent-primary)' }}
                        />
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <strong>{src.locationLabel ?? `${src.city}, ${src.countryCode}`}</strong>
                          {isYou ? <span className="badge badge-fair">This IP</span> : null}
                        </div>
                        <div className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                          {src.city}, {src.region} ({src.countryCode}) · {src.ipMasked} · {src.ipHash}
                        </div>
                      </td>
                      <td>
                        <div>{src.ispName}</div>
                        <div className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                          {src.asn ? `AS${src.asn}` : 'ASN n/a'} · Edge {src.cfColo}
                        </div>
                      </td>
                      <td className="num mono">{src.runCount}</td>
                      <td className="num mono">{src.avgLocalBaselineMs ?? '--'} ms</td>
                      <td className="num mono" style={{ fontWeight: 600 }}>
                        {src.avgPeeringMs ?? '--'} ms
                      </td>
                      <td className="num mono">{src.avgJitterMs ?? '--'} ms</td>
                      <td className="num mono" style={{ fontWeight: 700 }}>
                        {src.avgPeeringScore ?? '--'}
                      </td>
                      <td className="num mono">
                        {src.avgDownloadMbps !== null ? `${src.avgDownloadMbps}` : '--'} /{' '}
                        {src.avgUploadMbps !== null ? `${src.avgUploadMbps}` : '--'} Mbps
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Side-by-Side Peering Heatmap Matrix (Providers x Locations) */}
      {matrixTargets.length > 0 && activeSourceObjects.length > 0 ? (
        <section className="panel" aria-label="Side-by-side peering matrix by provider and location">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Peering Quality Matrix — Providers × Locations</h2>
              <p className="panel-subtitle">
                Average median RTT and jitter (gigue) per destination network across selected {connectionType} IP sources.
              </p>
            </div>
          </div>

          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Destination Network</th>
                  <th>Provider</th>
                  {activeSourceObjects.map((src) => (
                    <th key={src.ipHash} style={{ textAlign: 'center', minWidth: 120 }}>
                      <div>{src.locationLabel ?? `${src.city} (${src.countryCode})`}</div>
                      <div className="mono" style={{ fontSize: 10.5, fontWeight: 400, color: 'var(--ink-muted)' }}>
                        {src.ispName.slice(0, 18)}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matrixTargets.map((target) => (
                  <tr key={target.targetId}>
                    <td>
                      <span className="country-tag">{target.countryCode}</span>
                      <strong>{target.targetName}</strong>
                    </td>
                    <td style={{ color: 'var(--ink-secondary)' }}>{target.provider}</td>
                    {activeSourceObjects.map((src) => {
                      const cell = cellMap.get(`${target.targetId}::${src.ipHash}`);
                      const style = getMatrixCellStyle(cell?.avgMedianMs ?? null);
                      return (
                        <td key={`${target.targetId}-${src.ipHash}`} style={{ padding: '6px 8px' }}>
                          <div className="matrix-cell" style={style}>
                            {cell?.avgMedianMs !== null && cell?.avgMedianMs !== undefined
                              ? `${cell.avgMedianMs} ms`
                              : '--'}
                            {cell?.avgJitterMs !== null && cell?.avgJitterMs !== undefined ? (
                              <span className="matrix-cell-sub">±{cell.avgJitterMs} ms</span>
                            ) : null}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* ISP Aggregate + 24h Peak Congestion Trend */}
      <div className="control-deck">
        <section className="panel" aria-label="24-hour peering trend">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">24-Hour Peak vs. Off-Peak Peering Trend</h2>
              <p className="panel-subtitle">
                Detects evening transit saturation for {connectionType} lines across the day (UTC).
              </p>
            </div>
          </div>
          <HourlyPeakChart data={data?.byHour ?? []} />
        </section>

        <section className="panel" aria-label="ISP summary ranking">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">ISP / ASN Benchmark ({connectionType})</h2>
              <p className="panel-subtitle">Aggregated across all recorded locations per ISP.</p>
            </div>
          </div>

          {(data?.byIsp ?? []).length === 0 ? (
            <div className="empty-state">
              <h3>No ISP data yet</h3>
              <p>Complete at least one {connectionType} test run to populate ISP benchmarks.</p>
            </div>
          ) : (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>ISP</th>
                    <th className="num">IPs</th>
                    <th className="num">Peering</th>
                    <th className="num">Jitter</th>
                    <th className="num">Score</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.byIsp ?? []).map((isp) => (
                    <tr key={isp.ispName}>
                      <td>
                        <strong>{isp.ispName}</strong>
                        <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                          {isp.asn ? `AS${isp.asn}` : 'ASN n/a'} · {isp.runCount} runs
                        </div>
                      </td>
                      <td className="num mono">{isp.sourceCount}</td>
                      <td className="num mono">{isp.avgPeeringMs ?? '--'} ms</td>
                      <td className="num mono">{isp.avgJitterMs ?? '--'} ms</td>
                      <td className="num mono" style={{ fontWeight: 700 }}>
                        {isp.avgPeeringScore ?? '--'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
