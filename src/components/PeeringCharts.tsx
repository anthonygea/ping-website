import type { HourlyTrendRow } from '../types/telemetry';

interface HourlyPeakChartProps {
  data: HourlyTrendRow[];
}

export function HourlyPeakChart({ data }: HourlyPeakChartProps) {
  if (data.length === 0) {
    return (
      <div className="empty-state">
        <h3>No hourly trend data yet</h3>
        <p>Keep Auto-Monitor active across the day to reveal evening peering congestion (18:00–23:00 UTC).</p>
      </div>
    );
  }

  const width = 820;
  const height = 220;
  const padLeft = 48;
  const padRight = 22;
  const padTop = 20;
  const padBottom = 34;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;

  const byHour = new Map(data.map((d) => [d.hourUtc, d]));
  const hours = Array.from({ length: 24 }, (_, i) => i);

  const maxLatency = Math.max(
    40,
    ...data.map((d) => Math.max(d.avgPeeringMs ?? 0, (d.avgJitterMs ?? 0) * 3))
  );
  const yMax = Math.ceil(maxLatency / 20) * 20;

  const xForHour = (h: number) => padLeft + (h / 23) * chartW;
  const yForMs = (ms: number) => padTop + chartH - (Math.min(ms, yMax) / yMax) * chartH;

  const points = hours
    .map((h) => {
      const row = byHour.get(h);
      if (!row || row.avgPeeringMs === null) return null;
      return { h, x: xForHour(h), y: yForMs(row.avgPeeringMs), row };
    })
    .filter((p): p is NonNullable<typeof p> => p !== null);

  const polylinePoints = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  // Evening peak congestion band (18:00 - 22:00 UTC / 19:00 - 23:00 CET)
  const peakStartX = xForHour(18);
  const peakEndX = xForHour(22);

  return (
    <div className="chart-box">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', minWidth: 540, height: 'auto', display: 'block' }}
        role="img"
        aria-label="24-hour average peering latency and jitter trend"
      >
        {/* Evening peak band */}
        <rect
          x={peakStartX}
          y={padTop}
          width={Math.max(0, peakEndX - peakStartX)}
          height={chartH}
          fill="#fcf2e3"
          opacity="0.7"
        />
        <text
          x={(peakStartX + peakEndX) / 2}
          y={padTop + 12}
          textAnchor="middle"
          fontSize="10"
          fill="#9a5108"
          fontFamily="var(--font-sans)"
          fontWeight="600"
        >
          Evening Peak (UTC)
        </text>

        {/* Horizontal gridlines */}
        {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
          const val = Math.round(yMax * frac);
          const y = yForMs(val);
          return (
            <g key={frac}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="#e2dfd7"
                strokeWidth="1"
              />
              <text
                x={padLeft - 8}
                y={y + 3.5}
                textAnchor="end"
                fontSize="10.5"
                fill="#707c8a"
                fontFamily="var(--font-mono)"
              >
                {val}ms
              </text>
            </g>
          );
        })}

        {/* Jitter bars */}
        {points.map((p) => {
          const jitter = p.row.avgJitterMs ?? 0;
          const barHeight = Math.max(2, (Math.min(jitter, yMax) / yMax) * chartH);
          return (
            <rect
              key={`j-${p.h}`}
              x={p.x - 6}
              y={padTop + chartH - barHeight}
              width={12}
              height={barHeight}
              rx={2}
              fill="#b7d6ea"
              opacity="0.8"
            >
              <title>
                {String(p.h).padStart(2, '0')}:00 UTC — Avg Jitter: {jitter} ms ({p.row.runCount} runs)
              </title>
            </rect>
          );
        })}

        {/* Latency line */}
        {points.length >= 2 ? (
          <polyline
            fill="none"
            stroke="#0f5682"
            strokeWidth="2.4"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={polylinePoints}
          />
        ) : null}

        {/* Data points */}
        {points.map((p) => (
          <circle
            key={`pt-${p.h}`}
            cx={p.x}
            cy={p.y}
            r={4.2}
            fill="#ffffff"
            stroke="#0f5682"
            strokeWidth="2.2"
          >
            <title>
              {String(p.h).padStart(2, '0')}:00 UTC — Avg Peering: {p.row.avgPeeringMs} ms · Jitter:{' '}
              {p.row.avgJitterMs ?? 0} ms · Runs: {p.row.runCount}
            </title>
          </circle>
        ))}

        {/* X axis hour labels */}
        {[0, 3, 6, 9, 12, 15, 18, 21, 23].map((h) => (
          <text
            key={`h-${h}`}
            x={xForHour(h)}
            y={height - 10}
            textAnchor="middle"
            fontSize="10.5"
            fill="#707c8a"
            fontFamily="var(--font-mono)"
          >
            {String(h).padStart(2, '0')}h
          </text>
        ))}
      </svg>

      <div className="chart-legend" style={{ marginTop: 10 }}>
        <span>
          <span className="legend-swatch" style={{ background: '#0f5682' }} />
          Avg Peering Median RTT (ms)
        </span>
        <span>
          <span className="legend-swatch" style={{ background: '#b7d6ea' }} />
          Avg Jitter / Gigue (ms)
        </span>
        <span>
          <span className="legend-swatch" style={{ background: '#fcf2e3', border: '1px solid #efd8b4' }} />
          Evening Peak Window (18:00–22:00 UTC)
        </span>
      </div>
    </div>
  );
}
