import { useEffect, useState, useCallback } from "react";
import { useAuth } from "../context/AuthContext";
import { useLeague } from "../context/LeagueContext";
import { useNavigate } from "react-router-dom";
import { Star, Flame, Trophy, Calendar, Sparkles, ChevronDown, MoveHorizontal } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { NHL_TEAMS_METADATA } from "../utils/nhlDivisions";
import { PWHL_TEAM_BY_ABBREV } from "../utils/pwhlTeamsData";
import { parseFavoriteKey } from "../utils/leagues";
import { formatLocalDateString, isGameActiveLive, shiftDate, todayDateString, getReadableTeamColor, getTeamLogoUrl } from "../utils/helpers";
import { API_BASE } from "../utils/api";
import type { StandingItem } from "../types";

interface TailoredFeedData {
  favorites: string[];
  upcomingGames: any[];
  recentGames: any[];
  standings: StandingItem[];
}

interface FollowedTeamsWidgetProps {
  onSelectGame?: (game: any, date: string) => void;
  isGameSelected?: boolean;
}

const FOLLOWED_HUB_STORAGE_KEY = "chelstatz_followed_hub_expanded";

export function FollowedTeamsWidget({ onSelectGame, isGameSelected = false }: FollowedTeamsWidgetProps) {
  const { user, favorites, toggleFavorite, openAuthModal } = useAuth();
  const { league, config, isPwhl, leaguePath } = useLeague();
  const leagueFavorites = favorites
    .map(parseFavoriteKey)
    .filter((f) => f.league === league)
    .map((f) => f.abbrev);
  const leagueFavsKey = leagueFavorites.join(",");
  const navigate = useNavigate();
  const [feedData, setFeedData] = useState<TailoredFeedData | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [isManuallyExpanded, setIsManuallyExpanded] = useState<boolean | null>(() => {
    try {
      const saved = localStorage.getItem(FOLLOWED_HUB_STORAGE_KEY);
      if (saved === "true") return true;
      if (saved === "false") return false;
      return null;
    } catch {
      return null;
    }
  });

  // Auto-collapse when a game is selected, unless user manually toggled it
  const isCollapsed = isManuallyExpanded !== null ? !isManuallyExpanded : isGameSelected;

  const handleToggleCollapse = useCallback(() => {
    const nextExpanded = isCollapsed;
    setIsManuallyExpanded(nextExpanded);
    try {
      localStorage.setItem(FOLLOWED_HUB_STORAGE_KEY, String(nextExpanded));
    } catch {
      // ignore storage errors
    }
  }, [isCollapsed]);

  const fetchFeed = useCallback(async () => {
    const activeFavs = leagueFavsKey ? leagueFavsKey.split(",") : [];
    setFeedData(null);
    if (activeFavs.length === 0) {
      return;
    }
    setLoading(true);
    try {
      const token = localStorage.getItem("chelstatz_jwt_token");
      if (token) {
        const res = await fetch(`${API_BASE}/user/tailored-feed?league=${league}`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (res.ok) {
          const data = await res.json();
          // Only accept backend tailored-feed if it matches the requested league
          // (protects against stale/unrestarted backends that ignore ?league=pwhl)
          if (data?.league === league || (!isPwhl && !data?.league)) {
            setFeedData(data);
            return;
          }
        }
      }

      const todayStr = todayDateString();
      const pastWeekDate = shiftDate(todayStr, -7);
      const curSchedUrl = isPwhl
        ? `${API_BASE}/pwhl/schedule/${todayStr}`
        : `${API_BASE}/schedule-week/now`;
      const [standingsRes, scheduleRes, pastScheduleRes] = await Promise.all([
        fetch(`${API_BASE}${config.apiPrefix}/standings/now`),
        fetch(curSchedUrl),
        fetch(`${API_BASE}${config.apiPrefix}/schedule/${pastWeekDate}`)
      ]);

      const favSet = new Set(activeFavs);
      let favStandings: StandingItem[] = [];
      const upcoming: any[] = [];
      const recent: any[] = [];
      const seenIds = new Set<number>();

      if (standingsRes.ok) {
        const sData = await standingsRes.json();
        favStandings = (sData.standings || []).filter((s: StandingItem) =>
          favSet.has(s.teamAbbrev?.default)
        );
      }

      const combinedDays: any[] = [];
      if (pastScheduleRes.ok) {
        const pastData = await pastScheduleRes.json();
        combinedDays.push(...(pastData.gameWeek || []));
      }
      if (scheduleRes.ok) {
        const schData = await scheduleRes.json();
        combinedDays.push(...(schData.gameWeek || []));
      }

      for (const day of combinedDays) {
        for (const game of day.games || []) {
          if (seenIds.has(game.id)) continue;
          seenIds.add(game.id);
          const away = game.awayTeam?.abbrev;
          const home = game.homeTeam?.abbrev;
          if (favSet.has(away) || favSet.has(home)) {
            const st = (game.gameState || "").toUpperCase();
            if (st === "FINAL" || st === "OFF" || st === "OVER") {
              recent.push({ ...game, gameDate: day.date });
            } else {
              upcoming.push({ ...game, gameDate: day.date });
            }
          }
        }
      }

      recent.sort((a, b) => (b.gameDate || "").localeCompare(a.gameDate || "") || (b.startTimeUTC || "").localeCompare(a.startTimeUTC || ""));
      upcoming.sort((a, b) => (a.gameDate || "").localeCompare(b.gameDate || "") || (a.startTimeUTC || "").localeCompare(b.startTimeUTC || ""));

      setFeedData({
        favorites: activeFavs,
        upcomingGames: upcoming.slice(0, 6),
        recentGames: recent.slice(0, 6),
        standings: favStandings
      });
    } catch (e) {
      console.error("Error fetching followed teams feed:", e);
    } finally {
      setLoading(false);
    }
  }, [leagueFavsKey, league, isPwhl, config.apiPrefix]);

  useEffect(() => {
    fetchFeed();
  }, [fetchFeed]);

  if (leagueFavorites.length === 0) {
    if (isGameSelected) return null; // Don't show empty promo if user is actively watching a game

    return (
      <div className="followed-hub-empty">
        <div className="followed-hub-empty-content">
          <div className="followed-hub-icon">
            <Sparkles size={24} className="text-accent" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-primary">Customize Your {config.name} Hub</h3>
            <p className="text-sm text-secondary">
              Pick your favorite {config.name} teams to unlock a personalized live tracker, upcoming match alerts, and xG momentum stats.
            </p>
          </div>
        </div>
        <div className="followed-hub-empty-actions">
          <button className="btn-secondary text-sm" onClick={() => navigate(leaguePath("/teams"), { state: { fromAddFollowed: true } })}>
            Browse Teams
          </button>
          {!user && (
            <button className="btn-primary text-sm" onClick={() => openAuthModal("register")}>
              Create Account
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={`followed-hub ${isCollapsed ? 'followed-hub-collapsed' : ''}`}>
      <div className="followed-hub-header">
        <div className="followed-hub-title-group" onClick={handleToggleCollapse} role="button" tabIndex={0}>
          <Star className="text-amber fill-amber" size={18} />
          <h2 className="followed-hub-title">
            {user ? `${user.username}'s ${config.name} Teams` : `Your Followed ${config.name} Teams`}
          </h2>
          <span className="badge-count">{leagueFavorites.length}</span>
        </div>

        <div className="followed-hub-chips-wrapper">
          <div className="followed-hub-chips">
            {leagueFavorites.map((abbr) => {
              const teamName = isPwhl
                ? PWHL_TEAM_BY_ABBREV[abbr]?.teamName || abbr
                : NHL_TEAMS_METADATA[abbr]?.name || abbr;
              return (
                <span key={`${league}-${abbr}`} className="followed-chip" title={teamName}>
                  <img
                    src={getTeamLogoUrl(abbr, league)}
                    alt={abbr}
                    className="followed-chip-logo"
                    onError={(e) => {
                      (e.target as HTMLElement).style.display = "none";
                    }}
                  />
                  <span className="font-semibold">{abbr}</span>
                  <button
                    className="chip-remove"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleFavorite(abbr, league);
                    }}
                    title={`Unfollow ${abbr}`}
                  >
                    &times;
                  </button>
                </span>
              );
            })}
            <button className="add-team-chip" onClick={() => navigate(leaguePath("/teams"), { state: { fromAddFollowed: true } })}>
              + Add Team
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
            <button
              className="followed-hub-toggle-btn"
              onClick={handleToggleCollapse}
              title={isCollapsed ? "Expand Hub" : "Collapse Hub"}
              aria-label={isCollapsed ? "Expand Hub" : "Collapse Hub"}
            >
              <ChevronDown size={18} className={`followed-hub-chevron ${!isCollapsed ? 'open' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {!isCollapsed && (
          <motion.div
            key="followed-hub-content"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.28, ease: [0.4, 0, 0.2, 1] }}
            style={{ overflow: "hidden" }}
            className="followed-hub-content"
          >
            {loading && <div className="p-3 text-xs text-secondary">Updating feed for followed teams...</div>}

            {feedData && (
              <div className="followed-hub-grid">
                {/* Upcoming Games Column */}
                <div className="followed-card">
                  <div className="followed-card-header">
                    <Calendar size={15} />
                    <span>Upcoming Matchups</span>
                  </div>
                  <div className="followed-games-list">
                    {feedData.upcomingGames.length === 0 ? (
                      <div className="text-xs text-secondary p-3">No upcoming games scheduled this week.</div>
                    ) : (
                      feedData.upcomingGames.map((game) => {
                        const isLive = isGameActiveLive(game) || game.gameState === "LIVE" || game.gameState === "CRIT";
                        let startTime: string | null = null;
                        if (game.startTimeUTC) {
                          const d = new Date(game.startTimeUTC);
                          if (!isNaN(d.getTime())) {
                            startTime = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
                          }
                        }

                        return (
                          <div
                            key={game.id}
                            className="followed-game-item"
                            onClick={() => {
                              if (onSelectGame) {
                                onSelectGame(game, game.gameDate);
                              } else {
                                navigate(leaguePath(""), { state: { selectedGame: game, selectedDate: game.gameDate } });
                              }
                            }}
                          >
                            <div className="followed-game-teams">
                              <div className="followed-team-row">
                                <img
                                  src={getTeamLogoUrl(game.awayTeam?.abbrev, league, game.awayTeam?.logo)}
                                  alt={game.awayTeam?.abbrev}
                                  className="followed-game-team-logo"
                                />
                                <span className="followed-game-team-abbr">{game.awayTeam?.abbrev}</span>
                              </div>
                              <span className="followed-game-at">@</span>
                              <div className="followed-team-row">
                                <img
                                  src={getTeamLogoUrl(game.homeTeam?.abbrev, league, game.homeTeam?.logo)}
                                  alt={game.homeTeam?.abbrev}
                                  className="followed-game-team-logo"
                                />
                                <span className="followed-game-team-abbr">{game.homeTeam?.abbrev}</span>
                              </div>
                            </div>
                            <div className="followed-game-meta">
                              <span className="text-xs text-secondary">{formatLocalDateString(game.gameDate, { month: 'numeric', day: 'numeric' })}</span>
                              {isLive ? (
                                <span className="badge-live">
                                  <span className="badge-live-dot" />
                                  LIVE
                                </span>
                              ) : (
                                startTime && <span className="text-xs text-secondary">{startTime}</span>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Recent Results Column */}
                <div className="followed-card">
                  <div className="followed-card-header">
                    <Flame size={15} />
                    <span>Recent Results</span>
                  </div>
                  <div className="followed-games-list">
                    {feedData.recentGames.length === 0 ? (
                      <div className="text-xs text-secondary p-3">No completed games yet this week.</div>
                    ) : (
                      feedData.recentGames.map((game) => {
                        const awayAbbr = game.awayTeam?.abbrev;
                        const homeAbbr = game.homeTeam?.abbrev;
                        const awayFav = leagueFavorites.includes(awayAbbr);
                        const homeFav = leagueFavorites.includes(homeAbbr);
                        const homeScore = game.homeTeam?.score ?? 0;
                        const awayScore = game.awayTeam?.score ?? 0;
                        const awayWon = awayScore > homeScore;
                        const homeWon = homeScore > awayScore;

                        // Show W/L pill if exactly one of the two teams is followed
                        let outcome: "W" | "L" | null = null;
                        if (awayFav && !homeFav) outcome = awayWon ? "W" : "L";
                        else if (homeFav && !awayFav) outcome = homeWon ? "W" : "L";

                        return (
                          <div
                            key={game.id}
                            className="followed-game-item followed-result-item"
                            onClick={() => {
                              if (onSelectGame) {
                                onSelectGame(game, game.gameDate);
                              } else {
                                navigate(leaguePath(""), { state: { selectedGame: game, selectedDate: game.gameDate } });
                              }
                            }}
                          >
                            <div className="followed-result-matchup">
                              <div className={`followed-result-team ${awayWon ? "winner" : "loser"} ${awayFav ? "is-fav" : ""}`}>
                                <img
                                  src={getTeamLogoUrl(awayAbbr, league, game.awayTeam?.logo)}
                                  alt={awayAbbr}
                                  className="followed-result-logo"
                                />
                                <span className="followed-result-abbr">{awayAbbr}</span>
                                <span
                                  className="followed-result-score"
                                  style={awayWon ? { color: getReadableTeamColor(awayAbbr, league) } : undefined}
                                >
                                  {awayScore}
                                </span>
                              </div>
                              <span className="followed-result-sep">–</span>
                              <div className={`followed-result-team ${homeWon ? "winner" : "loser"} ${homeFav ? "is-fav" : ""}`}>
                                <span
                                  className="followed-result-score"
                                  style={homeWon ? { color: getReadableTeamColor(homeAbbr, league) } : undefined}
                                >
                                  {homeScore}
                                </span>
                                <span className="followed-result-abbr">{homeAbbr}</span>
                                <img
                                  src={getTeamLogoUrl(homeAbbr, league, game.homeTeam?.logo)}
                                  alt={homeAbbr}
                                  className="followed-result-logo"
                                />
                              </div>
                            </div>
                            <div className="followed-game-meta">
                              <span className="text-xs text-secondary">
                                {formatLocalDateString(game.gameDate, { month: "numeric", day: "numeric" })}
                              </span>
                              <div className="followed-result-badges">
                                {outcome && (
                                  <span className={`result-outcome-pill ${outcome === "W" ? "win" : "loss"}`}>
                                    {outcome}
                                  </span>
                                )}
                                <span className="badge-final">FINAL</span>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Standings Snapshot */}
                <div className="followed-card">
                  <div className="followed-card-header">
                    <Trophy size={15} />
                    <span>Standings Snapshot</span>
                  </div>
                  <div className="followed-standings-list">
                    {feedData.standings.length === 0 ? (
                      <div className="text-xs text-secondary p-3">Loading standings...</div>
                    ) : (
                      feedData.standings.map((team) => {
                        const abbr = team.teamAbbrev?.default || "";
                        const commonName = team.teamCommonName?.default || abbr;
                        return (
                          <div key={abbr} className="followed-standing-row">
                            <div className="followed-standing-team-info">
                              <img src={team.teamLogo} alt={abbr} className="followed-standing-logo" />
                              <div className="followed-standing-names">
                                <span className="followed-standing-abbr">{abbr}</span>
                                <span className="followed-standing-fullname">{commonName}</span>
                              </div>
                            </div>
                            <div className="followed-standing-stats">
                              <span className="standing-record">{team.wins}-{team.losses}-{team.otLosses}</span>
                              <span className="standing-pts">{team.points} <span className="standing-pts-label">PTS</span></span>
                              <span className="standing-div">({team.divisionAbbrev})</span>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            )}

            {feedData && (
              <div className="mobile-swipe-indicator">
                <MoveHorizontal size={14} />
                <span>Swipe for more</span>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
