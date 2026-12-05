import type { ShootoutInfo, ShootoutAttempt } from "../types";
import { TEAM_COLORS, getReadableTeamColor } from "../utils/helpers";

interface ShootoutTrackerProps {
  shootout: ShootoutInfo;
  awayTeamAbbr: string;
  homeTeamAbbr: string;
  isLive?: boolean;
}

export function ShootoutTracker({
  shootout,
  awayTeamAbbr,
  homeTeamAbbr,
  isLive = false,
}: ShootoutTrackerProps) {
  if (!shootout.isShootout) return null;

  const awayColor = TEAM_COLORS[awayTeamAbbr] || "#0284c7";
  const homeColor = TEAM_COLORS[homeTeamAbbr] || "#0284c7";
  const awayText = getReadableTeamColor(awayTeamAbbr);
  const homeText = getReadableTeamColor(homeTeamAbbr);

  const totalRounds = Math.max(3, shootout.awayAttempts.length, shootout.homeAttempts.length);
  const rounds = Array.from({ length: totalRounds }, (_, i) => i + 1);

  const renderAttemptDot = (attempt: ShootoutAttempt | undefined, teamColor: string, round: number) => {
    if (!attempt) {
      return (
        <span
          key={round}
          className="so-dot pending"
          title={`Round ${round} — Pending`}
        />
      );
    }
    const isGoal = attempt.result === "goal";
    return (
      <span
        key={attempt.eventId ?? round}
        className={`so-dot ${isGoal ? "goal" : "miss"}`}
        style={isGoal ? { backgroundColor: teamColor, borderColor: teamColor } : undefined}
        title={`R${round}: ${attempt.playerName}${attempt.sweaterNumber != null ? ` #${attempt.sweaterNumber}` : ""} — ${isGoal ? "GOAL" : "No goal"}`}
      >
        {isGoal ? "✓" : "✕"}
      </span>
    );
  };

  // Show recent/all shooters as a compact scrollable log below the dots
  const allRounds = rounds
    .map((r) => ({
      round: r,
      away: shootout.awayAttempts[r - 1],
      home: shootout.homeAttempts[r - 1],
    }))
    .filter((row) => row.away || row.home);

  return (
    <div className="so-tracker">
      <div className="so-header">
        <div className="so-title-group">
          {isLive && <span className="pulse-dot-green" />}
          <span className="so-title">SHOOTOUT</span>
        </div>
        <div className="so-score-pill">
          <span style={{ color: awayText }}>{awayTeamAbbr} {shootout.awayGoals}</span>
          <span className="so-score-sep">–</span>
          <span style={{ color: homeText }}>{shootout.homeGoals} {homeTeamAbbr}</span>
        </div>
      </div>

      {/* Round-by-round dot matrix */}
      <div className="so-matrix">
        <div className="so-team-row">
          <span className="so-team-abbr" style={{ color: awayText }}>{awayTeamAbbr}</span>
          <div className="so-dots">
            {rounds.map((r) => renderAttemptDot(shootout.awayAttempts[r - 1], awayColor, r))}
          </div>
          <span className="so-team-total" style={{ color: awayText }}>{shootout.awayGoals}</span>
        </div>
        <div className="so-team-row">
          <span className="so-team-abbr" style={{ color: homeText }}>{homeTeamAbbr}</span>
          <div className="so-dots">
            {rounds.map((r) => renderAttemptDot(shootout.homeAttempts[r - 1], homeColor, r))}
          </div>
          <span className="so-team-total" style={{ color: homeText }}>{shootout.homeGoals}</span>
        </div>
      </div>

      {/* Shooter breakdown */}
      {allRounds.length > 0 && (
        <div className="so-rounds-list">
          {allRounds.map(({ round, away, home }) => (
            <div key={round} className="so-round-row">
              <div className={`so-shooter away ${away?.result === "goal" ? "is-goal" : ""}`}>
                {away ? (
                  <>
                    {away.headshot && <img src={away.headshot} alt="" className="so-shooter-img" />}
                    <span className="so-shooter-name">{away.playerName}</span>
                    <span className={`so-result-tag ${away.result}`}>{away.result === "goal" ? "GOAL" : "MISS"}</span>
                  </>
                ) : (
                  <span className="so-shooter-pending">—</span>
                )}
              </div>
              <span className="so-round-badge">R{round}</span>
              <div className={`so-shooter home ${home?.result === "goal" ? "is-goal" : ""}`}>
                {home ? (
                  <>
                    <span className={`so-result-tag ${home.result}`}>{home.result === "goal" ? "GOAL" : "MISS"}</span>
                    <span className="so-shooter-name">{home.playerName}</span>
                    {home.headshot && <img src={home.headshot} alt="" className="so-shooter-img" />}
                  </>
                ) : (
                  <span className="so-shooter-pending">—</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
