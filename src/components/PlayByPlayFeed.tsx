import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  CircleDot,
  Flame,
  PauseCircle,
  Repeat,
  ShieldAlert,
  Target,
  Zap,
} from "lucide-react";
import type { PlayEvent } from "../types";
import { getTeamColor, getTeamLogoUrl, getReadableTeamColor } from "../utils/helpers";
import { useLeague } from "../context/LeagueContext";

interface PlayByPlayFeedProps {
  plays: PlayEvent[];
  gameState?: string;
  isLive?: boolean;
  compact?: boolean;
  maxItems?: number;
  title?: string;
}

type FeedFilter = "all" | "key" | "action";

function getCategoryIcon(category: string, type: string) {
  if (category === "goal" || type === "goal") return <Flame size={15} />;
  if (category === "penalty" || type === "penalty" || type === "delayed-penalty") {
    return <ShieldAlert size={15} />;
  }
  if (category === "shot") return <Target size={15} />;
  if (category === "hit") return <Zap size={15} />;
  if (category === "faceoff") return <CircleDot size={15} />;
  if (category === "turnover") return <Repeat size={15} />;
  if (category === "stoppage") return <PauseCircle size={15} />;
  if (category === "period") return <Activity size={15} />;
  return <AlertTriangle size={14} />;
}

export function PlayByPlayFeed({
  plays,
  gameState,
  isLive = false,
  compact = false,
  maxItems,
  title = "Live Play-by-Play",
}: PlayByPlayFeedProps) {
  const { league } = useLeague();
  const [filter, setFilter] = useState<FeedFilter>("all");
  const [expanded, setExpanded] = useState<boolean>(false);

  const stateUpper = (gameState || "").toUpperCase();
  const isFinal = ["FINAL", "OFF", "OVER"].includes(stateUpper);
  const isPre = !isLive && !isFinal;

  const filteredPlays = useMemo(() => {
    let list = plays;
    if (filter === "key") {
      list = plays.filter((p) => p.isKeyEvent || p.category === "goal" || p.category === "penalty");
    } else if (filter === "action") {
      list = plays.filter((p) =>
        ["goal", "penalty", "shot", "hit", "faceoff"].includes(p.category)
      );
    }

    if (compact) {
      const cap = maxItems ?? 12;
      return list.slice(0, cap);
    }

    const defaultCap = maxItems ?? 30;
    return expanded ? list : list.slice(0, defaultCap);
  }, [plays, filter, compact, maxItems, expanded]);

  const totalMatching = useMemo(() => {
    if (filter === "key") {
      return plays.filter((p) => p.isKeyEvent || p.category === "goal" || p.category === "penalty").length;
    }
    if (filter === "action") {
      return plays.filter((p) =>
        ["goal", "penalty", "shot", "hit", "faceoff"].includes(p.category)
      ).length;
    }
    return plays.length;
  }, [plays, filter]);

  return (
    <section className={`pbp-feed-card ${compact ? "is-compact" : ""}`}>
      {!compact && (
        <div className="pbp-feed-header">
          <div className="pbp-feed-title-group">
            <span className={`pbp-live-dot ${isLive ? "is-live" : isFinal ? "is-final" : "is-pre"}`} />
            <h2 className="pbp-feed-title">{title}</h2>
            <span className="pbp-count-badge">{plays.length} plays</span>
          </div>

          <div className="pbp-filter-pills" role="tablist" aria-label="Filter play-by-play">
            <button
              type="button"
              role="tab"
              aria-selected={filter === "all"}
              className={`pbp-filter-pill ${filter === "all" ? "active" : ""}`}
              onClick={() => setFilter("all")}
            >
              All
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === "action"}
              className={`pbp-filter-pill ${filter === "action" ? "active" : ""}`}
              onClick={() => setFilter("action")}
            >
              Action
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === "key"}
              className={`pbp-filter-pill ${filter === "key" ? "active" : ""}`}
              onClick={() => setFilter("key")}
            >
              Key Plays
            </button>
          </div>
        </div>
      )}

      {filteredPlays.length === 0 ? (
        <div className="pbp-empty-state">
          {isPre
            ? "Play-by-play will appear here automatically once the puck drops."
            : filter !== "all" && plays.length > 0
              ? "No plays match this filter yet."
              : "Waiting for the next play…"}
        </div>
      ) : (
        <div className={`pbp-list ${compact ? "is-compact" : ""}`}>
          <AnimatePresence initial={false}>
            {filteredPlays.map((play, idx) => {
              const teamColor = play.teamAbbr ? getTeamColor(play.teamAbbr, league) : "#64748B";
              const teamTextColor = play.teamAbbr ? getReadableTeamColor(play.teamAbbr, league) : "#475569";
              const isLatest = idx === 0 && isLive;
              const isGoal = play.category === "goal" || play.type === "goal";
              const isPenalty = play.category === "penalty" || play.type === "penalty";
              const isPeriod = play.category === "period";

              if (isPeriod) {
                return (
                  <motion.div
                    key={`${play.id}-${play.sortOrder}`}
                    layout
                    initial={{ opacity: 0, y: -8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.2, ease: "easeOut" }}
                    className="pbp-period-divider"
                  >
                    <span className="pbp-period-line" aria-hidden="true" />
                    <span className="pbp-period-pill">{play.headline}</span>
                    <span className="pbp-period-line" aria-hidden="true" />
                  </motion.div>
                );
              }

              return (
                <motion.div
                  key={`${play.id}-${play.sortOrder}`}
                  layout
                  initial={{ opacity: 0, y: -10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.22, ease: "easeOut" }}
                  className={`pbp-item ${play.teamAbbr ? "has-team" : ""} ${isGoal ? "is-goal" : ""} ${isPenalty ? "is-penalty" : ""} ${isLatest ? "is-latest" : ""}`}
                  style={
                    {
                      "--pbp-team-color": teamColor,
                      "--pbp-team-text": teamTextColor,
                    } as React.CSSProperties
                  }
                >
                  <div className="pbp-time-col">
                    <span className="pbp-period-tag">{play.periodLabel}</span>
                    <span className="pbp-clock-tag">
                      {play.timeRemaining || play.timeInPeriod || "--:--"}
                    </span>
                  </div>

                  <div className="pbp-icon-col">
                    {play.teamAbbr ? (
                      <div className="pbp-logo-medallion">
                        <img
                          src={getTeamLogoUrl(play.teamAbbr, league)}
                          alt={play.teamAbbr}
                          className="pbp-team-logo"
                          loading="lazy"
                        />
                      </div>
                    ) : (
                      <span className="pbp-icon-fallback">
                        {getCategoryIcon(play.category, play.type)}
                      </span>
                    )}
                  </div>

                  <div className="pbp-content-col">
                    <div className="pbp-headline-row">
                      {isGoal && <span className="pbp-event-tag goal">GOAL</span>}
                      {isPenalty && <span className="pbp-event-tag penalty">PENALTY</span>}
                      {!isGoal && !isPenalty && (
                        <span className="pbp-category-icon" aria-hidden="true">
                          {getCategoryIcon(play.category, play.type)}
                        </span>
                      )}
                      <span className="pbp-headline">{play.headline}</span>
                      {isLatest && <span className="pbp-latest-badge">LATEST</span>}
                    </div>
                    {play.subtext && <div className="pbp-subtext">{play.subtext}</div>}
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}

      {!compact && totalMatching > (maxItems ?? 30) && (
        <div className="pbp-footer-actions">
          <button
            type="button"
            className="btn-secondary pbp-expand-btn"
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded
              ? "Show Recent Plays"
              : `Show All ${totalMatching} Plays`}
          </button>
        </div>
      )}
    </section>
  );
}
