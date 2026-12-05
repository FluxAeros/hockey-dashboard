interface SparklineProps {
  values: Array<number | null>;
  width?: number;
  height?: number;
  /** Fixed [min, max] Y-axis domain so small fluctuations aren't exaggerated into cliffs. */
  fixedDomain?: [number, number];
  /** Optional horizontal reference line (e.g. 0.500 for Point %). */
  referenceValue?: number;
  /** Look-back window (in points) used to decide if the trend is rising, falling or flat. */
  trendWindow?: number;
  /** Minimum change across the window to count as a real trend. */
  flatThreshold?: number;
  title?: string;
}

const TREND_COLORS = {
  up: "#16a34a",
  down: "#dc2626",
  flat: "#64748b",
};

function fmtPct(v: number): string {
  return v.toFixed(3).replace(/^0/, "");
}

/** Inline sparkline showing season Point % on a consistent league-wide scale. */
export function Sparkline({
  values,
  width = 64,
  height = 22,
  fixedDomain = [0.3, 0.75],
  referenceValue = 0.5,
  trendWindow = 4,
  flatThreshold = 0.025,
  title,
}: SparklineProps) {
  const points = values
    .map((v, i) => (v == null || Number.isNaN(v) ? null : { i, v }))
    .filter((p): p is { i: number; v: number } => p !== null);

  if (points.length < 2) {
    return <span className="st-spark-empty" title="Not enough data yet">—</span>;
  }

  const first = points[0];
  const last = points[points.length - 1];
  const ref = points[Math.max(0, points.length - 1 - trendWindow)];
  const delta = last.v - ref.v;
  const trend = delta > flatThreshold ? "up" : delta < -flatThreshold ? "down" : "flat";
  const color = TREND_COLORS[trend];

  // Use a fixed league-wide scale (expanding only if a team exceeds the bounds)
  const dataMin = Math.min(...points.map((p) => p.v));
  const dataMax = Math.max(...points.map((p) => p.v));
  const min = Math.min(fixedDomain[0], dataMin);
  const max = Math.max(fixedDomain[1], dataMax);
  const range = max - min || 1;
  const pad = 3;
  const n = values.length - 1 || 1;

  const toX = (i: number) => pad + (i / n) * (width - pad * 2);
  const toY = (v: number) => height - pad - ((v - min) / range) * (height - pad * 2);

  const d = points.map((p, idx) => `${idx === 0 ? "M" : "L"}${toX(p.i).toFixed(1)},${toY(p.v).toFixed(1)}`).join(" ");
  const refY = referenceValue >= min && referenceValue <= max ? toY(referenceValue) : null;

  const sign = delta > 0 ? "+" : "";
  const label =
    title ??
    `Season P% (${points.length} wks): ${fmtPct(first.v)} → ${fmtPct(last.v)} (${sign}${(delta * 100).toFixed(1)}% last ${Math.min(trendWindow, points.length - 1)} wks · dashed line = .500)`;

  return (
    <svg
      className={`st-spark st-spark-${trend}`}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label}
    >
      <title>{label}</title>
      {refY != null && (
        <line
          x1={pad}
          x2={width - pad}
          y1={refY}
          y2={refY}
          stroke="currentColor"
          strokeOpacity="0.22"
          strokeWidth="0.9"
          strokeDasharray="2 2"
        />
      )}
      <path d={d} fill="none" stroke={color} strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={toX(last.i)} cy={toY(last.v)} r="2.2" fill={color} />
    </svg>
  );
}
