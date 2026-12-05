import { useEffect, useMemo, useRef, useState } from "react";

export type TrendMetric = "points" | "pct" | "rank";

export interface TrendSeries {
  abbr: string;
  name?: string;
  color: string;
  logo?: string;
  values: Array<number | null>;
}

interface StandingsTrendChartProps {
  dates: string[];
  series: TrendSeries[];
  metric: TrendMetric;
  /** Largest rank possible in this context (e.g. 8 for a division, 16 for a conference). */
  rankMax?: number;
  /** Rank at/above which a team is in a playoff spot; draws a dashed reference line on rank charts. */
  rankCutoff?: number;
  height?: number;
  compact?: boolean;
}

const MARGIN = { top: 12, right: 46, bottom: 24, left: 34 };

function formatShortDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function formatValue(metric: TrendMetric, v: number): string {
  if (metric === "pct") return v.toFixed(3).replace(/^0/, "");
  if (metric === "rank") return `#${v}`;
  return String(v);
}

function niceStep(range: number, targetTicks: number): number {
  const raw = range / Math.max(1, targetTicks);
  const pow = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  const norm = raw / pow;
  const nice = norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10;
  return nice * pow;
}

export function StandingsTrendChart({
  dates,
  series,
  metric,
  rankMax,
  rankCutoff,
  height = 230,
  compact = false,
}: StandingsTrendChartProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => setWidth(Math.max(240, Math.floor(el.getBoundingClientRect().width)));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const plotW = width - MARGIN.left - MARGIN.right;
  const plotH = height - MARGIN.top - MARGIN.bottom;
  const n = dates.length;

  const { yMin, yMax, ticks } = useMemo(() => {
    if (metric === "rank") {
      const maxRank = Math.max(
        rankMax ?? 1,
        ...series.flatMap((s) => s.values.filter((v): v is number => v != null))
      );
      const step = maxRank > 10 ? 4 : maxRank > 5 ? 2 : 1;
      const t: number[] = [1];
      for (let r = 1 + step; r <= maxRank; r += step) t.push(r);
      if (t[t.length - 1] !== maxRank) t.push(maxRank);
      return { yMin: 1, yMax: maxRank, ticks: t };
    }
    const all = series.flatMap((s) => s.values.filter((v): v is number => v != null));
    if (!all.length) return { yMin: 0, yMax: 1, ticks: [0, 1] };
    let lo = Math.min(...all);
    let hi = Math.max(...all);
    if (metric === "points") lo = Math.max(0, lo);
    if (hi - lo < (metric === "pct" ? 0.1 : 4)) {
      const mid = (hi + lo) / 2;
      const half = metric === "pct" ? 0.05 : 2;
      lo = Math.max(0, mid - half);
      hi = mid + half;
    }
    const step = niceStep(hi - lo, compact ? 3 : 4);
    const start = Math.floor(lo / step) * step;
    const end = Math.ceil(hi / step) * step;
    const t: number[] = [];
    for (let v = start; v <= end + step / 2; v += step) t.push(Number(v.toFixed(4)));
    return { yMin: start, yMax: end, ticks: t };
  }, [series, metric, rankMax, compact]);

  const toX = (i: number) => MARGIN.left + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const toY = (v: number) => {
    const range = yMax - yMin || 1;
    const ratio = (v - yMin) / range;
    // Rank charts: #1 at the top
    return metric === "rank" ? MARGIN.top + ratio * plotH : MARGIN.top + (1 - ratio) * plotH;
  };

  // X-axis labels: show a handful evenly spaced, always including the latest date
  const xLabelIdx = useMemo(() => {
    if (n === 0) return [];
    const maxLabels = Math.max(2, Math.floor(plotW / 70));
    const step = Math.max(1, Math.ceil((n - 1) / (maxLabels - 1)));
    const idx: number[] = [];
    for (let i = n - 1; i >= 0; i -= step) idx.unshift(i);
    return idx;
  }, [n, plotW]);

  // End-of-line labels with simple collision avoidance
  const endLabels = useMemo(() => {
    const labels = series
      .map((s) => {
        for (let i = s.values.length - 1; i >= 0; i--) {
          const v = s.values[i];
          if (v != null) return { abbr: s.abbr, color: s.color, x: toX(i), y: toY(v) };
        }
        return null;
      })
      .filter((l): l is { abbr: string; color: string; x: number; y: number } => l !== null)
      .sort((a, b) => a.y - b.y);
    const gap = 11;
    for (let i = 1; i < labels.length; i++) {
      if (labels[i].y - labels[i - 1].y < gap) labels[i].y = labels[i - 1].y + gap;
    }
    const overflow = labels.length ? labels[labels.length - 1].y - (MARGIN.top + plotH) : 0;
    if (overflow > 0) labels.forEach((l) => (l.y -= overflow));
    return labels;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, width, height, yMin, yMax, metric]);

  const handlePointer = (e: React.PointerEvent<SVGRectElement>) => {
    if (n === 0) return;
    const rect = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
    const x = e.clientX - rect.left;
    const ratio = (x - MARGIN.left) / (plotW || 1);
    const idx = Math.round(ratio * (n - 1));
    setHoverIdx(Math.max(0, Math.min(n - 1, idx)));
  };

  if (n < 2) {
    return (
      <div className="st-trend-empty">
        Trend lines appear once there are at least two weeks of standings this season.
      </div>
    );
  }

  const tooltipRows =
    hoverIdx != null
      ? series
          .map((s) => ({ s, v: s.values[hoverIdx] }))
          .filter((r): r is { s: TrendSeries; v: number } => r.v != null)
          .sort((a, b) => (metric === "rank" ? a.v - b.v : b.v - a.v))
      : [];

  const tooltipLeft = hoverIdx != null ? toX(hoverIdx) : 0;
  const flipTooltip = tooltipLeft > width / 2;

  return (
    <div className={`st-trend${compact ? " is-compact" : ""}`}>
      <div className="st-trend-canvas" ref={wrapRef}>
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="st-trend-svg">
          {/* Grid & Y-axis */}
          {ticks.map((t) => (
            <g key={t}>
              <line
                x1={MARGIN.left}
                x2={MARGIN.left + plotW}
                y1={toY(t)}
                y2={toY(t)}
                className="st-trend-grid"
              />
              <text x={MARGIN.left - 6} y={toY(t)} className="st-trend-axis" textAnchor="end" dominantBaseline="middle">
                {formatValue(metric, t)}
              </text>
            </g>
          ))}

          {/* Playoff cutoff reference on rank charts */}
          {metric === "rank" && rankCutoff != null && rankCutoff < yMax && (
            <g>
              <line
                x1={MARGIN.left}
                x2={MARGIN.left + plotW}
                y1={(toY(rankCutoff) + toY(rankCutoff + 1)) / 2}
                y2={(toY(rankCutoff) + toY(rankCutoff + 1)) / 2}
                className="st-trend-cutoff"
              />
              <text
                x={MARGIN.left + 4}
                y={(toY(rankCutoff) + toY(rankCutoff + 1)) / 2 - 4}
                className="st-trend-cutoff-label"
              >
                Playoff line
              </text>
            </g>
          )}

          {/* X-axis labels */}
          {xLabelIdx.map((i) => (
            <text key={i} x={toX(i)} y={height - 6} className="st-trend-axis" textAnchor="middle">
              {i === n - 1 ? "Now" : formatShortDate(dates[i])}
            </text>
          ))}

          {/* Hover crosshair */}
          {hoverIdx != null && (
            <line
              x1={toX(hoverIdx)}
              x2={toX(hoverIdx)}
              y1={MARGIN.top}
              y2={MARGIN.top + plotH}
              className="st-trend-crosshair"
            />
          )}

          {/* Lines */}
          {series.map((s) => {
            const pts = s.values
              .map((v, i) => (v == null ? null : { x: toX(i), y: toY(v) }))
              .filter((p): p is { x: number; y: number } => p !== null);
            if (pts.length === 0) return null;
            const d = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
            const dimmed = highlight != null && highlight !== s.abbr;
            const active = highlight === s.abbr;
            return (
              <g key={s.abbr} style={{ opacity: dimmed ? 0.15 : 1, transition: "opacity 0.2s" }}>
                <path
                  d={d}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={active ? 3.2 : 2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                {hoverIdx != null && s.values[hoverIdx] != null && (
                  <circle cx={toX(hoverIdx)} cy={toY(s.values[hoverIdx] as number)} r="3.4" fill={s.color} stroke="#fff" strokeWidth="1.2" />
                )}
                {hoverIdx == null && (
                  <circle cx={pts[pts.length - 1].x} cy={pts[pts.length - 1].y} r="2.8" fill={s.color} />
                )}
              </g>
            );
          })}

          {/* End labels */}
          {endLabels.map((l) => (
            <text
              key={l.abbr}
              x={MARGIN.left + plotW + 6}
              y={l.y}
              dominantBaseline="middle"
              className="st-trend-endlabel"
              fill={l.color}
              style={{ opacity: highlight != null && highlight !== l.abbr ? 0.25 : 1 }}
            >
              {l.abbr}
            </text>
          ))}

          {/* Interaction overlay */}
          <rect
            x={MARGIN.left}
            y={MARGIN.top}
            width={plotW}
            height={plotH}
            fill="transparent"
            onPointerMove={handlePointer}
            onPointerDown={handlePointer}
            onPointerLeave={(e) => {
              if (e.pointerType === "mouse") setHoverIdx(null);
            }}
            style={{ touchAction: "pan-y", cursor: "crosshair" }}
          />
        </svg>

        {hoverIdx != null && tooltipRows.length > 0 && (
          <div
            className="st-trend-tooltip"
            style={{
              top: MARGIN.top,
              left: flipTooltip ? undefined : tooltipLeft + 10,
              right: flipTooltip ? width - tooltipLeft + 10 : undefined,
            }}
          >
            <div className="st-trend-tooltip-date">
              {hoverIdx === n - 1 ? "Today" : `Week of ${formatShortDate(dates[hoverIdx])}`}
            </div>
            {tooltipRows.slice(0, 8).map(({ s, v }) => (
              <div key={s.abbr} className="st-trend-tooltip-row">
                <span className="st-trend-dot" style={{ backgroundColor: s.color }} />
                <span className="st-trend-tooltip-abbr">{s.abbr}</span>
                <span className="st-trend-tooltip-val">{formatValue(metric, v)}</span>
              </div>
            ))}
            <button type="button" className="st-trend-tooltip-close" onClick={() => setHoverIdx(null)} aria-label="Close">
              ✕
            </button>
          </div>
        )}
      </div>

      {series.length > 1 && (
        <div className="st-trend-legend">
          {series.map((s) => (
            <button
              key={s.abbr}
              type="button"
              className={`st-trend-chip${highlight === s.abbr ? " active" : ""}${highlight && highlight !== s.abbr ? " dim" : ""}`}
              onClick={() => setHighlight((h) => (h === s.abbr ? null : s.abbr))}
              title={`Highlight ${s.name || s.abbr}`}
            >
              <span className="st-trend-dot" style={{ backgroundColor: s.color }} />
              {s.logo && <img src={s.logo} alt="" className="st-trend-chip-logo" />}
              {s.abbr}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
