import { useMemo, useState } from 'react';
import { percentile } from '../engine/probeEngine';
import { SERIES_COLORS, TimeOfDayChart, type SeriesMeta } from './PeeringCharts';
import type {
  ComparePayload,
  ConnectionType,
  PeeringMatrixCell,
  SourceComparisonRow,
  TimeOfDayRunPoint,
} from '../types/telemetry';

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

interface SourceStatsSummary {
  source: SourceComparisonRow;
  label: string;
  color: string;
  cycles: number;
  downMed: number | null;
  downP5: number | null;
  downMin: number | null;
  upMed: number | null;
  upP5: number | null;
  upMin: number | null;
  rpmMed: number | null;
  rpmP5: number | null;
  loadedRttMed: number | null;
  loadedRttP95: number | null;
  appleIdleMed: number | null;
  idleAllDayMed: number | null;
  idleEveningMed: number | null;
  eveningCycles: number;
  peeringAllDayMed: number | null;
  peeringEveningMed: number | null;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function statSummary(nums: Array<number | null | undefined>): {
  med: number | null;
  p5: number | null;
  p95: number | null;
  min: number | null;
} {
  const valid = nums
    .filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
    .sort((a, b) => a - b);
  if (valid.length === 0) return { med: null, p5: null, p95: null, min: null };
  return {
    med: round1(percentile(valid, 0.5)),
    p5: round1(percentile(valid, 0.05)),
    p95: round1(percentile(valid, 0.95)),
    min: round1(valid[0]),
  };
}

function isLocalEvening(iso: string): boolean {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  const h = d.getHours();
  return h >= 19 && h < 23;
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
  const timeOfDayRuns = useMemo(() => data?.timeOfDayRuns ?? [], [data?.timeOfDayRuns]);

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

  const seriesMeta: SeriesMeta[] = useMemo(() => {
    return activeSourceHashes
      .map((h, idx) => {
        const src = sources.find((s) => s.ipHash === h);
        if (!src) return null;
        return {
          ipHash: src.ipHash,
          label: src.locationLabel ?? `${src.city} · ${src.ispName.slice(0, 16)}`,
          color: SERIES_COLORS[idx % SERIES_COLORS.length],
        };
      })
      .filter((x): x is SeriesMeta => x !== null);
  }, [activeSourceHashes, sources]);

  // Per-source detailed throughput, RPM, p5/p95, and All-Day vs 19-23h evening stats
  const detailedSummaries: SourceStatsSummary[] = useMemo(() => {
    const runsBySource = new Map<string, TimeOfDayRunPoint[]>();
    for (const r of timeOfDayRuns) {
      if (!activeSourceHashes.includes(r.ipHash)) continue;
      const list = runsBySource.get(r.ipHash) ?? [];
      list.push(r);
      runsBySource.set(r.ipHash, list);
    }

    return seriesMeta
      .map((meta) => {
        const src = sources.find((s) => s.ipHash === meta.ipHash);
        if (!src) return null;
        const list = runsBySource.get(meta.ipHash) ?? [];
        const evening = list.filter((r) => isLocalEvening(r.createdAt));

        const down = statSummary(list.map((r) => r.downloadMbps));
        const up = statSummary(list.map((r) => r.uploadMbps));
        const rpm = statSummary(list.map((r) => r.rpm));
        const loadedMed = statSummary(list.map((r) => r.loadedRttMedianMs));
        const loadedP95 = statSummary(list.map((r) => r.loadedRttP95Ms));
        const appleIdle = statSummary(list.map((r) => r.appleRttMs));
        const idleAll = statSummary(list.map((r) => r.localBaselineMs));
        const idleEve = statSummary(evening.map((r) => r.localBaselineMs));
        const peerAll = statSummary(list.map((r) => r.avgPeeringMs));
        const peerEve = statSummary(evening.map((r) => r.avgPeeringMs));

        return {
          source: src,
          label: meta.label,
          color: meta.color,
          cycles: list.length || src.runCount,
          downMed: down.med ?? src.avgDownloadMbps,
          downP5: down.p5,
          downMin: down.min,
          upMed: up.med ?? src.avgUploadMbps,
          upP5: up.p5,
          upMin: up.min,
          rpmMed: rpm.med !== null ? Math.round(rpm.med) : src.avgRpm,
          rpmP5: rpm.p5 !== null ? Math.round(rpm.p5) : null,
          loadedRttMed: loadedMed.med ?? src.avgLoadedRttMs,
          loadedRttP95: loadedP95.p95 ?? src.avgLoadedRttP95Ms,
          appleIdleMed: appleIdle.med ?? src.avgAppleRttMs,
          idleAllDayMed: idleAll.med ?? src.avgLocalBaselineMs,
          idleEveningMed: idleEve.med,
          eveningCycles: evening.length,
          peeringAllDayMed: peerAll.med ?? src.avgPeeringMs,
          peeringEveningMed: peerEve.med,
        };
      })
      .filter((x): x is SourceStatsSummary => x !== null);
  }, [timeOfDayRuns, activeSourceHashes, seriesMeta, sources]);

  // Auto-generated executive summary bullets (inspired by report.html)
  const summaryBullets = useMemo(() => {
    if (detailedSummaries.length === 0) return [];
    const bullets: Array<{ title: string; body: string }> = [];

    const withDown = detailedSummaries.filter((s) => s.downMed !== null);
    if (withDown.length >= 2) {
      const sorted = [...withDown].sort((a, b) => (b.downMed ?? 0) - (a.downMed ?? 0));
      bullets.push({
        title: 'Download',
        body: `${sorted[0].label} leads at ${sorted[0].downMed} Mbps median (p5: ${sorted[0].downP5 ?? '--'} Mbps) vs ${sorted[1].label} at ${sorted[1].downMed} Mbps (p5: ${sorted[1].downP5 ?? '--'} Mbps).`,
      });
    } else if (withDown.length === 1) {
      const s = withDown[0];
      bullets.push({
        title: 'Download',
        body: `${s.label}: ${s.downMed} Mbps median across ${s.cycles} cycle(s)${s.downP5 !== null ? ` (worst 5%: ${s.downP5} Mbps)` : ''}.`,
      });
    }

    const withUp = detailedSummaries.filter((s) => s.upMed !== null);
    if (withUp.length >= 2) {
      const sorted = [...withUp].sort((a, b) => (b.upMed ?? 0) - (a.upMed ?? 0));
      bullets.push({
        title: 'Upload consistency',
        body: `${sorted[0].label} delivers ${sorted[0].upMed} Mbps median (p5: ${sorted[0].upP5 ?? '--'} Mbps) vs ${sorted[1].label} at ${sorted[1].upMed} Mbps (p5: ${sorted[1].upP5 ?? '--'} Mbps).`,
      });
    } else if (withUp.length === 1) {
      const s = withUp[0];
      bullets.push({
        title: 'Upload consistency',
        body: `${s.label}: ${s.upMed} Mbps median${s.upP5 !== null ? ` (worst 5%: ${s.upP5} Mbps)` : ''}.`,
      });
    }

    const withRpm = detailedSummaries.filter((s) => s.rpmMed !== null);
    if (withRpm.length >= 2) {
      const sorted = [...withRpm].sort((a, b) => (b.rpmMed ?? 0) - (a.rpmMed ?? 0));
      const ratio =
        sorted[1].rpmMed && sorted[1].rpmMed > 0
          ? round1((sorted[0].rpmMed ?? 0) / sorted[1].rpmMed)
          : null;
      bullets.push({
        title: 'Responsiveness under load (Apple RPM)',
        body: `${sorted[0].label} scores ${sorted[0].rpmMed} RPM (loaded RTT ${sorted[0].loadedRttMed ?? '--'} / p95 ${sorted[0].loadedRttP95 ?? '--'} ms) vs ${sorted[1].label} at ${sorted[1].rpmMed} RPM${ratio && ratio >= 1.25 ? ` (~${ratio}× more responsive under load)` : ''}.`,
      });
    } else if (withRpm.length === 1) {
      const s = withRpm[0];
      const tier = (s.rpmMed ?? 0) >= 1000 ? 'High' : (s.rpmMed ?? 0) >= 200 ? 'Medium' : 'Low';
      bullets.push({
        title: 'Responsiveness under load (Apple RPM)',
        body: `${s.label}: ${s.rpmMed} RPM (${tier}) with loaded RTT ${s.loadedRttMed ?? '--'} ms median / ${s.loadedRttP95 ?? '--'} ms p95.`,
      });
    }

    const withEvening = detailedSummaries.filter(
      (s) => s.eveningCycles > 0 && s.peeringEveningMed !== null && s.peeringAllDayMed !== null
    );
    if (withEvening.length > 0) {
      const congested = withEvening.filter(
        (s) => (s.peeringEveningMed ?? 0) - (s.peeringAllDayMed ?? 0) > 8
      );
      if (congested.length > 0) {
        bullets.push({
          title: 'Evening (19–23h) congestion signal',
          body: `${congested.map((c) => `${c.label} (${c.peeringEveningMed} ms evening vs ${c.peeringAllDayMed} ms all-day)`).join(', ')} show elevated evening peering latency.`,
        });
      } else {
        bullets.push({
          title: 'Evening (19–23h) stability',
          body: `Evening peering latency matches all-day baseline across ${withEvening.length} monitored line(s) — no sign of evening congestion.`,
        });
      }
    } else {
      bullets.push({
        title: 'Evening (19–23h) coverage',
        body: 'No 19:00–23:00 evening samples recorded yet. Keep Auto-Monitor enabled through evening peak hours to detect ISP transit saturation.',
      });
    }

    return bullets;
  }, [detailedSummaries]);

  // Build lookup for Provider x IP Source matrix
  const { matrixTargets, cellMap, activeSourceObjects } = useMemo(() => {
    const targetList: {
      targetId: string;
      targetName: string;
      provider: string;
      countryCode: string;
      regionLabel: string;
    }[] = [];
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
              Wired (&lt; 5 ms to 1.1.1.1 / 8.8.8.8) and Wireless (≥ 5 ms) runs are strictly separated across all time-of-day curves, RPM stats, and peering matrices.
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

      {/* Auto-Generated Quick Comparison Summary (report.html style) */}
      {summaryBullets.length > 0 ? (
        <section className="panel summary-box" aria-label="Quick line comparison summary">
          <div className="panel-header" style={{ marginBottom: 10 }}>
            <div>
              <h2 className="panel-title">Quick Comparison Summary ({connectionType === 'wired' ? 'Wired' : 'Wireless'})</h2>
              <p className="panel-subtitle">
                Synthesized from {detailedSummaries.reduce((acc, s) => acc + s.cycles, 0)} cycle(s) across{' '}
                {detailedSummaries.length} selected IP source(s) in the last {days} days.
              </p>
            </div>
            <div className="series-legend">
              {seriesMeta.map((s) => (
                <span key={s.ipHash} className="series-legend-item">
                  <i style={{ backgroundColor: s.color }} />
                  {s.label}
                </span>
              ))}
            </div>
          </div>

          <ul className="summary-list">
            {summaryBullets.map((item) => (
              <li key={item.title}>
                <strong>{item.title}:</strong> {item.body}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* Time-of-Day Tracking Suite (Upload, Download, Apple RPM, Idle Latency) */}
      {seriesMeta.length > 0 ? (
        <section className="panel" aria-label="Time of day tracking charts">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Time-of-Day Tracking — Upload, Download, Responsiveness (RPM) &amp; Latency</h2>
              <p className="panel-subtitle">
                Compare selected locations across the 24-hour clock (19:00–23:00 evening congestion band highlighted).
              </p>
            </div>
            <div className="series-legend">
              {seriesMeta.map((s) => (
                <span key={s.ipHash} className="series-legend-item">
                  <i style={{ backgroundColor: s.color }} />
                  {s.label}
                </span>
              ))}
            </div>
          </div>

          <div className="charts-grid-2">
            <TimeOfDayChart
              title="Upload Throughput (Mbps) by Time of Day"
              unit="Mbps"
              runs={timeOfDayRuns}
              series={seriesMeta}
              getValue={(r) => r.uploadMbps}
              referenceLine={{ value: 1000, label: '1000 Mbps' }}
            />
            <TimeOfDayChart
              title="Download Throughput (Mbps) by Time of Day"
              unit="Mbps"
              runs={timeOfDayRuns}
              series={seriesMeta}
              getValue={(r) => r.downloadMbps}
              referenceLine={{ value: 1000, label: '1000 Mbps' }}
            />
            <TimeOfDayChart
              title="Responsiveness Under Load (Apple RPM) by Time of Day"
              unit="RPM"
              runs={timeOfDayRuns}
              series={seriesMeta}
              getValue={(r) => r.rpm}
              referenceLine={{ value: 1000, label: '1000 RPM (High)' }}
              emptyHint="Run tests with Speed & RPM under load enabled to plot responsiveness over time."
            />
            <TimeOfDayChart
              title="Idle Baseline RTT (1.1.1.1 / 8.8.8.8) by Time of Day"
              unit="ms"
              runs={timeOfDayRuns}
              series={seriesMeta}
              getValue={(r) => r.localBaselineMs}
              referenceLine={{ value: 5, label: '5 ms wired split' }}
            />
          </div>
        </section>
      ) : null}

      {/* Head-to-Head Throughput & Responsiveness Table (report.html style) */}
      {detailedSummaries.length > 0 ? (
        <section className="panel" aria-label="Throughput and responsiveness head-to-head table">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Throughput, Responsiveness (RPM) &amp; Evening Stability Breakdown</h2>
              <p className="panel-subtitle">
                Median and worst-5% (p5) metrics expose line stability, bufferbloat under load, and evening congestion.
              </p>
            </div>
          </div>

          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Metric</th>
                  {detailedSummaries.map((s) => (
                    <th key={s.source.ipHash} className="num">
                      <span className="series-dot" style={{ backgroundColor: s.color }} />
                      {s.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th>Cycles (all / 19–23h)</th>
                  {detailedSummaries.map((s) => (
                    <td key={s.source.ipHash} className="num mono">
                      {s.cycles} ({s.eveningCycles} eve)
                    </td>
                  ))}
                </tr>
                <tr>
                  <th>ISP / ASN</th>
                  {detailedSummaries.map((s) => (
                    <td key={s.source.ipHash} className="num">
                      {s.source.asn ? `AS${s.source.asn} ` : ''}
                      {s.source.ispName}
                    </td>
                  ))}
                </tr>
                <tr>
                  <th>Download median Mbps</th>
                  {detailedSummaries.map((s) => (
                    <td key={s.source.ipHash} className="num mono" style={{ fontWeight: 600 }}>
                      {s.downMed !== null ? `${s.downMed}` : '--'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <th>Download p5 / min Mbps</th>
                  {detailedSummaries.map((s) => (
                    <td key={s.source.ipHash} className="num mono">
                      {s.downP5 !== null ? `${s.downP5} / ${s.downMin ?? '--'}` : '--'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <th>Upload median Mbps</th>
                  {detailedSummaries.map((s) => (
                    <td key={s.source.ipHash} className="num mono" style={{ fontWeight: 600 }}>
                      {s.upMed !== null ? `${s.upMed}` : '--'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <th>Upload p5 / min Mbps</th>
                  {detailedSummaries.map((s) => (
                    <td key={s.source.ipHash} className="num mono">
                      {s.upP5 !== null ? `${s.upP5} / ${s.upMin ?? '--'}` : '--'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <th>Responsiveness under load, RPM (med / p5)</th>
                  {detailedSummaries.map((s) => (
                    <td key={s.source.ipHash} className="num mono" style={{ fontWeight: 700 }}>
                      {s.rpmMed !== null ? `${s.rpmMed} / ${s.rpmP5 ?? '--'}` : '--'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <th>Loaded RTT during tests med / p95 (ms)</th>
                  {detailedSummaries.map((s) => (
                    <td key={s.source.ipHash} className="num mono">
                      {s.loadedRttMed !== null ? `${s.loadedRttMed} / ${s.loadedRttP95 ?? '--'}` : '--'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <th>Apple networkQuality CDN idle (ms)</th>
                  {detailedSummaries.map((s) => (
                    <td key={s.source.ipHash} className="num mono">
                      {s.appleIdleMed !== null ? `${s.appleIdleMed} ms` : '--'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <th>Idle local baseline all-day / 19–23h (ms)</th>
                  {detailedSummaries.map((s) => (
                    <td key={s.source.ipHash} className="num mono">
                      {s.idleAllDayMed ?? '--'} / {s.idleEveningMed ?? 'n/a'}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* Recorded IP Sources / Locations Selector Table */}
      <section className="panel" aria-label="Comparison by IP source and location">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Recorded IP Sources &amp; Locations ({connectionType === 'wired' ? 'Wired' : 'Wireless'})</h2>
            <p className="panel-subtitle">
              Select up to 8 IP sources below to overlay them in the Time-of-Day charts, Summary table, and Peering Matrix.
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
                  <th className="num">Peering</th>
                  <th className="num">RPM</th>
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
                          aria-label={`Include ${src.locationLabel ?? src.city} in comparison`}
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
                      <td className="num mono">{src.avgPeeringMs ?? '--'} ms</td>
                      <td className="num mono" style={{ fontWeight: 600 }}>
                        {src.avgRpm ?? '--'}
                      </td>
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

      {/* Side-by-Side Peering Heatmap Matrix (Providers x Locations with Evening Peak) */}
      {matrixTargets.length > 0 && activeSourceObjects.length > 0 ? (
        <section className="panel" aria-label="Side-by-side peering matrix by provider and location">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Peering Quality Matrix — Providers &amp; Content Networks × Locations</h2>
              <p className="panel-subtitle">
                Cells show all-day median RTT, ±jitter (gigue), and evening (19–23h) median when available.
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
                    <th key={src.ipHash} style={{ textAlign: 'center', minWidth: 128 }}>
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
                              <span className="matrix-cell-sub">
                                ±{cell.avgJitterMs} ms
                                {cell.eveningMedianMs !== null && cell.eveningMedianMs !== undefined
                                  ? ` · eve ${cell.eveningMedianMs}`
                                  : ''}
                              </span>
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

      {/* ISP Aggregate Ranking */}
      <section className="panel" aria-label="ISP summary ranking">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">ISP / ASN Benchmark ({connectionType})</h2>
            <p className="panel-subtitle">Aggregated across all recorded IP sources per ISP.</p>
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
                  <th className="num">Runs</th>
                  <th className="num">Peering Avg</th>
                  <th className="num">Jitter</th>
                  <th className="num">Apple RPM</th>
                  <th className="num">Down / Up</th>
                  <th className="num">Score</th>
                </tr>
              </thead>
              <tbody>
                {(data?.byIsp ?? []).map((isp) => (
                  <tr key={isp.ispName}>
                    <td>
                      <strong>{isp.ispName}</strong>
                      <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                        {isp.asn ? `AS${isp.asn}` : 'ASN n/a'}
                      </div>
                    </td>
                    <td className="num mono">{isp.sourceCount}</td>
                    <td className="num mono">{isp.runCount}</td>
                    <td className="num mono">{isp.avgPeeringMs ?? '--'} ms</td>
                    <td className="num mono">{isp.avgJitterMs ?? '--'} ms</td>
                    <td className="num mono" style={{ fontWeight: 600 }}>
                      {isp.avgRpm ?? '--'}
                    </td>
                    <td className="num mono">
                      {isp.avgDownloadMbps ?? '--'} / {isp.avgUploadMbps ?? '--'} Mbps
                    </td>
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
    </>
  );
}
