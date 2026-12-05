import { useState, useEffect, useMemo } from "react";
import type { PowerPlayInfo, PenaltyInfo, MisconductInfo } from "../types";
import { TEAM_COLORS, getReadableTeamColor } from "../utils/helpers";

interface PenaltyBoxMugshotProps {
  powerPlay: PowerPlayInfo;
  clockRunning?: boolean;
  inIntermission?: boolean;
  isTestPreview?: boolean;
  onDismissTest?: () => void;
}

function formatMMSS(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

interface PenaltyRowProps {
  penalty: PenaltyInfo;
  fallbackTeamAbbr: string;
  ppColor: string;
  isClockRunning: boolean;
  isIntermission: boolean;
  isCompact: boolean;
}

function PenaltyInmateRow({
  penalty,
  fallbackTeamAbbr,
  ppColor,
  isClockRunning,
  isIntermission,
  isCompact,
}: PenaltyRowProps) {
  const [secondsLeft, setSecondsLeft] = useState<number>(() => {
    return penalty.secondsRemaining ?? (penalty.durationMinutes ?? 2) * 60;
  });
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setSecondsLeft(penalty.secondsRemaining ?? (penalty.durationMinutes ?? 2) * 60);
    setImgError(false);
  }, [penalty.eventId, penalty.playerId, penalty.secondsRemaining, penalty.durationMinutes]);

  useEffect(() => {
    if (!isClockRunning || secondsLeft <= 0) return;
    const timer = setInterval(() => {
      setSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [isClockRunning, secondsLeft > 0]);

  if (secondsLeft <= 0) return null;

  const teamAbbr = penalty.teamAbbr || fallbackTeamAbbr;
  const teamTextColor = getReadableTeamColor(teamAbbr);
  const totalDurationSecs = Math.max(1, (penalty.durationMinutes || 2) * 60);
  const progressPct = Math.min(100, Math.max(0, ((totalDurationSecs - secondsLeft) / totalDurationSecs) * 100));

  return (
    <div className={`penalty-card-body${isCompact ? " is-compact" : ""}`}>
      {/* Mugshot Polaroid Frame */}
      <div className="mugshot-frame">
        <div className="mugshot-height-lines" aria-hidden="true">
          <span>6&apos;4&quot;</span>
          <span>6&apos;2&quot;</span>
          <span>6&apos;0&quot;</span>
          <span>5&apos;10&quot;</span>
          <span>5&apos;8&quot;</span>
        </div>
        {!imgError && penalty.headshot ? (
          <img
            src={penalty.headshot}
            alt={penalty.playerName}
            className="mugshot-img"
            onError={() => setImgError(true)}
          />
        ) : (
          <div className="mugshot-placeholder">
            <span className="mugshot-icon">🏒</span>
          </div>
        )}
        <div className="mugshot-placard">
          <span className="placard-inmate-tag">
            {teamAbbr} #{penalty.sweaterNumber ?? "00"}
          </span>
          <span className="placard-name" title={penalty.playerName}>
            {penalty.playerName.toUpperCase()}
          </span>
        </div>
      </div>

      {/* Details & Timer */}
      <div className="penalty-details">
        <div className="penalty-offense-row">
          <div className="penalty-offense-label">OFFENSE</div>
          <div className="penalty-offense-badge">
            {penalty.infraction.toUpperCase()}
          </div>
          {penalty.isMajor && <span className="penalty-type-chip major">MAJOR</span>}
          {penalty.isCoincidental && <span className="penalty-type-chip coincidental">COINCIDENTAL</span>}
        </div>

        <div className="penalty-sentence-text">
          SENTENCED TO {penalty.durationMinutes} MIN
          {penalty.isMajor ? " (DOES NOT END ON GOAL)" : " IN THE BOX"}
        </div>

        {/* Countdown Clock */}
        <div className="penalty-clock-block">
          <div className="penalty-clock-label">
            TIME REMAINING
            {!isClockRunning && (
              <span className="penalty-clock-paused-tag">
                {isIntermission ? " · INT" : " · STOPPED"}
              </span>
            )}
          </div>
          <div className="penalty-clock-digits" style={{ color: secondsLeft <= 30 ? "#dc2626" : "#b45309" }}>
            {formatMMSS(secondsLeft)}
          </div>
          <div className="penalty-progress-track">
            <div
              className="penalty-progress-fill"
              style={{
                width: `${progressPct}%`,
                backgroundColor: secondsLeft <= 30 ? "#ef4444" : ppColor,
              }}
            />
          </div>
        </div>

        <div className="penalty-team-status">
          <span className="sh-team-tag" style={{ color: teamTextColor }}>
            {teamAbbr} · {penalty.isCoincidental ? "OFFSETTING" : penalty.isMajor ? "5-MIN MAJOR" : "SHORT-HANDED"}
          </span>
        </div>
      </div>
    </div>
  );
}

function MisconductStrip({
  misconducts,
  isClockRunning,
}: {
  misconducts: MisconductInfo[];
  isClockRunning: boolean;
}) {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    setTick(0);
  }, [misconducts]);

  useEffect(() => {
    const hasTimed = misconducts.some((m) => !m.isEjection && (m.secondsRemaining ?? 0) > 0);
    if (!hasTimed || !isClockRunning) return;
    const timer = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, [misconducts, isClockRunning]);

  if (!misconducts.length) return null;

  return (
    <div className="penalty-misconduct-section">
      <div className="penalty-misconduct-header">MISCONDUCTS &amp; EJECTIONS</div>
      <div className="penalty-misconduct-list">
        {misconducts.map((m, idx) => {
          const teamTextColor = getReadableTeamColor(m.teamAbbr || "");
          const rem = !m.isEjection && m.secondsRemaining != null ? Math.max(0, m.secondsRemaining - tick) : null;
          return (
            <div key={m.eventId ?? `${m.playerId}-${idx}`} className="penalty-misconduct-row">
              {m.headshot ? (
                <img src={m.headshot} alt={m.playerName} className="misconduct-avatar" />
              ) : (
                <span className="misconduct-avatar-fallback">🏒</span>
              )}
              <div className="misconduct-info">
                <div className="misconduct-name-line">
                  <span className="misconduct-team" style={{ color: teamTextColor }}>
                    {m.teamAbbr || "NHL"}
                  </span>
                  <span className="misconduct-player">
                    {m.playerName}
                    {m.sweaterNumber != null ? ` #${m.sweaterNumber}` : ""}
                  </span>
                </div>
                <div className="misconduct-meta">
                  {m.infraction}
                  {m.period ? ` · P${m.period}` : ""}
                  {m.timeInPeriod ? ` ${m.timeInPeriod}` : ""}
                </div>
              </div>
              {m.isEjection ? (
                <span className="misconduct-badge ejected">EJECTED</span>
              ) : (
                <span className="misconduct-badge timed">
                  10m{rem != null ? ` · ${formatMMSS(rem)}` : ""}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function PenaltyBoxMugshot({
  powerPlay,
  clockRunning,
  inIntermission,
  isTestPreview,
  onDismissTest,
}: PenaltyBoxMugshotProps) {
  const effectiveIntermission = Boolean(inIntermission ?? powerPlay.inIntermission ?? false);
  const isClockRunning = isTestPreview
    ? true
    : Boolean(clockRunning ?? powerPlay.clockRunning ?? false) && !effectiveIntermission;

  const penalties = useMemo<PenaltyInfo[]>(() => {
    if (Array.isArray(powerPlay.penalties) && powerPlay.penalties.length > 0) {
      return powerPlay.penalties;
    }
    return powerPlay.penalty ? [powerPlay.penalty] : [];
  }, [powerPlay.penalties, powerPlay.penalty]);

  const misconducts = powerPlay.misconducts ?? [];

  if (!isTestPreview && penalties.length === 0 && misconducts.length === 0) {
    return null;
  }

  const shTeamAbbr = powerPlay.shortHandedTeamAbbr || penalties[0]?.teamAbbr || "DEF";
  const ppTeamAbbr = powerPlay.ppTeamAbbr || "OFF";
  const shColor = TEAM_COLORS[shTeamAbbr] || "#dc2626";
  const ppColor = TEAM_COLORS[ppTeamAbbr] || "#b45309";
  const ppTextColor = getReadableTeamColor(ppTeamAbbr);

  const isFourOnFour = Boolean(powerPlay.isFourOnFour || powerPlay.advantage === "4-on-4");
  const isThreeOnThree = powerPlay.advantage === "3-on-3";

  let statusTagText = `${ppTeamAbbr} POWER PLAY (${powerPlay.advantage || "5-on-4"})`;
  let statusTagStyle: React.CSSProperties = {
    color: ppTextColor,
    borderColor: `${ppColor}55`,
    backgroundColor: `${ppColor}16`,
  };

  if (powerPlay.hasPowerPlay && ppTeamAbbr) {
    statusTagText = `${ppTeamAbbr} POWER PLAY (${powerPlay.advantage || "5-on-4"})`;
  } else if (isFourOnFour) {
    statusTagText = "4-ON-4 EVEN STRENGTH";
    statusTagStyle = {
      color: "#d97706",
      borderColor: "rgba(217, 119, 6, 0.45)",
      backgroundColor: "rgba(217, 119, 6, 0.14)",
    };
  } else if (isThreeOnThree) {
    statusTagText = "3-ON-3 EVEN STRENGTH";
    statusTagStyle = {
      color: "#d97706",
      borderColor: "rgba(217, 119, 6, 0.45)",
      backgroundColor: "rgba(217, 119, 6, 0.14)",
    };
  } else if (penalties.length > 0) {
    statusTagText = "COINCIDENTAL · 5-ON-5";
    statusTagStyle = {
      color: "#64748b",
      borderColor: "rgba(100, 116, 139, 0.4)",
      backgroundColor: "rgba(100, 116, 139, 0.12)",
    };
  } else {
    statusTagText = "DISCIPLINARY LOG";
    statusTagStyle = {
      color: "#dc2626",
      borderColor: "rgba(220, 38, 38, 0.4)",
      backgroundColor: "rgba(220, 38, 38, 0.12)",
    };
  }

  return (
    <div className="penalty-mugshot-container">
      <div className="penalty-mugshot-card" style={{ borderColor: `${shColor}88` }}>
        {/* Caution stripe header */}
        <div className="penalty-card-header">
          <div className="penalty-header-left">
            <span className="siren-dot" />
            <span className="penalty-header-title">
              PENALTY BOX{penalties.length > 1 ? ` (${penalties.length})` : ""}
            </span>
          </div>
          <div className="penalty-header-right">
            <span className="pp-advantage-tag" style={statusTagStyle}>
              {statusTagText}
            </span>
            {isTestPreview && (
              <button
                className="penalty-dismiss-btn"
                onClick={onDismissTest}
                title="Close test preview"
                aria-label="Close"
              >
                ✕
              </button>
            )}
          </div>
        </div>

        {/* Active Box Penalties (1 or multiple stacked/side-by-side) */}
        {penalties.length > 0 && (
          <div className={`penalty-inmates-grid${penalties.length > 1 ? " multi" : ""}`}>
            {penalties.map((pen, idx) => (
              <PenaltyInmateRow
                key={pen.eventId ?? `${pen.playerId}-${idx}`}
                penalty={pen}
                fallbackTeamAbbr={shTeamAbbr}
                ppColor={ppColor}
                isClockRunning={isClockRunning}
                isIntermission={effectiveIntermission}
                isCompact={penalties.length > 1}
              />
            ))}
          </div>
        )}

        {/* Misconducts & Game Ejections */}
        <MisconductStrip misconducts={misconducts} isClockRunning={isClockRunning} />
      </div>
    </div>
  );
}
