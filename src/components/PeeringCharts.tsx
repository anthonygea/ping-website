import type { TimeOfDayRunPoint } from '../types/telemetry';

export const SERIES_COLORS = [
  '#0f5682', // cobalt
  '#c25e00', // ochre
  '#0b6e4f', // emerald
  '#b42318', // crimson
  '#475569', // slate
  '#0284c7', // sky
  '#92400e', // amber-brown
  '#15803d', // forest
];

export interface SeriesMeta {
  ipHash: string;
  label: string;
  color: string;
}

interface TimeOfDayChartProps {
  title: string;
  unit: string;
  runs: TimeOfDayRunPoint[];
  series: SeriesMeta[];
  getValue: (run: TimeOfDayRunPoint) => number | null;
  referenceLine?: { value: number; label: string };
  emptyHint?: string;
}

function getLocalDecimalHour(iso: string): number {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 12;
  return d.getHours() + d.getMinutes() / 60;
}

function formatClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export function TimeOfDayChart({
  title,
  unit,
  runs,
  series,
  getValue,
  referenceLine,
  emptyHint = 'Keep Auto-Monitor active across different hours of the day to plot time-of-day curves.',
}: TimeOfDayChartProps) {
  const seriesPoints = series.map((s) => {
    const pts = runs
      .filter((r) => r.ipHash === s.ipHash)
      .map((r) => {
        const val = getValue(r);
        if (val === null || !Number.isFinite(val)) return null;
        return {
          hour: getLocalDecimalHour(r.createdAt),
          val,
          createdAt: r.createdAt,
          id: r.id,
        };
      })
      .filter((p): p is NonNullable<typeof p> => p !== null)
      .sort((a, b) => a.hour - b.hour);
    return { meta: s, points: pts };
  });

  const allValues = seriesPoints.flatMap((sp) => sp.points.map((p) => p.val));
  if (allValues.length === 0) {
    return (
      <div className="chart-card">
        <div className="chart-card-title">{title}</div>
        <div className="empty-state" style={{ padding: '24px 12px' }}>
          <p>{emptyHint}</p>
        </div>
      </div>
    );
  }

  const width = 580;
  const height = 220;
  const padLeft = 52;
  const padRight = 18;
  const padTop = 20;
  const padBottom = 32;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;

  const rawMax = Math.max(
    ...allValues,
    referenceLine ? referenceLine.value * 1.05 : 0
  );
  const step =
    rawMax <= 20 ? 5 : rawMax <= 100 ? 20 : rawMax <= 500 ? 100 : rawMax <= 1500 ? 250 : 500;
  const yMax = Math.max(step, Math.ceil((rawMax * 1.1) / step) * step);

  const xForHour = (h: number) => padLeft + (Math.max(0, Math.min(24, h)) / 24) * chartW;
  const yForVal = (v: number) => padTop + chartH - (Math.min(v, yMax) / yMax) * chartH;

  // Evening congestion window (19:00 - 23:00 local time)
  const peakStartX = xForHour(19);
  const peakEndX = xForHour(23);

  const ticks = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div className="chart-card">
      <div className="chart-card-header">
        <div className="chart-card-title">{title}</div>
        <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
          {allValues.length} samples · local time
        </span>
      </div>

      <div className="chart-box">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          style={{ width: '100%', minWidth: 340, height: 'auto', display: 'block' }}
          role="img"
          aria-label={title}
        >
          {/* Evening peak window shading (19:00 - 23:00) */}
          <rect
            x={peakStartX}
            y={padTop}
            width={Math.max(0, peakEndX - peakStartX)}
            height={chartH}
            fill="#fcf2e3"
            opacity="0.72"
          />
          <text
            x={(peakStartX + peakEndX) / 2}
            y={padTop + 11}
            textAnchor="middle"
            fontSize="9.5"
            fill="#9a5108"
            fontFamily="var(--font-sans)"
            fontWeight="600"
          >
            19–23h peak
          </text>

          {/* Y gridlines */}
          {ticks.map((frac) => {
            const val = Math.round(yMax * frac);
            const y = yForVal(val);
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
                  x={padLeft - 7}
                  y={y + 3.5}
                  textAnchor="end"
                  fontSize="10"
                  fill="#707c8a"
                  fontFamily="var(--font-mono)"
                >
                  {val}
                </text>
              </g>
            );
          })}

          {/* Vertical hour guides */}
          {[0, 4, 8, 12, 16, 20, 24].map((h) => {
            const x = xForHour(h);
            return (
              <g key={h}>
                <line
                  x1={x}
                  y1={padTop}
                  x2={x}
                  y2={padTop + chartH}
                  stroke="#efede7"
                  strokeWidth="1"
                />
                <text
                  x={x}
                  y={height - 9}
                  textAnchor="middle"
                  fontSize="10"
                  fill="#707c8a"
                  fontFamily="var(--font-mono)"
                >
                  {String(h).padStart(2, '0')}:00
                </text>
              </g>
            );
          })}

          {/* Optional dashed reference line (e.g. 1000 RPM High or 1000 Mbps) */}
          {referenceLine && referenceLine.value <= yMax ? (
            <g>
              <line
                x1={padLeft}
                y1={yForVal(referenceLine.value)}
                x2={width - padRight}
                y2={yForVal(referenceLine.value)}
                stroke="#707c8a"
                strokeWidth="1.2"
                strokeDasharray="4 4"
              />
              <text
                x={padLeft + 6}
                y={yForVal(referenceLine.value) - 4}
                fontSize="9.5"
                fill="#505a66"
                fontFamily="var(--font-mono)"
              >
                {referenceLine.label}
              </text>
            </g>
          ) : null}

          {/* Unit label */}
          <text
            x={12}
            y={padTop + chartH / 2}
            transform={`rotate(-90 12 ${padTop + chartH / 2})`}
            textAnchor="middle"
            fontSize="10"
            fill="#707c8a"
            fontFamily="var(--font-mono)"
          >
            {unit}
          </text>

          {/* Series polylines & dots */}
          {seriesPoints.map(({ meta, points }) => {
            if (points.length === 0) return null;
            const polyline = points
              .map((p) => `${xForHour(p.hour).toFixed(1)},${yForVal(p.val).toFixed(1)}`)
              .join(' ');
            return (
              <g key={meta.ipHash}>
                {points.length >= 2 ? (
                  <polyline
                    fill="none"
                    stroke={meta.color}
                    strokeWidth="2.1"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    points={polyline}
                  />
                ) : null}
                {points.map((p) => (
                  <circle
                    key={p.id}
                    cx={xForHour(p.hour)}
                    cy={yForVal(p.val)}
                    r={3.8}
                    fill="#ffffff"
                    stroke={meta.color}
                    strokeWidth="2.1"
                  >
                    <title>
                      {meta.label} · {formatClock(p.createdAt)} — {p.val} {unit}
                    </title>
                  </circle>
                ))}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
