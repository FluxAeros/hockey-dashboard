import { memo, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Shot } from "../types";
import { getTeamColor, getReadableTeamColor } from "../utils/helpers";
import { useLeague } from "../context/LeagueContext";
import { ShotDot } from "./ShotDot";

interface HockeyRinkProps {
  shots: Shot[];
  homeTeamId: number | null;
  homeAbbr: string;
  awayAbbr: string;
}

function getShotKey(shot: Shot, fallbackIdx: number): string {
  if (shot.event_id != null) return String(shot.event_id);
  return `${shot.team_id ?? "t"}-${shot.raw_x ?? "x"}-${shot.raw_y ?? "y"}-${shot.is_goal}-${fallbackIdx}`;
}

function areRinkPropsEqual(prev: HockeyRinkProps, next: HockeyRinkProps): boolean {
  if (
    prev.homeTeamId !== next.homeTeamId ||
    prev.homeAbbr !== next.homeAbbr ||
    prev.awayAbbr !== next.awayAbbr
  ) {
    return false;
  }
  if (prev.shots === next.shots) return true;
  if (prev.shots.length !== next.shots.length) return false;
  if (prev.shots.length === 0) return true;

  // Compare first and last shot fingerprints (fast O(1) check for identical polling/WS arrays)
  const prevLast = prev.shots[prev.shots.length - 1];
  const nextLast = next.shots[next.shots.length - 1];
  const prevFirst = prev.shots[0];
  const nextFirst = next.shots[0];

  return (
    prevFirst.event_id === nextFirst.event_id &&
    prevFirst.raw_x === nextFirst.raw_x &&
    prevFirst.raw_y === nextFirst.raw_y &&
    prevLast.event_id === nextLast.event_id &&
    prevLast.raw_x === nextLast.raw_x &&
    prevLast.raw_y === nextLast.raw_y &&
    prevLast.is_goal === nextLast.is_goal &&
    prevLast.xg === nextLast.xg
  );
}

function useIsMobileRink(): boolean {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 767px)").matches : false
  );
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    setIsMobile(mq.matches);
    const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);
  return isMobile;
}

function HockeyRinkInner({ shots, homeTeamId, homeAbbr, awayAbbr }: HockeyRinkProps) {
  const { league } = useLeague();
  const isMobile = useIsMobileRink();
  const [isExpanded, setIsExpanded] = useState(false);
  const [showAllMobile, setShowAllMobile] = useState(false);
  const [hoveredShotKey, setHoveredShotKey] = useState<string | null>(null);
  const [selectedShotKey, setSelectedShotKey] = useState<string | null>(null);

  const uid = useId().replace(/:/g, "");
  const homeColor = getTeamColor(homeAbbr, league);
  const awayColor = getTeamColor(awayAbbr, league);
  const homeTextColor = getReadableTeamColor(homeAbbr, league);
  const awayTextColor = getReadableTeamColor(awayAbbr, league);

  // Track previously seen shot keys so entrance animation only plays for newly arriving live shots
  const seenKeysRef = useRef<Set<string>>(new Set());
  const isInitialMountRef = useRef(true);

  const keyedShots = useMemo(
    () =>
      shots
        .map((shot, idx) => ({ shot, key: getShotKey(shot, idx) }))
        .filter(({ shot }) => shot.raw_x != null && shot.raw_y != null),
    [shots]
  );

  // Reset seen keys when switching games (matchup changes)
  const matchupId = `${awayAbbr}-${homeAbbr}-${homeTeamId}`;
  const prevMatchupRef = useRef(matchupId);
  if (prevMatchupRef.current !== matchupId) {
    prevMatchupRef.current = matchupId;
    seenKeysRef.current = new Set();
    isInitialMountRef.current = true;
  }

  const newShotKeys = useMemo(() => {
    const fresh = new Set<string>();
    if (!isInitialMountRef.current) {
      for (const item of keyedShots) {
        if (!seenKeysRef.current.has(item.key)) {
          fresh.add(item.key);
        }
      }
    }
    return fresh;
  }, [keyedShots]);

  useEffect(() => {
    for (const item of keyedShots) {
      seenKeysRef.current.add(item.key);
    }
    isInitialMountRef.current = false;
  }, [keyedShots]);

  // Filter shots for the default view: do NOT filter danger shots until 20 shots recorded
  const shouldFilter = isMobile ? !showAllMobile && keyedShots.length >= 20 : !isExpanded && keyedShots.length >= 20;

  const displayedShots = useMemo(() => {
    if (!shouldFilter) return keyedShots;
    const goals = keyedShots.filter((item) => item.shot.is_goal === 1);
    const nonGoals = keyedShots
      .filter((item) => item.shot.is_goal !== 1)
      .sort((a, b) => (b.shot.xg ?? 0) - (a.shot.xg ?? 0));
    const topNonGoals = nonGoals.slice(0, Math.ceil(nonGoals.length * 0.3));
    return [...goals, ...topNonGoals];
  }, [keyedShots, shouldFilter]);

  const activeKey = isMobile ? selectedShotKey : hoveredShotKey;
  const activeItem = useMemo(
    () => (activeKey ? displayedShots.find((item) => item.key === activeKey) ?? null : null),
    [activeKey, displayedShots]
  );

  const renderRinkSvg = (vertical: boolean, idSuffix: string) => {
    const clipId = `rinkClip-${uid}-${idSuffix}`;
    const homeGradId = `homeGrad-${uid}-${idSuffix}`;
    const awayGradId = `awayGrad-${uid}-${idSuffix}`;
    const glowId = `shotGlow-${uid}-${idSuffix}`;

    const viewBox = vertical ? "-42.5 -100 85 200" : "-100 -42.5 200 85";

    return (
      <svg
        viewBox={viewBox}
        xmlns="http://www.w3.org/2000/svg"
        className={`hockey-rink-svg${vertical ? " is-vertical" : ""}`}
        role="img"
        aria-label="Hockey rink shot map"
      >
        <defs>
          <clipPath id={clipId}>
            {vertical ? (
              <rect x="-42.5" y="-100" width="85" height="200" rx="9" />
            ) : (
              <rect x="-100" y="-42.5" width="200" height="85" rx="9" />
            )}
          </clipPath>
          <radialGradient id={homeGradId} cx="35%" cy="30%" r="65%">
            <stop offset="0%" stopColor="white" stopOpacity="0.45" />
            <stop offset="100%" stopColor={homeColor} stopOpacity="1" />
          </radialGradient>
          <radialGradient id={awayGradId} cx="35%" cy="30%" r="65%">
            <stop offset="0%" stopColor="white" stopOpacity="0.45" />
            <stop offset="100%" stopColor={awayColor} stopOpacity="1" />
          </radialGradient>
          <filter id={glowId} x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="1.2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        <g clipPath={`url(#${clipId})`}>
          {vertical ? (
            <>
              <rect x="-42.5" y="-100" width="85" height="200" fill="var(--color-rink-bg)" />
              <rect x="-42.5" y="-100" width="85" height="200" rx="9" fill="none" stroke="var(--color-rink-boards)" strokeWidth="0.7" />
              {/* Center red line */}
              <line x1="-42.5" y1="0" x2="42.5" y2="0" stroke="var(--color-rink-red)" strokeWidth="1" />
              {/* Goal lines */}
              <line x1="-42.5" y1="-89" x2="42.5" y2="-89" stroke="var(--color-rink-red)" strokeWidth="0.6" />
              <line x1="-42.5" y1="89" x2="42.5" y2="89" stroke="var(--color-rink-red)" strokeWidth="0.6" />
              {/* Blue lines */}
              <line x1="-42.5" y1="-25" x2="42.5" y2="-25" stroke="var(--color-rink-blue)" strokeWidth="1.5" />
              <line x1="-42.5" y1="25" x2="42.5" y2="25" stroke="var(--color-rink-blue)" strokeWidth="1.5" />
              {/* Center circle */}
              <circle cx="0" cy="0" r="15" fill="none" stroke="var(--color-rink-red)" strokeWidth="0.5" />
              <circle cx="0" cy="0" r="1" fill="var(--color-rink-red)" />
              {/* End zone faceoff circles */}
              {([[-20.5, -69], [20.5, -69], [-20.5, 69], [20.5, 69]] as [number, number][]).map(([x, y], i) => (
                <g key={i}>
                  <circle cx={x} cy={y} r="14" fill="none" stroke="var(--color-rink-red)" strokeWidth="0.5" />
                  <circle cx={x} cy={y} r="1" fill="var(--color-rink-red)" />
                </g>
              ))}
              {/* Neutral zone dots */}
              {([[-20.5, -20], [20.5, -20], [-20.5, 20], [20.5, 20]] as [number, number][]).map(([x, y], i) => (
                <circle key={i} cx={x} cy={y} r="1" fill="var(--color-rink-red)" />
              ))}
              {/* Creases */}
              <path d="M -3.5 -89 A 6 6 0 0 0 3.5 -89 L 3.5 -95 L -3.5 -95 Z" fill="var(--color-rink-crease)" stroke="var(--color-rink-red)" strokeWidth="0.4" opacity="0.7" />
              <path d="M -3.5 89 A 6 6 0 0 1 3.5 89 L 3.5 95 L -3.5 95 Z" fill="var(--color-rink-crease)" stroke="var(--color-rink-red)" strokeWidth="0.4" opacity="0.7" />
              {/* Nets */}
              <rect x="-3" y="-97" width="6" height="5" fill="#888780" rx="0.5" />
              <rect x="-3" y="92" width="6" height="5" fill="#888780" rx="0.5" />
              {/* Zone labels */}
              <text x="0" y="-48" fontSize="3.6" fontWeight="700" fill="var(--color-rink-text)" textAnchor="middle" opacity="0.5" fontFamily="sans-serif">
                {homeAbbr} ATTACKING
              </text>
              <text x="0" y="51" fontSize="3.6" fontWeight="700" fill="var(--color-rink-text)" textAnchor="middle" opacity="0.5" fontFamily="sans-serif">
                {awayAbbr} ATTACKING
              </text>
            </>
          ) : (
            <>
              <rect x="-100" y="-42.5" width="200" height="85" fill="var(--color-rink-bg)" />
              <rect x="-100" y="-42.5" width="200" height="85" rx="9" fill="none" stroke="var(--color-rink-boards)" strokeWidth="0.6" />
              <line x1="0" y1="-42.5" x2="0" y2="42.5" stroke="var(--color-rink-red)" strokeWidth="1" />
              <line x1="-89" y1="-42.5" x2="-89" y2="42.5" stroke="var(--color-rink-red)" strokeWidth="0.6" />
              <line x1="89" y1="-42.5" x2="89" y2="42.5" stroke="var(--color-rink-red)" strokeWidth="0.6" />
              <line x1="-25" y1="-42.5" x2="-25" y2="42.5" stroke="var(--color-rink-blue)" strokeWidth="1.5" />
              <line x1="25" y1="-42.5" x2="25" y2="42.5" stroke="var(--color-rink-blue)" strokeWidth="1.5" />
              <circle cx="0" cy="0" r="15" fill="none" stroke="var(--color-rink-red)" strokeWidth="0.5" />
              <circle cx="0" cy="0" r="1" fill="var(--color-rink-red)" />
              {([[-69, -20.5], [-69, 20.5], [69, -20.5], [69, 20.5]] as [number, number][]).map(([x, y], i) => (
                <g key={i}>
                  <circle cx={x} cy={y} r="15" fill="none" stroke="var(--color-rink-red)" strokeWidth="0.5" />
                  <circle cx={x} cy={y} r="1" fill="var(--color-rink-red)" />
                </g>
              ))}
              {([[-20, -20.5], [-20, 20.5], [20, -20.5], [20, 20.5]] as [number, number][]).map(([x, y], i) => (
                <circle key={i} cx={x} cy={y} r="1" fill="var(--color-rink-red)" />
              ))}
              <path d="M -89 -3.5 A 6 6 0 0 0 -89 3.5 L -95 3.5 L -95 -3.5 Z" fill="var(--color-rink-crease)" stroke="var(--color-rink-red)" strokeWidth="0.4" opacity="0.7" />
              <path d="M 89 -3.5 A 6 6 0 0 1 89 3.5 L 95 3.5 L 95 -3.5 Z" fill="var(--color-rink-crease)" stroke="var(--color-rink-red)" strokeWidth="0.4" opacity="0.7" />
              <rect x="-97" y="-3" width="5" height="6" fill="#888780" rx="0.5" />
              <rect x="92" y="-3" width="5" height="6" fill="#888780" rx="0.5" />
              <text x="-55" y="1.5" fontSize="4" fill="var(--color-rink-text)" textAnchor="middle" opacity="0.45" fontFamily="sans-serif">AWAY ZONE</text>
              <text x="55" y="1.5" fontSize="4" fill="var(--color-rink-text)" textAnchor="middle" opacity="0.45" fontFamily="sans-serif">HOME ZONE</text>
            </>
          )}
        </g>

        <g>
          {shots.length === 0 && (
            <g style={{ pointerEvents: "none" }}>
              <rect
                x={vertical ? -36 : -45}
                y={vertical ? -9 : -10}
                width={vertical ? 72 : 90}
                height={vertical ? 18 : 20}
                rx="4"
                fill="var(--bg-secondary)"
                opacity="0.9"
              />
              <text
                x="0"
                y="1"
                fontSize={vertical ? "4" : "5"}
                fill="var(--text-primary)"
                textAnchor="middle"
                dominantBaseline="middle"
                fontFamily="sans-serif"
                fontWeight="bold"
              >
                Shot location data not available
              </text>
            </g>
          )}

          {displayedShots.map(({ shot, key }) => {
            const isHome = shot.team_id === homeTeamId;
            const isSelected = activeKey === key;
            if (!vertical && isSelected) return null; // Render hovered desktop dot on top below
            return (
              <ShotDot
                key={key}
                shot={shot}
                isHome={isHome}
                teamColor={isHome ? homeColor : awayColor}
                gradId={isHome ? homeGradId : awayGradId}
                glowId={glowId}
                isVertical={vertical}
                isSelected={isSelected}
                animateEntrance={newShotKeys.has(key)}
                onMouseEnter={!vertical ? () => setHoveredShotKey(key) : undefined}
                onMouseLeave={!vertical ? () => setHoveredShotKey(null) : undefined}
                onClick={
                  vertical
                    ? (e) => {
                        e.stopPropagation();
                        setSelectedShotKey((prev) => (prev === key ? null : key));
                      }
                    : undefined
                }
              />
            );
          })}

          {!vertical && activeItem && (() => {
            const { shot, key } = activeItem;
            const isHome = shot.team_id === homeTeamId;
            return (
              <ShotDot
                key={`active-hover-${key}`}
                shot={shot}
                isHome={isHome}
                teamColor={isHome ? homeColor : awayColor}
                gradId={isHome ? homeGradId : awayGradId}
                glowId={glowId}
                isVertical={false}
                isSelected={true}
                animateEntrance={false}
                onMouseEnter={() => setHoveredShotKey(key)}
                onMouseLeave={() => setHoveredShotKey(null)}
              />
            );
          })()}
        </g>
      </svg>
    );
  };

  return (
    <>
      <div
        className={`hockey-rink-container${isMobile ? " is-mobile-rink" : ""}`}
        onClick={() => {
          if (isMobile) {
            setSelectedShotKey(null);
          } else if (!isExpanded) {
            setIsExpanded(true);
          }
        }}
        style={{ cursor: isMobile || isExpanded ? "default" : "pointer" }}
        title={!isMobile && !isExpanded ? "Click to expand shot map" : undefined}
      >
        {/* Mobile Legend & Filter Bar */}
        {isMobile && (
          <div className="rink-mobile-toolbar" onClick={(e) => e.stopPropagation()}>
            <div className="rink-mobile-legend">
              <span className="rink-legend-item">
                <span className="rink-legend-shape diamond" style={{ backgroundColor: homeColor }} />
                <span style={{ color: homeTextColor }}>{homeAbbr}</span>
              </span>
              <span className="rink-legend-item">
                <span className="rink-legend-shape circle" style={{ backgroundColor: awayColor }} />
                <span style={{ color: awayTextColor }}>{awayAbbr}</span>
              </span>
              <span className="rink-legend-item">
                <span className="rink-legend-star">★</span>
                <span>Goal</span>
              </span>
            </div>
            {keyedShots.length >= 20 && (
              <button
                type="button"
                className="rink-mobile-filter-btn"
                onClick={() => setShowAllMobile((v) => !v)}
              >
                {showAllMobile ? "High Danger" : `All (${keyedShots.length})`}
              </button>
            )}
          </div>
        )}

        {renderRinkSvg(isMobile, "main")}

        {/* Mobile Tap-to-Inspect Shot Detail Card */}
        {isMobile && activeItem && (() => {
          const { shot } = activeItem;
          const isHome = shot.team_id === homeTeamId;
          const teamAbbr = isHome ? homeAbbr : awayAbbr;
          const teamText = isHome ? homeTextColor : awayTextColor;
          const teamBorder = isHome ? homeColor : awayColor;
          const isGoal = shot.is_goal === 1;
          return (
            <div
              className="rink-mobile-shot-inspector"
              style={{ borderLeftColor: teamBorder }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="rink-inspector-main">
                <div className="rink-inspector-title">
                  <span style={{ color: teamText, fontWeight: 800 }}>{teamAbbr}</span>
                  <span>{isGoal ? "★ GOAL" : "Shot on Goal"}</span>
                  <span className="rink-inspector-xg">{((shot.xg ?? 0) * 100).toFixed(1)}% xG</span>
                </div>
                <div className="rink-inspector-meta">
                  {shot.period ? `P${shot.period}` : ""}
                  {shot.time_in_period ? ` ${shot.time_in_period} · ` : shot.period ? " · " : ""}
                  {shot.distance != null ? `${shot.distance.toFixed(1)} ft` : "—"}
                  {" · "}
                  {shot.angle != null ? `${Math.abs(shot.angle).toFixed(1)}°` : "—"}
                  {shot.shot_type && shot.shot_type !== "unknown" ? ` · ${shot.shot_type}` : ""}
                  {shot.is_rebound ? " · Rebound" : ""}
                  {shot.is_rush ? " · Rush" : ""}
                </div>
              </div>
              <button
                type="button"
                className="rink-inspector-close"
                onClick={() => setSelectedShotKey(null)}
                aria-label="Close shot details"
              >
                ✕
              </button>
            </div>
          );
        })()}

        <div className="hockey-rink-shot-counter">
          {shots.length < 20 ? (
            <span>
              Showing all {shots.length} shots on goal{isMobile ? " · tap any dot for details" : " (matches scoreboard)"}
            </span>
          ) : isMobile ? (
            <span>
              Showing {displayedShots.length} of {shots.length} shots · tap any dot for details
            </span>
          ) : (
            <span>
              Showing {displayedShots.length} high-danger shots ({shots.length} total shots on goal ·{" "}
              <span className="rink-expand-hint">click to expand</span>)
            </span>
          )}
        </div>
      </div>

      {!isMobile && isExpanded && (
        <div className="hockey-rink-modal-overlay" onClick={() => setIsExpanded(false)}>
          <div className="hockey-rink-modal-content" onClick={(e) => e.stopPropagation()}>
            <button className="hockey-rink-modal-close" onClick={() => setIsExpanded(false)}>
              &times;
            </button>
            <h3 style={{ margin: "0 0 16px 0", color: "var(--color-text)", textAlign: "center" }}>
              All Shots on Goal ({shots.length})
            </h3>
            <div className="hockey-rink-modal-svg-wrapper">
              {renderRinkSvg(false, "modal")}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

const HockeyRinkMemo = memo(HockeyRinkInner, areRinkPropsEqual);

export function HockeyRink(props: HockeyRinkProps) {
  return <HockeyRinkMemo {...props} />;
}
