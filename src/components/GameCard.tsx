import { Flame, Pin, Tv } from "lucide-react";
import type { NHLGame } from "../types";
import {
  STATE_COLORS,
  STATE_LABELS,
  getTeamColor,
  getTeamLogoUrl,
  getReadableTeamColor,
  getPeriodClockInfo,
  formatLocalGameTime,
  formatBroadcastNetworks,
} from "../utils/helpers";
import { getRivalry } from "../utils/rivalries";
import { useLeague } from "../context/LeagueContext";

interface GameCardProps {
  game: NHLGame;
  selected: boolean;
  onSelect: (game: NHLGame) => void;
  winProbability?: { homeProb: number; awayProb: number } | null;
  pinned?: boolean;
  onTogglePin?: (game: NHLGame) => void;
}

export function GameCard({ game, selected, onSelect, winProbability, pinned = false, onTogglePin }: GameCardProps) {
  const { league, isPwhl } = useLeague();
  const state = game.gameState;
  const isLive = state === "LIVE" || state === "CRIT";
  const isFinal = state === "FINAL" || state === "OFF" || state === "OVER";
  const isUpcoming = !isLive && !isFinal;
  const label = STATE_LABELS[state] ?? state;
  const color = STATE_COLORS[state] ?? "#64748b";
  const info = getPeriodClockInfo(game.gameState, game.clock, game.periodDescriptor, game.startTimeUTC);

  const wp = winProbability ?? game.winProbability;

  const getWinProb = (): { awayProb: number; homeProb: number } | null => {
    if (isFinal) return null;

    if (wp && wp.homeProb != null && wp.awayProb != null) {
      return {
        homeProb: Math.round(wp.homeProb),
        awayProb: Math.round(wp.awayProb),
      };
    }

    if (isLive && game.homeTeam.score != null && game.awayTeam.score != null) {
      const scoreDiff = game.homeTeam.score - game.awayTeam.score;
      const logit = 0.14 + scoreDiff * 1.35;
      const computedHome = Math.min(99, Math.max(1, Math.round((1 / (1 + Math.exp(-logit))) * 100)));
      return {
        homeProb: computedHome,
        awayProb: 100 - computedHome,
      };
    }

    return null;
  };

  const renderCornerTime = () => {
    if (isLive) {
      if (info.statusType === "intermission" || info.statusType === "period_end") {
        return (
          <span
            className="game-card-corner-time intermission"
            title={`${info.primaryText}${info.timeRemaining ? ` (${info.timeRemaining} remaining)` : ""}`}
          >
            <span className="pulse-dot-amber" />
            {info.shortText}{info.timeRemaining ? ` · ${info.timeRemaining}` : ""}
          </span>
        );
      }

      if (info.timeRemaining) {
        return (
          <span
            className="game-card-corner-time live"
            title={`${info.primaryText} · ${info.timeRemaining} remaining`}
          >
            <span className={info.isRunning ? "pulse-dot-green" : "pause-dot"} />
            {info.shortText} · {info.timeRemaining}
          </span>
        );
      }

      return <span className="game-card-corner-time live">Live</span>;
    }

    if (isFinal) {
      return <span className="game-card-corner-time final">{info.primaryText}</span>;
    }

    if (game.startTimeUTC) {
      const startTime = formatLocalGameTime(game.startTimeUTC);
      const fullLocal = formatLocalGameTime(game.startTimeUTC, true);
      return (
        <span className="game-card-corner-time upcoming" title={`Local start time: ${fullLocal}`}>
          {startTime}
        </span>
      );
    }

    return null;
  };

  const awayAbbr = game.awayTeam.abbrev;
  const homeAbbr = game.homeTeam.abbrev;
  const rivalry = isPwhl ? null : getRivalry(awayAbbr, homeAbbr);
  const broadcasts = !isFinal ? formatBroadcastNetworks(game.tvBroadcasts, 3) : [];
  const awayScore = game.awayTeam.score;
  const homeScore = game.homeTeam.score;
  const hasScore = !isUpcoming && awayScore != null && homeScore != null;
  const awayLead = hasScore && awayScore > homeScore;
  const homeLead = hasScore && homeScore > awayScore;

  const prob = getWinProb();
  const awayColor = getTeamColor(awayAbbr, league);
  const homeColor = getTeamColor(homeAbbr, league);
  const awayTextColor = getReadableTeamColor(awayAbbr, league);
  const homeTextColor = getReadableTeamColor(homeAbbr, league);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(game)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(game);
        }
      }}
      className={`game-card ${selected ? "selected" : ""} ${pinned ? "is-pinned" : ""} ${isLive ? "is-live" : isFinal ? "is-final" : "is-upcoming"}`}
    >
      {/* Top Row: Status Dot + Optional Rivalry Pill on Left, Time + Pin on Right */}
      <div className="game-card-header">
        <div className="game-card-status" title={label} aria-label={label}>
          <span
            className={`status-dot ${isLive ? "pulse" : ""}`}
            style={{ background: color }}
          />
          {rivalry && (
            <span
              className="rivalry-pill"
              title={`${rivalry.name} — ${rivalry.blurb}`}
              aria-label={`Rivalry: ${rivalry.name}`}
            >
              <Flame size={12} />
            </span>
          )}
        </div>
        <div className="game-card-header-right">
          {renderCornerTime()}
          {onTogglePin && (!isFinal || pinned) && (
            <button
              type="button"
              className={`game-card-pin-btn ${pinned ? "pinned" : ""}`}
              title={pinned ? "Unpin from Multi-Rink" : "Pin to Multi-Rink"}
              aria-label={pinned ? `Unpin ${awayAbbr} at ${homeAbbr}` : `Pin ${awayAbbr} at ${homeAbbr} to Multi-Rink`}
              onClick={(e) => {
                e.stopPropagation();
                onTogglePin(game);
              }}
            >
              <Pin size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Middle: Teams & Logos */}
      <div className="game-card-teams">
        <span className="game-card-team-side">
          <img
            src={getTeamLogoUrl(awayAbbr, league, game.awayTeam.logo)}
            alt={awayAbbr}
            className="game-card-team-logo"
          />
          <span>{awayAbbr}</span>
        </span>
        <span className="game-card-at">@</span>
        <span className="game-card-team-side">
          <span>{homeAbbr}</span>
          <img
            src={getTeamLogoUrl(homeAbbr, league, game.homeTeam.logo)}
            alt={homeAbbr}
            className="game-card-team-logo"
          />
        </span>
      </div>

      <div className={`game-card-score ${!hasScore ? "is-upcoming-placeholder" : ""}`}>
        {hasScore ? (
          <>
            <span
              className={awayLead ? "game-card-score-lead" : "game-card-score-trail"}
              style={awayLead ? { color: awayTextColor } : undefined}
            >
              {awayScore}
            </span>
            <span className="game-card-score-sep">–</span>
            <span
              className={homeLead ? "game-card-score-lead" : "game-card-score-trail"}
              style={homeLead ? { color: homeTextColor } : undefined}
            >
              {homeScore}
            </span>
          </>
        ) : (
          <>
            <span className="game-card-score-dash">–</span>
            <span className="game-card-score-sep">·</span>
            <span className="game-card-score-dash">–</span>
          </>
        )}
      </div>

      {/* Bottom: Integrated Win Probability Bar (or uniform spacer on Final cards) */}
      {prob ? (
        <div
          className="game-card-wp-footer"
          title={`Win Probability: ${awayAbbr} ${prob.awayProb}% · ${prob.homeProb}% ${homeAbbr}`}
        >
          <div className="game-card-wp-labels">
            <span style={{ color: awayTextColor }}>{awayAbbr} {prob.awayProb}%</span>
            <span style={{ color: homeTextColor }}>{prob.homeProb}% {homeAbbr}</span>
          </div>
          <div className="game-card-wp-track">
            <div
              className="game-card-wp-fill"
              style={{ width: `${prob.awayProb}%`, backgroundColor: awayColor }}
            />
            <div
              className="game-card-wp-fill"
              style={{ width: `${prob.homeProb}%`, backgroundColor: homeColor }}
            />
          </div>
        </div>
      ) : (
        <div className="game-card-wp-footer is-final-footer" aria-hidden="true">
          <div className="game-card-wp-labels">
            <span style={{ color: awayLead ? awayTextColor : "var(--text-tertiary)" }}>
              {awayLead ? `${awayAbbr} WIN` : awayAbbr}
            </span>
            <span style={{ color: homeLead ? homeTextColor : "var(--text-tertiary)" }}>
              {homeLead ? `${homeAbbr} WIN` : homeAbbr}
            </span>
          </div>
          <div className="game-card-wp-track">
            <div
              className="game-card-wp-fill"
              style={{ width: awayLead ? "100%" : "0%", backgroundColor: awayColor }}
            />
            <div
              className="game-card-wp-fill"
              style={{ width: homeLead ? "100%" : "0%", backgroundColor: homeColor }}
            />
          </div>
        </div>
      )}
      {broadcasts.length > 0 && (
        <div className="game-card-broadcasts" title={`Broadcast: ${broadcasts.join(", ")}`}>
          <Tv size={11} />
          <span>{broadcasts.join(" · ")}</span>
        </div>
      )}
    </div>
  );
}
