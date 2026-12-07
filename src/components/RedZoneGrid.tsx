import { Maximize2, PinOff, Radio, Trash2, Zap } from "lucide-react";
import type { NHLGame } from "../types";
import type { GameLivePayload } from "../hooks/useLiveSync";
import { useInterpolatedClock } from "../hooks/useInterpolatedClock";
import { getTeamLogoUrl, getPeriodClockInfo, getReadableTeamColor, getTeamColor } from "../utils/helpers";
import { useLeague } from "../context/LeagueContext";
import { PlayByPlayFeed } from "./PlayByPlayFeed";

interface RedZoneGridProps {
  pinnedGames: NHLGame[];
  livePayloads: Record<string, GameLivePayload>;
  onUnpin: (gameId: number) => void;
  onClearAll: () => void;
  onPinAllLive: () => void;
  hasUnpinnedLiveGames: boolean;
  onExpandGame: (game: NHLGame) => void;
  isConnected: boolean;
}

interface RedZoneCardProps {
  game: NHLGame;
  payload?: GameLivePayload;
  onUnpin: (gameId: number) => void;
  onExpand: (game: NHLGame) => void;
}

function RedZoneGameCard({ game, payload, onUnpin, onExpand }: RedZoneCardProps) {
  const { league } = useLeague();
  const box = payload?.boxscore;
  const gameState = box?.gameState || payload?.gameState || game.gameState;
  const stateUpper = (gameState || "").toUpperCase();
  const isLive = stateUpper === "LIVE" || stateUpper === "CRIT";
  const isFinal = ["FINAL", "OFF", "OVER"].includes(stateUpper);
  const isPre = !isLive && !isFinal;

  const rawClock = payload?.clock || box?.clock || game.clock;
  const smoothClock = useInterpolatedClock(rawClock, gameState);
  const periodDescriptor = payload?.periodDescriptor || box?.periodDescriptor || game.periodDescriptor;
  const info = getPeriodClockInfo(gameState, smoothClock, periodDescriptor, game.startTimeUTC);

  const awayAbbr = box?.awayTeam?.abbrev || game.awayTeam.abbrev;
  const homeAbbr = box?.homeTeam?.abbrev || game.homeTeam.abbrev;
  const awayScore = box?.awayTeam?.score ?? game.awayTeam.score ?? 0;
  const homeScore = box?.homeTeam?.score ?? game.homeTeam.score ?? 0;
  const awaySog = box?.awayTeam?.sog ?? 0;
  const homeSog = box?.homeTeam?.sog ?? 0;

  const awayColor = getTeamColor(awayAbbr, league);
  const homeColor = getTeamColor(homeAbbr, league);
  const awayTextColor = getReadableTeamColor(awayAbbr, league);
  const homeTextColor = getReadableTeamColor(homeAbbr, league);

  const wp = payload?.winProbability ?? game.winProbability;
  const awayProb = wp ? Math.round(wp.awayProb) : 50;
  const homeProb = wp ? Math.round(wp.homeProb) : 50;

  const powerPlay = payload?.powerPlay;
  const hasPP = Boolean(isLive && powerPlay?.hasPowerPlay);
  const plays = payload?.playByPlay ?? [];
  const latestPlay = plays[0];

  const isCrunchTime =
    isLive &&
    !smoothClock?.inIntermission &&
    ((periodDescriptor?.number ?? 1) >= 3) &&
    (smoothClock?.secondsRemaining ?? 999) <= 120;

  const isRecentGoal = isLive && latestPlay?.category === "goal";
  const isHot = hasPP || isCrunchTime || isRecentGoal;

  return (
    <article className={`redzone-card ${isHot ? "is-hot" : ""} ${isLive ? "is-live" : ""}`}>
      {/* Compact Scoreboard Header */}
      <div className="redzone-scoreboard">
        <div className="redzone-card-topbar">
          <div className="redzone-status-cluster">
            {isLive ? (
              <span className={`redzone-clock-pill ${info.statusType === "intermission" ? "intermission" : "live"}`}>
                <span className={`clock-dot ${info.isRunning ? "running" : info.statusType === "intermission" ? "intermission" : "stopped"}`} />
                <span>{info.shortText}</span>
                {info.timeRemaining && (
                  <>
                    <span className="redzone-sep">·</span>
                    <span className="redzone-digits">{info.timeRemaining}</span>
                  </>
                )}
              </span>
            ) : (
              <span className={`redzone-clock-pill ${isFinal ? "final" : "pre"}`}>
                {info.primaryText}
              </span>
            )}

            {hasPP && (
              <span className="redzone-alert-pill pp">
                <Zap size={11} />
                {powerPlay?.ppTeamAbbr} PP {powerPlay?.advantage}
              </span>
            )}
            {!hasPP && isCrunchTime && (
              <span className="redzone-alert-pill crunch">CRUNCH TIME</span>
            )}
          </div>

          <div className="redzone-card-actions">
            <button
              type="button"
              className="redzone-icon-btn"
              title="Open full game view"
              aria-label={`Open full view for ${awayAbbr} at ${homeAbbr}`}
              onClick={() => onExpand(game)}
            >
              <Maximize2 size={14} />
            </button>
            <button
              type="button"
              className="redzone-icon-btn unpin"
              title="Unpin game"
              aria-label={`Unpin ${awayAbbr} at ${homeAbbr}`}
              onClick={() => onUnpin(game.id)}
            >
              <PinOff size={14} />
            </button>
          </div>
        </div>

        {/* Scoreline */}
        <div className="redzone-matchup-row">
          <div className="redzone-team-side away">
            <img
              src={getTeamLogoUrl(awayAbbr, league, game.awayTeam.logo)}
              alt={awayAbbr}
              className="redzone-team-logo"
            />
            <div className="redzone-team-meta">
              <span className="redzone-team-abbr" style={{ color: awayTextColor }}>
                {awayAbbr}
              </span>
              {!isPre && <span className="redzone-team-sog">{awaySog} SOG</span>}
            </div>
            <span className="redzone-score-val">{isPre ? "–" : awayScore}</span>
          </div>

          <span className="redzone-score-divider">@</span>

          <div className="redzone-team-side home">
            <span className="redzone-score-val">{isPre ? "–" : homeScore}</span>
            <div className="redzone-team-meta home">
              <span className="redzone-team-abbr" style={{ color: homeTextColor }}>
                {homeAbbr}
              </span>
              {!isPre && <span className="redzone-team-sog">{homeSog} SOG</span>}
            </div>
            <img
              src={getTeamLogoUrl(homeAbbr, league, game.homeTeam.logo)}
              alt={homeAbbr}
              className="redzone-team-logo"
            />
          </div>
        </div>

        {/* Compact Win Probability Bar */}
        {wp && !isFinal && (
          <div className="redzone-wp-bar" title={`Win Prob: ${awayAbbr} ${awayProb}% · ${homeProb}% ${homeAbbr}`}>
            <div className="redzone-wp-fill" style={{ width: `${awayProb}%`, backgroundColor: awayColor }} />
            <div className="redzone-wp-fill" style={{ width: `${homeProb}%`, backgroundColor: homeColor }} />
          </div>
        )}
      </div>

      {/* Live Play-by-Play Feed underneath */}
      <div className="redzone-feed-wrap">
        <PlayByPlayFeed
          plays={plays}
          gameState={gameState}
          isLive={isLive}
          compact
          maxItems={12}
        />
      </div>
    </article>
  );
}

export function RedZoneGrid({
  pinnedGames,
  livePayloads,
  onUnpin,
  onClearAll,
  onPinAllLive,
  hasUnpinnedLiveGames,
  onExpandGame,
  isConnected,
}: RedZoneGridProps) {
  return (
    <section className="redzone-section">
      <div className="redzone-toolbar">
        <div className="redzone-title-group">
          <span className="redzone-badge">
            <Radio size={14} />
            MULTI-RINK
          </span>
          <h2 className="redzone-heading">
            Live Game Feed ({pinnedGames.length})
          </h2>
          {isConnected && (
            <span className="redzone-sync-tag">
              <span className="pulse-dot-green" />
              3s Live Sync
            </span>
          )}
        </div>

        <div className="redzone-toolbar-actions">
          {hasUnpinnedLiveGames && (
            <button type="button" className="btn-primary redzone-action-btn" onClick={onPinAllLive}>
              Pin All Live
            </button>
          )}
          {pinnedGames.length > 0 && (
            <button type="button" className="btn-secondary redzone-action-btn" onClick={onClearAll}>
              <Trash2 size={14} />
              Clear Pins
            </button>
          )}
        </div>
      </div>

      {pinnedGames.length === 0 ? (
        <div className="redzone-empty-state">
          <p className="redzone-empty-title">No games pinned yet</p>
          <p className="redzone-empty-sub">
            Click the pin icon on any game card above to track multiple live scoreboards and play-by-play feeds side by side.
          </p>
          {hasUnpinnedLiveGames && (
            <button type="button" className="btn-primary" onClick={onPinAllLive}>
              Pin All Live Games Now
            </button>
          )}
        </div>
      ) : (
        <div className={`redzone-grid count-${Math.min(pinnedGames.length, 3)}`}>
          {pinnedGames.map((game) => (
            <RedZoneGameCard
              key={game.id}
              game={game}
              payload={livePayloads[String(game.id)]}
              onUnpin={onUnpin}
              onExpand={onExpandGame}
            />
          ))}
        </div>
      )}
    </section>
  );
}
