import { CalendarPlus, ChevronRight, Flame, MapPin, Tv } from "lucide-react";
import type { NHLGame } from "../types";
import {
  getTeamColor,
  getTeamLogoUrl,
  getReadableTeamColor,
  getPeriodClockInfo,
  formatLocalGameTime,
  formatBroadcastNetworks,
} from "../utils/helpers";
import { getTeamCityAndMascot } from "../utils/teamsData";
import { PWHL_TEAM_NAME_PARTS } from "../utils/pwhlTeamsData";
import { NHL_TEAMS_METADATA } from "../utils/nhlDivisions";
import { getRivalry } from "../utils/rivalries";
import { useLeague } from "../context/LeagueContext";

interface ScheduleGameRowProps {
  game: NHLGame;
  awayRecord?: string;
  homeRecord?: string;
  onSelect: (game: NHLGame) => void;
}

function toIcsUtc(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function downloadGameIcs(game: NHLGame, awayLabel: string, homeLabel: string, broadcasts: string[]) {
  if (!game.startTimeUTC) return;
  const start = new Date(game.startTimeUTC);
  if (isNaN(start.getTime())) return;
  const end = new Date(start.getTime() + 2.5 * 60 * 60 * 1000);
  const venue = game.venue?.default || "NHL Arena";
  const desc = broadcasts.length > 0 ? `Watch on: ${broadcasts.join(", ")} | Track live on Chel Statz` : "Track live on Chel Statz";

  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Chel Statz//NHL Schedule//EN",
    "BEGIN:VEVENT",
    `UID:chelstatz-game-${game.id}@chelstatz`,
    `DTSTAMP:${toIcsUtc(new Date())}`,
    `DTSTART:${toIcsUtc(start)}`,
    `DTEND:${toIcsUtc(end)}`,
    `SUMMARY:${awayLabel} at ${homeLabel} (NHL)`,
    `LOCATION:${venue}`,
    `DESCRIPTION:${desc}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${game.awayTeam.abbrev}-at-${game.homeTeam.abbrev}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function ScheduleGameRow({
  game,
  awayRecord,
  homeRecord,
  onSelect,
}: ScheduleGameRowProps) {
  const { league, isPwhl } = useLeague();
  const state = (game.gameState || "").toUpperCase();
  const isLive = state === "LIVE" || state === "CRIT";
  const isFinal = state === "FINAL" || state === "OFF" || state === "OVER";
  const isUpcoming = !isLive && !isFinal;

  const awayAbbr = game.awayTeam.abbrev;
  const homeAbbr = game.homeTeam.abbrev;
  const awayScore = game.awayTeam.score;
  const homeScore = game.homeTeam.score;
  const hasScore = !isUpcoming && awayScore != null && homeScore != null;
  const awayLead = hasScore && awayScore > homeScore;
  const homeLead = hasScore && homeScore > awayScore;

  const awayParts = isPwhl
    ? PWHL_TEAM_NAME_PARTS[awayAbbr] || { city: "", mascot: game.awayTeam.name?.default || awayAbbr }
    : getTeamCityAndMascot(awayAbbr, game.awayTeam.name?.default);
  const homeParts = isPwhl
    ? PWHL_TEAM_NAME_PARTS[homeAbbr] || { city: "", mascot: game.homeTeam.name?.default || homeAbbr }
    : getTeamCityAndMascot(homeAbbr, game.homeTeam.name?.default);
  const awayColor = getTeamColor(awayAbbr, league);
  const homeColor = getTeamColor(homeAbbr, league);
  const awayText = getReadableTeamColor(awayAbbr, league);
  const homeText = getReadableTeamColor(homeAbbr, league);

  const info = getPeriodClockInfo(game.gameState, game.clock, game.periodDescriptor, game.startTimeUTC);
  const rivalry = isPwhl ? null : getRivalry(awayAbbr, homeAbbr);
  const broadcasts = !isFinal ? formatBroadcastNetworks(game.tvBroadcasts, 3) : [];
  const venue = game.venue?.default;

  const awayMeta = !isPwhl ? NHL_TEAMS_METADATA[awayAbbr] : undefined;
  const homeMeta = !isPwhl ? NHL_TEAMS_METADATA[homeAbbr] : undefined;
  const sameDivision =
    awayMeta && homeMeta && awayMeta.division === homeMeta.division ? awayMeta.division : null;

  const localTime = formatLocalGameTime(game.startTimeUTC);
  const localTimeFull = formatLocalGameTime(game.startTimeUTC, true);

  return (
    <div
      role="button"
      tabIndex={0}
      className={`sc-row${isLive ? " is-live" : isFinal ? " is-final" : " is-upcoming"}`}
      onClick={() => onSelect(game)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(game);
        }
      }}
    >
      {/* Column 1: Time / Live / Final Status */}
      <div className="sc-row-time">
        {isLive ? (
          <span className={`sc-status-pill live${info.statusType === "intermission" ? " int" : ""}`}>
            <span className={info.statusType === "intermission" ? "pulse-dot-amber" : "pulse-dot-green"} />
            <span>
              {info.shortText}
              {info.timeRemaining ? ` · ${info.timeRemaining}` : ""}
            </span>
          </span>
        ) : isFinal ? (
          <span className="sc-status-pill final">{info.primaryText}</span>
        ) : (
          <span className="sc-time-text" title={`Local puck drop: ${localTimeFull}`}>
            {localTime || "TBD"}
          </span>
        )}
      </div>

      {/* Column 2: Away @ Home Matchup */}
      <div className="sc-row-matchup">
        {/* Away Team */}
        <div className={`sc-team away${awayLead ? " is-lead" : hasScore && !awayLead ? " is-trail" : ""}`}>
          <div className="sc-team-text">
            <span className="sc-team-name">
              <span className="sc-team-mascot">{awayParts.mascot || awayAbbr}</span>
              <span className="sc-team-abbr">{awayAbbr}</span>
            </span>
            {awayRecord && <span className="sc-team-rec">{awayRecord}</span>}
          </div>
          <span
            className="sc-team-logo-wrap"
            style={{ "--team": awayColor } as React.CSSProperties}
          >
            <img
              src={getTeamLogoUrl(awayAbbr, league, game.awayTeam.logo)}
              alt={awayAbbr}
              className="sc-team-logo"
            />
          </span>
        </div>

        {/* Center @ or Score */}
        <div className="sc-center">
          {hasScore ? (
            <div className="sc-scoreline">
              <span className={awayLead ? "lead" : "trail"} style={awayLead ? { color: awayText } : undefined}>
                {awayScore}
              </span>
              <span className="sep">–</span>
              <span className={homeLead ? "lead" : "trail"} style={homeLead ? { color: homeText } : undefined}>
                {homeScore}
              </span>
            </div>
          ) : (
            <span className="sc-at-pill">@</span>
          )}
        </div>

        {/* Home Team */}
        <div className={`sc-team home${homeLead ? " is-lead" : hasScore && !homeLead ? " is-trail" : ""}`}>
          <span
            className="sc-team-logo-wrap"
            style={{ "--team": homeColor } as React.CSSProperties}
          >
            <img
              src={getTeamLogoUrl(homeAbbr, league, game.homeTeam.logo)}
              alt={homeAbbr}
              className="sc-team-logo"
            />
          </span>
          <div className="sc-team-text">
            <span className="sc-team-name">
              <span className="sc-team-mascot">{homeParts.mascot || homeAbbr}</span>
              <span className="sc-team-abbr">{homeAbbr}</span>
            </span>
            {homeRecord && <span className="sc-team-rec">{homeRecord}</span>}
          </div>
        </div>
      </div>

      {/* Column 3: Context (Rivalry / Division) + Venue & Broadcasts */}
      <div className="sc-row-meta">
        <div className="sc-meta-tags">
          {rivalry && (
            <span className="sc-tag rivalry" title={`${rivalry.name} — ${rivalry.blurb}`}>
              <Flame size={11} />
              {rivalry.shortLabel}
            </span>
          )}
          {sameDivision && !rivalry && (
            <span className="sc-tag division" title={`${sameDivision} Division matchup`}>
              {sameDivision}
            </span>
          )}
          {game.gameType === 3 && <span className="sc-tag playoff">Playoffs</span>}
          {game.gameType === 1 && <span className="sc-tag pre">Preseason</span>}
        </div>

        <div className="sc-meta-details">
          {venue && (
            <span className="sc-meta-item" title={venue}>
              <MapPin size={11} />
              <span>{venue}</span>
            </span>
          )}
          {broadcasts.length > 0 && (
            <span className="sc-meta-item tv" title={`Watch on: ${broadcasts.join(", ")}`}>
              <Tv size={11} />
              <span>{broadcasts.join(" · ")}</span>
            </span>
          )}
        </div>
      </div>

      {/* Column 4: Calendar Export & Open Arrow */}
      <div className="sc-row-actions">
        {isUpcoming && game.startTimeUTC && (
          <button
            type="button"
            className="sc-cal-btn"
            title="Add game to calendar (.ics)"
            aria-label={`Add ${awayAbbr} at ${homeAbbr} to calendar`}
            onClick={(e) => {
              e.stopPropagation();
              downloadGameIcs(
                game,
                `${awayParts.city ? awayParts.city + " " : ""}${awayParts.mascot || awayAbbr}`,
                `${homeParts.city ? homeParts.city + " " : ""}${homeParts.mascot || homeAbbr}`,
                broadcasts
              );
            }}
          >
            <CalendarPlus size={15} />
          </button>
        )}
        <ChevronRight size={16} className="sc-row-arrow" />
      </div>
    </div>
  );
}
