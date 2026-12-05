import { memo } from "react";
import type { Shot } from "../types";
import { xgToRadius } from "../utils/helpers";

interface ShotDotProps {
  shot: Shot;
  isHome: boolean;
  teamColor: string;
  gradId: string;
  glowId: string;
  isVertical?: boolean;
  isSelected?: boolean;
  animateEntrance?: boolean;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  onClick?: (e: React.MouseEvent) => void;
}

export function getShotRenderCoords(shot: Shot, isHome: boolean, isVertical: boolean) {
  const rawX = shot.raw_x ?? 0;
  const rawY = shot.raw_y ?? 0;

  let normX = rawX;
  let normY = rawY;

  if (isHome && rawX > 0) {
    normX = -rawX;
    normY = -rawY;
  } else if (!isHome && rawX < 0) {
    normX = -rawX;
    normY = -rawY;
  }

  const horizX = normX;
  const horizY = -normY;

  if (isVertical) {
    // 90° clockwise rotation: left goal (-89, 0) -> top (0, -89), right goal (+89, 0) -> bottom (0, +89)
    return { renderX: -horizY, renderY: horizX };
  }
  return { renderX: horizX, renderY: horizY };
}

const ShotDotMemo = memo(function ShotDotInner({
  shot,
  isHome,
  teamColor,
  gradId,
  glowId,
  isVertical = false,
  isSelected = false,
  animateEntrance = false,
  onMouseEnter,
  onMouseLeave,
  onClick,
}: ShotDotProps) {
  const xg = shot.xg ?? 0;
  const isGoal = shot.is_goal === 1;
  const baseR = isGoal ? xgToRadius(xg) + 2 : xgToRadius(xg);
  const r = isVertical ? baseR * 1.15 : baseR;

  const { renderX, renderY } = getShotRenderCoords(shot, isHome, isVertical);

  const entranceStyle = animateEntrance
    ? { animation: "shotEntrance 0.35s ease-out both" }
    : undefined;

  return (
    <g
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onClick={onClick}
      style={{ cursor: "pointer" }}
    >
      {/* Invisible larger touch target on mobile vertical view */}
      {isVertical && (
        <circle cx={renderX} cy={renderY} r={Math.max(r + 3.5, 6.5)} fill="transparent" />
      )}

      {/* Selection halo */}
      {isSelected && (
        <circle
          cx={renderX}
          cy={renderY}
          r={r + 2.4}
          fill="none"
          stroke={isGoal ? "#FFD700" : teamColor}
          strokeWidth="0.9"
          strokeDasharray="2 1.2"
          opacity="0.95"
        />
      )}

      {/* Main shot shape */}
      {isHome ? (
        <polygon
          points={`${renderX},${renderY - r} ${renderX + r},${renderY} ${renderX},${renderY + r} ${renderX - r},${renderY}`}
          fill={`url(#${gradId})`}
          stroke={isGoal ? "#FFD700" : teamColor}
          strokeWidth={isGoal ? "1.0" : "0.35"}
          strokeOpacity={isGoal ? 1 : 0.7}
          filter={isGoal || isSelected ? `url(#${glowId})` : undefined}
          style={entranceStyle}
        />
      ) : (
        <circle
          cx={renderX}
          cy={renderY}
          r={r}
          fill={`url(#${gradId})`}
          stroke={isGoal ? "#FFD700" : teamColor}
          strokeWidth={isGoal ? "1.0" : "0.35"}
          strokeOpacity={isGoal ? 1 : 0.7}
          filter={isGoal || isSelected ? `url(#${glowId})` : undefined}
          style={entranceStyle}
        />
      )}

      {/* Goal star marker */}
      {isGoal && (
        <text
          x={renderX}
          y={renderY + 1}
          fontSize={isVertical ? "4.6" : "4"}
          textAnchor="middle"
          dominantBaseline="middle"
          fill="#FFD700"
          style={{ userSelect: "none", pointerEvents: "none" }}
        >
          ★
        </text>
      )}

      {/* Desktop Hover tooltip (only in horizontal non-touch mode) */}
      {!isVertical && isSelected && (
        <foreignObject
          x={renderX > 50 ? renderX - 120 - r - 1.5 : renderX + r + 1.5}
          y={renderY - 16}
          width="120"
          height="60"
          style={{ overflow: "visible", pointerEvents: "none" }}
        >
          <div style={{ display: "flex", justifyContent: renderX > 50 ? "flex-end" : "flex-start", width: "100%" }}>
            <div className="shot-tooltip" style={{ borderColor: teamColor, boxShadow: `0 0 12px ${teamColor}40` }}>
              <div className="shot-tooltip-title" style={{ color: teamColor }}>
                {isGoal ? "GOAL" : "Shot on Goal"} — {(xg * 100).toFixed(1)}% xG
              </div>
              <div className="shot-tooltip-meta">
                {shot.distance != null ? shot.distance.toFixed(1) : "—"} ft
                {" · "}
                {shot.angle != null ? Math.abs(shot.angle).toFixed(1) : "—"}°
                {shot.is_rebound ? " · Rebound" : ""}
                {shot.is_rush ? " · Rush" : ""}
                {shot.shot_type && shot.shot_type !== "unknown" ? ` · ${shot.shot_type}` : ""}
              </div>
            </div>
          </div>
        </foreignObject>
      )}
    </g>
  );
});

export function ShotDot(props: ShotDotProps) {
  return <ShotDotMemo {...props} />;
}
