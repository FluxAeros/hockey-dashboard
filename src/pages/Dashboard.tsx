import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import type {
  NHLGame,
  Shot,
  PlayEvent,
  MatchupsResponse,
  GameStats,
  TimeoutsInfo,
  PowerPlayInfo,
  ShootoutInfo,
  GameInsights,
  TeamRankingEntry,
  InjuryItem,
  NewsArticleItem,
  LifetimeMatchup,
} from "../types";
import { todayDateString, shiftDate, formatGameScheduleDateTime, isGameActiveLive, getPeriodClockInfo } from "../utils/helpers";
import { GameCard } from "../components/GameCard";
import { HockeyRink } from "../components/HockeyRink";
import { Scoreboard } from "../components/Scoreboard";
import { GameInsightsPanel } from "../components/GameInsightsPanel";
import { NewsFeedCard } from "../components/NewsFeedCard";
import { PlayByPlayFeed } from "../components/PlayByPlayFeed";
import { RedZoneGrid } from "../components/RedZoneGrid";
import { FollowedTeamsWidget } from "../components/FollowedTeamsWidget";
import { ChevronLeft, ChevronRight, ChevronDown, ChevronUp, Radio } from "lucide-react";
import { DatePicker } from "../components/DatePicker";
import { NHL_TEAMS_METADATA } from "../utils/nhlDivisions";
import { PWHL_TEAM_BY_ABBREV } from "../utils/pwhlTeamsData";
import { getTeamColor, getTeamLogoUrl } from "../utils/helpers";
import { GoalCelebration } from "../components/GoalCelebration";
import { API_BASE } from "../utils/api";
import { useLiveSync, type GameLivePayload } from "../hooks/useLiveSync";
import { useAuth } from "../context/AuthContext";
import { useLeague } from "../context/LeagueContext";
import { parseFavoriteKey } from "../utils/leagues";
import { notifyFeedEvent } from "../utils/pushNotifications";

const REFRESH_INTERVAL = 4000;
const PINNED_STORAGE_KEY = "chelstatz_pinned_games";
const MAX_PINNED_GAMES = 6;

function resolveTeamFullName(team: any, fallbackAbbr: string, isPwhl = false): string {
  if (team?.name?.default) return team.name.default;
  if (team?.placeName?.default && team?.commonName?.default) {
    return `${team.placeName.default} ${team.commonName.default}`;
  }
  const abbr = (team?.abbrev || fallbackAbbr || "").toUpperCase();
  if (isPwhl && abbr && PWHL_TEAM_BY_ABBREV[abbr]) {
    return PWHL_TEAM_BY_ABBREV[abbr].teamName;
  }
  if (abbr && NHL_TEAMS_METADATA[abbr]) {
    return NHL_TEAMS_METADATA[abbr].name;
  }
  return team?.commonName?.default || abbr || "Team";
}

export default function Dashboard() {
  const location = useLocation();
  const navigate = useNavigate();
  const { favorites } = useAuth();
  const { league, config, isPwhl, leaguePath } = useLeague();
  const seenNotifyEventIdsRef = useRef<Record<string, Set<string>>>({});
  const scheduleGamesRef = useRef<NHLGame[]>([]);
  
  const [selectedDate, setSelectedDate] = useState<string>(() => {
    return location.state?.selectedDate || sessionStorage.getItem("dashboard_date") || todayDateString();
  });

  useEffect(() => {
    sessionStorage.setItem("dashboard_date", selectedDate);
  }, [selectedDate]);
  const [scheduleGames, setScheduleGames] = useState<NHLGame[]>([]);
  scheduleGamesRef.current = scheduleGames;
  const [scheduleWeek, setScheduleWeek] = useState<any[]>([]);
  const [nextStartDate, setNextStartDate] = useState<string | null>(null);
  const [scheduleLoading, setScheduleLoading] = useState<boolean>(false);
  const [scheduleError, setScheduleError] = useState<string | null>(null);

  const [selectedGame, setSelectedGame] = useState<NHLGame | null>(null);
  const [shots, setShots] = useState<Shot[]>([]);
  const shotsCountRef = useRef<number>(0);
  shotsCountRef.current = shots.length;
  const [playByPlay, setPlayByPlay] = useState<PlayEvent[]>([]);
  const [pinnedGameIds, setPinnedGameIds] = useState<number[]>(() => {
    try {
      const raw = localStorage.getItem(PINNED_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "number") : [];
    } catch {
      return [];
    }
  });
  const [redZoneMode, setRedZoneMode] = useState<boolean>(false);
  const [pinnedLiveData, setPinnedLiveData] = useState<Record<string, GameLivePayload>>({});

  useEffect(() => {
    try {
      localStorage.setItem(PINNED_STORAGE_KEY, JSON.stringify(pinnedGameIds));
    } catch {
      // ignore storage errors
    }
  }, [pinnedGameIds]);
  const [homeTeamId, setHomeTeamId] = useState<number | null>(null);
  const [homeTeamName, setHomeTeamName] = useState<string>("Home");
  const [awayTeamName, setAwayTeamName] = useState<string>("Away");
  const [homeTeamAbbr, setHomeTeamAbbr] = useState<string>("HOME");
  const [awayTeamAbbr, setAwayTeamAbbr] = useState<string>("AWAY");
  const [gameStatus, setGameStatus] = useState<"idle" | "loading" | "live" | "error">("idle");
  const [statusMsg, setStatusMsg] = useState<string>("");
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [countdown, setCountdown] = useState<number>(REFRESH_INTERVAL / 1000);
  const [isLive, setIsLive] = useState<boolean>(false);
  const [pollingActive, setPollingActive] = useState<boolean>(false);
  const [gamesCollapsed, setGamesCollapsed] = useState<boolean>(false);
  const [matchups, setMatchups] = useState<MatchupsResponse | null>(null);
  const [gameClock, setGameClock] = useState<{
    timeRemaining?: string;
    secondsRemaining?: number;
    running?: boolean;
    inIntermission?: boolean;
  } | null>(null);
  const [periodDescriptor, setPeriodDescriptor] = useState<{
    number?: number;
    periodType?: string;
  } | null>(null);

  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const [winProbability, setWinProbability] = useState<{ homeProb: number, awayProb: number } | null>(null);
  const [timeouts, setTimeouts] = useState<TimeoutsInfo | null>(null);
  const [powerPlay, setPowerPlay] = useState<PowerPlayInfo | null>(null);
  const [shootout, setShootout] = useState<ShootoutInfo | null>(null);
  const [gameInsights, setGameInsights] = useState<GameInsights | null>(null);
  const [teamRankings, setTeamRankings] = useState<Record<string, TeamRankingEntry>>({});
  const [lifetimeMatchup, setLifetimeMatchup] = useState<LifetimeMatchup | null>(null);
  const [gameInjuries, setGameInjuries] = useState<{ away: InjuryItem[]; home: InjuryItem[] }>({ away: [], home: [] });
  const [newsArticles, setNewsArticles] = useState<NewsArticleItem[]>([]);
  const [newsLoading, setNewsLoading] = useState<boolean>(false);
  const [newsFilterFavs, setNewsFilterFavs] = useState<boolean>(false);
  const [testPenaltyPreview, setTestPenaltyPreview] = useState(false);
  const [officialScore, setOfficialScore] = useState<{ homeGoals: number, awayGoals: number, homeShots: number, awayShots: number } | null>(null);

  const leagueFavorites = useMemo(
    () =>
      favorites
        .map(parseFavoriteKey)
        .filter((f) => f.league === league)
        .map((f) => f.abbrev),
    [favorites, league]
  );

  useEffect(() => {
    if (!config.hasTeamRankings) {
      setTeamRankings({});
      return;
    }
    let cancelled = false;
    setTeamRankings({});
    fetch(`${API_BASE}${config.apiPrefix}/team-rankings`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d?.rankings) setTeamRankings(d.rankings);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [config.hasTeamRankings, config.apiPrefix]);

  // Load league or followed-team news for the slate view (with retry on cold start / RSS refresh)
  const leagueFavsKey = leagueFavorites.join(",");
  useEffect(() => {
    if (!config.hasNews) {
      setNewsArticles([]);
      setNewsLoading(false);
      return;
    }
    let cancelled = false;
    setNewsArticles([]);
    setNewsLoading(true);
    const filteringByFavs = newsFilterFavs && leagueFavorites.length > 0;
    const qs = filteringByFavs ? `?teams=${leagueFavsKey}&limit=6` : "?limit=6";

    const loadNews = async () => {
      const maxAttempts = 4;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (cancelled) return;
        try {
          const res = await fetch(`${API_BASE}${config.apiPrefix}/news${qs}`);
          if (res.ok) {
            const d = await res.json();
            // Guard against cross-league contamination
            if (d?.league && d.league !== league) continue;
            const list = Array.isArray(d?.articles) ? d.articles : [];
            if (cancelled) return;
            // If league-wide news came back empty on cold startup, retry once RSS finishes populating
            if (list.length > 0 || filteringByFavs || attempt === maxAttempts - 1) {
              setNewsArticles(list);
              setNewsLoading(false);
              return;
            }
          }
        } catch {
          // retry below
        }
        if (attempt < maxAttempts - 1) {
          await new Promise((resolve) => setTimeout(resolve, 1200 * (attempt + 1)));
        }
      }
      if (!cancelled) {
        setNewsArticles([]);
        setNewsLoading(false);
      }
    };

    loadNews();
    return () => {
      cancelled = true;
    };
  }, [newsFilterFavs, leagueFavsKey, config.hasNews, config.apiPrefix, league]);

  // Load multi-season H2H & injury reports whenever a game matchup is active
  useEffect(() => {
    if (
      !selectedGame ||
      !awayTeamAbbr ||
      !homeTeamAbbr ||
      awayTeamAbbr === "AWAY" ||
      homeTeamAbbr === "HOME"
    ) {
      setLifetimeMatchup(null);
      setGameInjuries({ away: [], home: [] });
      return;
    }
    let cancelled = false;
    if (config.hasLifetimeMatchup) {
      fetch(`${API_BASE}${config.apiPrefix}/matchup/lifetime/${awayTeamAbbr}/${homeTeamAbbr}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d: LifetimeMatchup | null) => {
          if (!cancelled && d?.teams) setLifetimeMatchup(d);
        })
        .catch(() => {});
    } else {
      setLifetimeMatchup(null);
    }

    if (config.hasInjuries) {
      Promise.all([
        fetch(`${API_BASE}/injuries?team=${awayTeamAbbr}`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch(`${API_BASE}/injuries?team=${homeTeamAbbr}`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]).then(([awayRes, homeRes]) => {
        if (!cancelled) {
          setGameInjuries({
            away: Array.isArray(awayRes?.injuries) ? awayRes.injuries : [],
            home: Array.isArray(homeRes?.injuries) ? homeRes.injuries : [],
          });
        }
      });
    } else {
      setGameInjuries({ away: [], home: [] });
    }

    return () => {
      cancelled = true;
    };
  }, [selectedGame?.id, awayTeamAbbr, homeTeamAbbr, config.hasInjuries, config.hasLifetimeMatchup, config.apiPrefix]);

  // Goal celebration state
  const [goalCelebration, setGoalCelebration] = useState<{ visible: boolean; teamAbbr: string; teamName: string } | null>(null);
  const prevScoreRef = useRef<{ homeGoals: number; awayGoals: number } | null>(null);

  const stopPolling = useCallback(() => {
    if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = null; }
    if (countdownRef.current) { clearInterval(countdownRef.current); countdownRef.current = null; }
    setPollingActive(false);
  }, []);

  const deselectGame = useCallback(() => {
    stopPolling();
    setSelectedGame(null);
    setShots([]);
    setPlayByPlay([]);
    setHomeTeamId(null);
    setHomeTeamName("Home");
    setAwayTeamName("Away");
    setHomeTeamAbbr("HOME");
    setAwayTeamAbbr("AWAY");
    setGameStatus("idle");
    setStatusMsg("");
    setWinProbability(null);
    setOfficialScore(null);
    setGoalCelebration(null);
    setMatchups(null);
    setShootout(null);
    setGameInsights(null);
    setGameClock(null);
    setPeriodDescriptor(null);
    setGamesCollapsed(false);
    prevScoreRef.current = null;
  }, [stopPolling]);

  const handleDateChange = useCallback((newDate: string) => {
    if (newDate === selectedDate) return;
    deselectGame();
    setSelectedDate(newDate);
  }, [selectedDate, deselectGame]);

  const scheduleReqIdRef = useRef<number>(0);

  const fetchSchedule = useCallback(async (date: string) => {
    const reqId = ++scheduleReqIdRef.current;
    setScheduleLoading(true);
    setScheduleError(null);
    setScheduleWeek([]);
    setNextStartDate(null);

    const maxAttempts = 4;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const res = await fetch(`${API_BASE}${config.apiPrefix}/schedule/${date}`);
        if (!res.ok) throw new Error(`Schedule fetch failed (${res.status})`);
        const data = await res.json() as { games: NHLGame[], gameWeek: any[], nextStartDate?: string };
        if (reqId !== scheduleReqIdRef.current) return;

        const games = data.games ?? [];
        setScheduleGames(games);
        setScheduleWeek(data.gameWeek ?? []);
        setNextStartDate(data.nextStartDate ?? null);
        if (!games.length) {
          setScheduleError("No games scheduled for this date.");
        } else {
          setScheduleError(null);
        }
        setScheduleLoading(false);
        return;
      } catch {
        if (reqId !== scheduleReqIdRef.current) return;
        if (attempt < maxAttempts - 1) {
          const delayMs = 700 * (attempt + 1);
          await new Promise(resolve => setTimeout(resolve, delayMs));
        } else {
          setScheduleError(`Could not load schedule from ${config.name} API.`);
          setScheduleLoading(false);
        }
      }
    }
  }, [config.apiPrefix, config.name]);

  // Reset active game state when switching between NHL and PWHL
  useEffect(() => {
    deselectGame();
    setScheduleGames([]);
    setRedZoneMode(false);
  }, [league, deselectGame]);

  useEffect(() => {
    fetchSchedule(selectedDate);
  }, [selectedDate, fetchSchedule]);

  // Preload team logo SVGs to prevent image decode/fetch jank during goal celebration
  useEffect(() => {
    if (!selectedGame) return;
    const homeAbbr = selectedGame.homeTeam?.abbrev;
    const awayAbbr = selectedGame.awayTeam?.abbrev;
    [homeAbbr, awayAbbr].forEach((abbr) => {
      if (abbr) {
        const img = new Image();
        img.src = getTeamLogoUrl(abbr, league);
      }
    });
  }, [selectedGame]);

  const handleScheduleUpdate = useCallback((games: NHLGame[]) => {
    setScheduleGames(games);
    if (games.length > 0) {
      setScheduleError(null);
      setScheduleLoading(false);
    }
    if (selectedGame) {
      const match = games.find(g => g.id === selectedGame.id);
      if (match) {
        const liveNow = isGameActiveLive(match, match.gameState);
        setIsLive(liveNow);
        if (match.clock) setGameClock(match.clock);
        if (match.periodDescriptor) setPeriodDescriptor(match.periodDescriptor);
      }
    }
  }, [selectedGame]);

  const pinnedGamesForDate = useMemo(() => {
    const idSet = new Set(pinnedGameIds);
    return scheduleGames.filter((g) => idSet.has(g.id));
  }, [scheduleGames, pinnedGameIds]);

  const unpinnedLiveGames = useMemo(() => {
    const idSet = new Set(pinnedGameIds);
    return scheduleGames.filter((g) => isGameActiveLive(g, g.gameState) && !idSet.has(g.id));
  }, [scheduleGames, pinnedGameIds]);

  const handleTogglePin = useCallback((game: NHLGame) => {
    setPinnedGameIds((prev) => {
      if (prev.includes(game.id)) {
        return prev.filter((id) => id !== game.id);
      }
      if (prev.length >= MAX_PINNED_GAMES) {
        return [...prev.slice(1), game.id];
      }
      return [...prev, game.id];
    });
  }, []);

  const handleUnpin = useCallback((gameId: number) => {
    setPinnedGameIds((prev) => prev.filter((id) => id !== gameId));
  }, []);

  const handlePinAllLive = useCallback(() => {
    const liveIds = scheduleGames
      .filter((g) => isGameActiveLive(g, g.gameState))
      .slice(0, MAX_PINNED_GAMES)
      .map((g) => g.id);
    if (liveIds.length > 0) {
      setPinnedGameIds((prev) => {
        const merged = Array.from(new Set([...prev, ...liveIds]));
        return merged.slice(0, MAX_PINNED_GAMES);
      });
      setRedZoneMode(true);
      setGamesCollapsed(true);
    }
  }, [scheduleGames]);

  const handleGameUpdate = useCallback((payload: GameLivePayload, incomingGameId: string) => {
    // Always keep pinned multi-game payloads up to date (never overwrite with empty arrays on transient hiccups)
    setPinnedLiveData((prev) => ({
      ...prev,
      [incomingGameId]: {
        ...(prev[incomingGameId] || { shots: [] }),
        ...payload,
        shots: payload.shots && payload.shots.length > 0 ? payload.shots : (prev[incomingGameId]?.shots ?? []),
        playByPlay:
          payload.playByPlay && payload.playByPlay.length > 0
            ? payload.playByPlay
            : (prev[incomingGameId]?.playByPlay ?? []),
      },
    }));

    const box = payload.boxscore;
    const activeClock = payload.clock || box?.clock;
    const activePdesc = payload.periodDescriptor || box?.periodDescriptor;
    const updatedState = box?.gameState || payload.gameState;

    // Trigger rich browser/SW notifications for newly arrived goals & period-start events
    // for the user's followed teams (deduplicated with server Web Push via shared event tag)
    if (Array.isArray(payload.playByPlay) && payload.playByPlay.length > 0) {
      const relevant = payload.playByPlay.filter(
        (p) => p.type === "goal" || p.type === "period-start"
      );
      const currentKeys = new Set(relevant.map((p) => `${p.type}:${p.id}`));
      const existingSeen = seenNotifyEventIdsRef.current[incomingGameId];

      if (!existingSeen) {
        // Seed on first payload for this game so historical plays don't trigger alerts
        seenNotifyEventIdsRef.current[incomingGameId] = currentKeys;
      } else {
        const newEvents = [...relevant]
          .reverse()
          .filter((p) => !existingSeen.has(`${p.type}:${p.id}`));
        currentKeys.forEach((k) => existingSeen.add(k));

        if (newEvents.length > 0) {
          const schedMatch = scheduleGamesRef.current.find((g) => String(g.id) === incomingGameId);
          const awayAbbr = (box?.awayTeam?.abbrev || schedMatch?.awayTeam?.abbrev || "").toUpperCase();
          const homeAbbr = (box?.homeTeam?.abbrev || schedMatch?.homeTeam?.abbrev || "").toUpperCase();
          const awayScore = box?.awayTeam?.score ?? schedMatch?.awayTeam?.score ?? 0;
          const homeScore = box?.homeTeam?.score ?? schedMatch?.homeTeam?.score ?? 0;

          const favSet = new Set(favorites.map((f) => f.toUpperCase()));
          const matchesFollowed =
            favSet.size === 0 || (awayAbbr && favSet.has(awayAbbr)) || (homeAbbr && favSet.has(homeAbbr));

          if (matchesFollowed && awayAbbr && homeAbbr) {
            for (const play of newEvents) {
              notifyFeedEvent({
                gameId: incomingGameId,
                play,
                awayAbbr,
                homeAbbr,
                awayScore,
                homeScore,
              });
            }
          }
        }
      }
    }

    // Keep schedule card synced for any game receiving live updates
    if (box?.homeTeam && box?.awayTeam) {
      const updatedHome = box.homeTeam.score ?? 0;
      const updatedAway = box.awayTeam.score ?? 0;
      setScheduleGames((prevGames) =>
        prevGames.map((g) => {
          if (String(g.id) === incomingGameId) {
            return {
              ...g,
              gameState: updatedState || g.gameState,
              clock: activeClock || g.clock,
              periodDescriptor: activePdesc || g.periodDescriptor,
              awayTeam: { ...g.awayTeam, score: updatedAway },
              homeTeam: { ...g.homeTeam, score: updatedHome },
              winProbability: payload.winProbability !== undefined ? payload.winProbability : g.winProbability,
            };
          }
          return g;
        })
      );
    }

    if (!selectedGame || String(selectedGame.id) !== incomingGameId) return;

    if (payload.shots && payload.shots.length > 0) {
      setShots(payload.shots);
    }
    if (payload.playByPlay && payload.playByPlay.length > 0) {
      setPlayByPlay(payload.playByPlay);
    }
    if (payload.winProbability !== undefined && payload.winProbability !== null) {
      setWinProbability(payload.winProbability);
    }
    if (payload.timeouts) {
      setTimeouts(payload.timeouts);
    }
    if (payload.powerPlay !== undefined) {
      setPowerPlay(payload.powerPlay);
    }
    if (payload.shootout !== undefined) {
      setShootout(payload.shootout);
    }

    const currentGameState = updatedState || selectedGame.gameState;

    if (activeClock) {
      setGameClock(activeClock);
    }
    if (activePdesc) {
      setPeriodDescriptor(activePdesc);
    }

    // Keep selectedGame synced with live gameState, clock, and period
    setSelectedGame(prev => prev ? {
      ...prev,
      gameState: currentGameState,
      clock: activeClock || prev.clock,
      periodDescriptor: activePdesc || prev.periodDescriptor,
    } : null);

    if (box?.homeTeam?.id) {
      setHomeTeamId(box.homeTeam.id);
    } else if (selectedGame.homeTeam?.id) {
      setHomeTeamId(selectedGame.homeTeam.id);
    }

    if (box?.homeTeam && box?.awayTeam) {
      const newHome = box.homeTeam.score ?? 0;
      const newAway = box.awayTeam.score ?? 0;
      const homeAbbr = box.homeTeam.abbrev ?? selectedGame.homeTeam?.abbrev ?? "HOME";
      const awayAbbr = box.awayTeam.abbrev ?? selectedGame.awayTeam?.abbrev ?? "AWAY";
      const homeFullName = resolveTeamFullName(box.homeTeam, homeAbbr, isPwhl);
      const awayFullName = resolveTeamFullName(box.awayTeam, awayAbbr, isPwhl);

      setHomeTeamName(homeFullName);
      setAwayTeamName(awayFullName);
      setHomeTeamAbbr(homeAbbr);
      setAwayTeamAbbr(awayAbbr);

      const prev = prevScoreRef.current;
      if (prev !== null) {
        if (newHome > prev.homeGoals) {
          requestAnimationFrame(() => {
            setGoalCelebration({ visible: true, teamAbbr: homeAbbr, teamName: homeFullName });
          });
        } else if (newAway > prev.awayGoals) {
          requestAnimationFrame(() => {
            setGoalCelebration({ visible: true, teamAbbr: awayAbbr, teamName: awayFullName });
          });
        }
      }
      prevScoreRef.current = { homeGoals: newHome, awayGoals: newAway };

      setOfficialScore({
        homeGoals: newHome,
        awayGoals: newAway,
        homeShots: box.homeTeam.sog ?? 0,
        awayShots: box.awayTeam.sog ?? 0,
      });

      setSelectedGame(prev => prev ? {
        ...prev,
        gameState: currentGameState,
        clock: activeClock || prev.clock,
        periodDescriptor: activePdesc || prev.periodDescriptor,
        awayTeam: { ...prev.awayTeam, score: newAway },
        homeTeam: { ...prev.homeTeam, score: newHome },
      } : null);
    }

    const gameIsLive = isGameActiveLive({ ...selectedGame, gameState: currentGameState }, currentGameState);
    setIsLive(gameIsLive);
    setLastUpdated(new Date());
    setGameStatus("live");

    const shotCount = (payload.shots && payload.shots.length > 0) ? payload.shots.length : shots.length;
    const info = getPeriodClockInfo(currentGameState, activeClock || gameClock, activePdesc || periodDescriptor, selectedGame.startTimeUTC);
    if (gameIsLive) {
      if (info.statusType === "intermission") {
        setStatusMsg(`${info.primaryText}${info.nextPeriodLabel ? ` · ${info.nextPeriodLabel}` : ""} · ${shotCount} shots (Live)`);
      } else if (info.timeRemaining) {
        setStatusMsg(`${info.primaryText} · ${info.timeRemaining} · ${shotCount} shots (Live)`);
      } else {
        setStatusMsg(shotCount > 0 ? `${shotCount} shots recorded (Live)` : "Game is live · Waiting for first shot");
      }
    } else if (["OVER", "OFF", "FINAL"].includes(currentGameState)) {
      setStatusMsg(`Final · ${shotCount} shots recorded · Polling paused`);
    }
  }, [selectedGame, shots.length, gameClock, periodDescriptor, favorites]);

  const subscribedLiveIds = useMemo(() => {
    const ids = new Set<number>();
    if (redZoneMode) {
      pinnedGamesForDate.forEach((g) => ids.add(g.id));
    }
    // Also subscribe to live games for followed teams when alerts are enabled
    const alertsEnabled =
      typeof window !== "undefined" &&
      localStorage.getItem("chelstatz_goal_alerts_enabled") === "true";
    if (alertsEnabled && favorites.length > 0) {
      const favSet = new Set(favorites.map((f) => f.toUpperCase()));
      for (const g of scheduleGames) {
        if (!isGameActiveLive(g, g.gameState)) continue;
        const away = (g.awayTeam?.abbrev || "").toUpperCase();
        const home = (g.homeTeam?.abbrev || "").toUpperCase();
        if (favSet.has(away) || favSet.has(home)) {
          ids.add(g.id);
        }
      }
    }
    return Array.from(ids);
  }, [redZoneMode, pinnedGamesForDate, scheduleGames, favorites]);

  const { isConnected } = useLiveSync({
    league,
    date: selectedDate,
    gameId: !redZoneMode ? (selectedGame?.id ?? null) : null,
    gameIds: subscribedLiveIds,
    onScheduleUpdate: handleScheduleUpdate,
    onGameUpdate: handleGameUpdate,
    enabled: config.hasWebSocketSync,
  });

  // Prime initial data for pinned games in RedZone mode so feeds appear immediately
  useEffect(() => {
    if (!redZoneMode || pinnedGamesForDate.length === 0) return;
    let cancelled = false;

    const loadPinned = async (gid: string) => {
      try {
        const [xgRes, boxRes] = await Promise.allSettled([
          fetch(`${API_BASE}${config.apiPrefix}/game/${gid}`, { cache: "no-store" }),
          fetch(`${API_BASE}${config.apiPrefix}/boxscore/${gid}`, { cache: "no-store" }),
        ]);
        if (cancelled) return;
        const xgData = xgRes.status === "fulfilled" && xgRes.value.ok ? await xgRes.value.json() : null;
        const boxData = boxRes.status === "fulfilled" && boxRes.value.ok ? await boxRes.value.json() : null;
        if (cancelled || (!xgData && !boxData)) return;

        setPinnedLiveData((prev) => ({
          ...prev,
          [gid]: {
            shots: xgData?.shots ?? prev[gid]?.shots ?? [],
            playByPlay: xgData?.playByPlay ?? prev[gid]?.playByPlay ?? [],
            winProbability: xgData?.winProbability ?? prev[gid]?.winProbability,
            gameState: boxData?.gameState || xgData?.gameState || prev[gid]?.gameState,
            clock: boxData?.clock || xgData?.clock || prev[gid]?.clock,
            periodDescriptor: boxData?.periodDescriptor || xgData?.periodDescriptor || prev[gid]?.periodDescriptor,
            timeouts: xgData?.timeouts ?? prev[gid]?.timeouts,
            powerPlay: xgData?.powerPlay ?? prev[gid]?.powerPlay,
            boxscore: boxData ?? prev[gid]?.boxscore,
          },
        }));
      } catch {
        // ignore individual pinned fetch failure
      }
    };

    for (const g of pinnedGamesForDate) {
      const gid = String(g.id);
      const existing = pinnedLiveData[gid];
      if (!existing || !existing.playByPlay || existing.playByPlay.length === 0) {
        loadPinned(gid);
      }
    }

    return () => {
      cancelled = true;
    };
  }, [redZoneMode, pinnedGamesForDate, isConnected]);

  // Stop HTTP polling whenever WebSocket live sync connects, and recover schedule if initial load failed
  useEffect(() => {
    if (isConnected) {
      stopPolling();
      if (scheduleError?.startsWith("Could not load schedule")) {
        fetchSchedule(selectedDate);
      }
    }
  }, [isConnected, stopPolling, scheduleError, selectedDate, fetchSchedule]);

  // Background fallback schedule polling if WebSocket is offline or if schedule failed to load
  useEffect(() => {
    const hasApiError = Boolean(scheduleError?.startsWith("Could not load schedule"));
    if (isConnected && !hasApiError) return;
    const timer = setInterval(() => {
      fetchSchedule(selectedDate);
    }, hasApiError ? 5000 : 12000);
    return () => clearInterval(timer);
  }, [selectedDate, isConnected, scheduleError, fetchSchedule]);

  const fetchGameData = useCallback(async (game: NHLGame): Promise<boolean> => {
    const gid = String(game.id);
    try {
      // 1. Fetch live game stats & boxscore concurrently for fast render
      const [xgRes, boxRes] = await Promise.allSettled([
        fetch(`${API_BASE}${config.apiPrefix}/game/${gid}`, { cache: "no-store" }),
        fetch(`${API_BASE}${config.apiPrefix}/boxscore/${gid}`, { cache: "no-store" })
      ]);

      // 2. Fetch matchups & game insights asynchronously in background without blocking win probability
      if (config.hasMatchups) {
        fetch(`${API_BASE}${config.apiPrefix}/matchups/${gid}`, { cache: "no-store" })
          .then(res => res.ok ? res.json() : null)
          .then(matchData => {
            if (matchData && matchData.team1 && matchData.team2) {
              setMatchups(matchData);
            }
          })
          .catch(err => console.warn("Failed to load matchups in background", err));
      }

      if (config.hasGameInsights) {
        fetch(`${API_BASE}${config.apiPrefix}/game/${gid}/insights`, { cache: "no-store" })
          .then(res => res.ok ? res.json() : null)
          .then((insData: GameInsights | null) => {
            if (insData && String(insData.gameId) === String(gid)) {
              setGameInsights(insData);
            }
          })
          .catch(err => console.warn("Failed to load game insights", err));
      }

      let newShots: Shot[] | null = null;
      let newPlays: PlayEvent[] | null = null;
      if (xgRes.status === "fulfilled" && xgRes.value.ok) {
        try {
          const xgData = await xgRes.value.json() as {
            shots: Shot[];
            playByPlay?: PlayEvent[];
            winProbability?: { homeProb: number, awayProb: number };
            timeouts?: TimeoutsInfo;
            powerPlay?: PowerPlayInfo;
            shootout?: ShootoutInfo | null;
          };
          newShots = xgData.shots ?? [];
          newPlays = xgData.playByPlay ?? [];
          if (xgData.winProbability) {
            setWinProbability(xgData.winProbability);
          }
          if (xgData.timeouts) {
            setTimeouts(xgData.timeouts);
          }
          if (xgData.powerPlay !== undefined) {
            setPowerPlay(xgData.powerPlay);
          }
          if (xgData.shootout !== undefined) {
            setShootout(xgData.shootout);
          }
        } catch (e) {
          console.warn("Failed to parse xg data", e);
        }
      } else {
        console.warn("xG fetch failed");
      }
      
      let actualHomeId: number | null = game.homeTeam?.id ?? null; 
      let currentGameState = game.gameState;

      if (boxRes.status === "fulfilled" && boxRes.value.ok) {
        try {
          const boxData = await boxRes.value.json() as {
            homeTeam?: { id: number, abbrev: string, name?: { default: string }, score?: number, sog?: number };
            awayTeam?: { id: number, abbrev: string, name?: { default: string }, score?: number, sog?: number };
            gameState?: string;
            clock?: {
              timeRemaining?: string;
              secondsRemaining?: number;
              running?: boolean;
              inIntermission?: boolean;
            };
            periodDescriptor?: {
              number?: number;
              periodType?: string;
            };
          };
          if (boxData.gameState) {
            currentGameState = boxData.gameState;
          }
          if (boxData.clock) {
            setGameClock(boxData.clock);
          }
          if (boxData.periodDescriptor) {
            setPeriodDescriptor(boxData.periodDescriptor);
          }
          if (boxData.homeTeam) {
            actualHomeId = boxData.homeTeam.id ?? actualHomeId;
            setHomeTeamName(resolveTeamFullName(boxData.homeTeam, boxData.homeTeam.abbrev ?? game.homeTeam?.abbrev ?? "Home", isPwhl));
            setHomeTeamAbbr(boxData.homeTeam.abbrev ?? game.homeTeam?.abbrev ?? "HOME");
            setHomeTeamId(actualHomeId);
          }
          if (boxData.awayTeam) {
            setAwayTeamName(resolveTeamFullName(boxData.awayTeam, boxData.awayTeam.abbrev ?? game.awayTeam?.abbrev ?? "Away", isPwhl));
            setAwayTeamAbbr(boxData.awayTeam.abbrev ?? game.awayTeam?.abbrev ?? "AWAY");
          }
          if (boxData.homeTeam && boxData.awayTeam) {
            const newHome = boxData.homeTeam.score ?? 0;
            const newAway = boxData.awayTeam.score ?? 0;
            const homeAbbr = boxData.homeTeam.abbrev ?? game.homeTeam?.abbrev ?? "HOME";
            const awayAbbr = boxData.awayTeam.abbrev ?? game.awayTeam?.abbrev ?? "AWAY";
            const homeFullName = resolveTeamFullName(boxData.homeTeam, homeAbbr, isPwhl);
            const awayFullName = resolveTeamFullName(boxData.awayTeam, awayAbbr, isPwhl);

            // Goal detection: compare against previous known score
            const prev = prevScoreRef.current;
            if (prev !== null) {
              if (newHome > prev.homeGoals) {
                requestAnimationFrame(() => {
                  setGoalCelebration({ visible: true, teamAbbr: homeAbbr, teamName: homeFullName });
                });
              } else if (newAway > prev.awayGoals) {
                requestAnimationFrame(() => {
                  setGoalCelebration({ visible: true, teamAbbr: awayAbbr, teamName: awayFullName });
                });
              }
            }
            prevScoreRef.current = { homeGoals: newHome, awayGoals: newAway };

            setOfficialScore({
              homeGoals: newHome,
              awayGoals: newAway,
              homeShots: boxData.homeTeam.sog ?? 0,
              awayShots: boxData.awayTeam.sog ?? 0
            });

            // Dynamically update game card in scheduleGames and selectedGame
            setSelectedGame(prev => prev && prev.id === game.id ? {
              ...prev,
              gameState: currentGameState,
              clock: boxData.clock || prev.clock,
              periodDescriptor: boxData.periodDescriptor || prev.periodDescriptor,
              awayTeam: { ...prev.awayTeam, score: newAway },
              homeTeam: { ...prev.homeTeam, score: newHome }
            } : prev);

            const isUnstarted = ["FUT", "PRE"].includes((currentGameState || "").toUpperCase());
            setScheduleGames(prevGames => prevGames.map(g => {
              if (g.id === game.id) {
                return {
                  ...g,
                  gameState: currentGameState,
                  clock: boxData.clock || g.clock,
                  periodDescriptor: boxData.periodDescriptor || g.periodDescriptor,
                  awayTeam: isUnstarted ? g.awayTeam : { ...g.awayTeam, score: newAway },
                  homeTeam: isUnstarted ? g.homeTeam : { ...g.homeTeam, score: newHome }
                };
              }
              return g;
            }));
          }
        } catch (e) {
          console.warn("Failed to parse boxscore data", e);
        }
      } else {
        setHomeTeamId(actualHomeId);
      }

      if (newShots && newShots.length && actualHomeId === null) {
        const ids = [...new Set(newShots.map(s => s.team_id).filter((id): id is number => id !== null))];
        if (ids.length) {
          actualHomeId = ids[0];
          setHomeTeamId(actualHomeId);
        }
      }

      if (newShots !== null) {
        setShots((prev) => (newShots!.length > 0 || prev.length === 0 ? newShots! : prev));
      }
      if (newPlays !== null) {
        setPlayByPlay((prev) => (newPlays!.length > 0 || prev.length === 0 ? newPlays! : prev));
      }
      setLastUpdated(new Date());
      setGameStatus("live");

      const effectiveShotCount = newShots && newShots.length > 0 ? newShots.length : shotsCountRef.current;
      const gameIsLive = isGameActiveLive({ ...game, gameState: currentGameState }, currentGameState);
      setIsLive(gameIsLive);

      // Determine clear informative status message referencing schedule & game state
      const isFinal = ["OVER", "OFF", "FINAL"].includes(currentGameState);
      const scheduledTimeStr = formatGameScheduleDateTime(game.startTimeUTC);

      if (gameIsLive) {
        setStatusMsg(effectiveShotCount ? `${effectiveShotCount} shots recorded (Live)` : "Game is live · Waiting for first shot");
      } else if (isFinal) {
        setStatusMsg(`Final · ${effectiveShotCount} shots recorded · Polling paused`);
      } else if (scheduledTimeStr) {
        const startTime = game.startTimeUTC ? new Date(game.startTimeUTC).getTime() : 0;
        if (startTime && Date.now() < startTime) {
          setStatusMsg(`Scheduled for ${scheduledTimeStr} · Polling paused until game starts`);
        } else {
          setStatusMsg(`Scheduled for ${scheduledTimeStr} · Pre-game · Polling paused`);
        }
      } else {
        setStatusMsg(effectiveShotCount ? `${effectiveShotCount} shots loaded · Polling paused` : "Game scheduled · Pre-game");
      }

      return gameIsLive;
    } catch (err) {
      setGameStatus("error");
      setStatusMsg("Cannot reach FastAPI server at localhost:8000. Is it running?");
      return false;
    }
  }, [config.apiPrefix, config.hasMatchups, config.hasGameInsights, isPwhl]);

  const startPolling = useCallback((game: NHLGame) => {
    stopPolling();
    setCountdown(REFRESH_INTERVAL / 1000);
    setPollingActive(true);
    intervalRef.current = setInterval(async () => {
      const stillLive = await fetchGameData(game);
      if (!stillLive) {
        stopPolling();
      } else {
        setCountdown(REFRESH_INTERVAL / 1000);
      }
    }, REFRESH_INTERVAL);
    countdownRef.current = setInterval(() => {
      setCountdown(prev => Math.max(0, prev - 1));
    }, 1000);
  }, [fetchGameData, stopPolling]);

  const handleSelectGame = useCallback(async (game: NHLGame) => {
    stopPolling();
    setRedZoneMode(false);
    setScheduleError(null);
    setSelectedGame(game);
    setGameClock(game.clock ?? null);
    setPeriodDescriptor(game.periodDescriptor ?? null);
    setWinProbability(game.winProbability ?? null);
    setTimeouts(null);
    setPowerPlay(null);
    setTestPenaltyPreview(false);
    setGamesCollapsed(true);
    setShots([]);
    setPlayByPlay([]);
    setHomeTeamId(game.homeTeam?.id ?? null);
    setHomeTeamName(resolveTeamFullName(game.homeTeam, game.homeTeam?.abbrev ?? "Home", isPwhl));
    setAwayTeamName(resolveTeamFullName(game.awayTeam, game.awayTeam?.abbrev ?? "Away", isPwhl));
    setHomeTeamAbbr(game.homeTeam?.abbrev ?? "HOME");
    setAwayTeamAbbr(game.awayTeam?.abbrev ?? "AWAY");
    setGameStatus("loading");
    setStatusMsg("Loading…");
    prevScoreRef.current = null;
    setGoalCelebration(null);
    const gameIsLive = await fetchGameData(game);
    if (gameIsLive && !isConnected) {
      startPolling(game);
    }
  }, [fetchGameData, startPolling, stopPolling, isConnected]);

  // Handle incoming game from Schedule page routing
  useEffect(() => {
    if (location.state?.selectedGame) {
      handleSelectGame(location.state.selectedGame);
      // Clear state so it doesn't re-trigger on refresh
      navigate(leaguePath(""), { replace: true, state: {} });
    }
  }, [location.state, handleSelectGame, navigate]);

  useEffect(() => () => stopPolling(), [stopPolling]);

  // Clicking the "Live" nav tab resets the dashboard back to its default view
  useEffect(() => {
    const handleReset = () => {
      deselectGame();
      window.scrollTo({ top: 0, behavior: "smooth" });
    };
    window.addEventListener("chelstatz:reset-live", handleReset);
    return () => window.removeEventListener("chelstatz:reset-live", handleReset);
  }, [deselectGame]);

  const stats = useCallback((): GameStats => {
    let homeXG = 0, awayXG = 0, homeShots = 0, awayShots = 0, homeGoals = 0, awayGoals = 0;
    shots.forEach(s => {
      const xg = s.xg ?? 0;
      if (s.team_id === homeTeamId) {
        homeXG += xg; homeShots++;
        if (s.is_goal) homeGoals++;
      } else {
        awayXG += xg; awayShots++;
        if (s.is_goal) awayGoals++;
      }
    });

    if (officialScore) {
      return { 
        homeXG, awayXG, 
        homeShots: officialScore.homeShots || homeShots, 
        awayShots: officialScore.awayShots || awayShots, 
        homeGoals: officialScore.homeGoals, 
        awayGoals: officialScore.awayGoals 
      };
    }

    return { homeXG, awayXG, homeShots, awayShots, homeGoals, awayGoals };
  }, [shots, homeTeamId, officialScore]);

  const s = stats();

  const [isJumping, setIsJumping] = useState<boolean>(false);

  const handleJumpToNextGameDay = async () => {
    // 1. Check if there is already a game day in the current 7-day week
    const nextInWeek = scheduleWeek.find(
      d => d.date > selectedDate && ((d.numberOfGames ?? 0) > 0 || (d.games && d.games.length > 0))
    );
    if (nextInWeek) {
      handleDateChange(nextInWeek.date);
      return;
    }

    // 2. Otherwise search forward week by week until finding a day with games
    let cursor = nextStartDate;
    if (!cursor) return;

    setIsJumping(true);
    try {
      let attempts = 0;
      while (cursor && attempts < 52) {
        attempts++;
        const res = await fetch(`${API_BASE}${config.apiPrefix}/schedule/${cursor}`);
        if (!res.ok) break;
        const data = await res.json() as { games: NHLGame[], gameWeek: any[], nextStartDate?: string };
        const week = data.gameWeek ?? [];

        const firstGameDay = week.find(
          d => ((d.numberOfGames ?? 0) > 0 || (d.games && d.games.length > 0))
        );

        if (firstGameDay) {
          handleDateChange(firstGameDay.date);
          return;
        }

        if (data.nextStartDate && data.nextStartDate > cursor) {
          cursor = data.nextStartDate;
        } else {
          break;
        }
      }
    } catch (err) {
      console.error("Failed to find next game day", err);
    } finally {
      setIsJumping(false);
    }
  };

  return (
    <div className="dashboard">
      <div className="dashboard-header">
        <h1 className="page-title">Live Tracker</h1>
        <div className="date-nav-group">
          <button
            className="date-nav-arrow"
            onClick={() => handleDateChange(shiftDate(selectedDate, -1))}
            aria-label="Previous day"
          >
            <ChevronLeft size={18} />
          </button>
          <DatePicker value={selectedDate} onChange={handleDateChange} />
          <button
            className="date-nav-arrow"
            onClick={() => handleDateChange(shiftDate(selectedDate, 1))}
            aria-label="Next day"
          >
            <ChevronRight size={18} />
          </button>
          <button
            onClick={() => fetchSchedule(selectedDate)}
            disabled={scheduleLoading || isJumping}
            className="btn-primary"
          >
            {scheduleLoading ? "Loading…" : "Refresh"}
          </button>
        </div>
      </div>

      {/* Tailored Followed Teams Feed */}
      <FollowedTeamsWidget
        isGameSelected={selectedGame !== null}
        onSelectGame={(game, date) => {
          if (date && date !== selectedDate) {
            setSelectedDate(date);
          }
          handleSelectGame(game);
          setTimeout(() => {
            window.scrollTo({ top: 250, behavior: "smooth" });
          }, 50);
        }}
      />

      {scheduleError && !selectedGame && (
        <div className="alert-error schedule-error">
          <span>{scheduleError}</span>
          {(scheduleWeek.some(d => d.date > selectedDate && ((d.numberOfGames ?? 0) > 0 || d.games?.length > 0)) || nextStartDate) && (
            <button 
              onClick={handleJumpToNextGameDay}
              disabled={isJumping || scheduleLoading}
              className="btn-primary"
            >
              {isJumping ? "Finding next game…" : "Jump to Next Game Day"}
            </button>
          )}
        </div>
      )}
      
      {scheduleGames.length > 0 && (
        <div className="schedule-section">
          <div className="section-title-row">
            <div className="section-title">
              {scheduleGames.length} game{scheduleGames.length !== 1 ? "s" : ""} on {selectedDate}
            </div>
            <div className="section-title-actions">
              <button
                type="button"
                className={`redzone-mode-toggle ${redZoneMode ? "active" : ""}`}
                onClick={() => {
                  setRedZoneMode((prev) => {
                    const next = !prev;
                    setGamesCollapsed(next);
                    return next;
                  });
                }}
                title="View pinned games side-by-side with live play-by-play feeds"
              >
                <Radio size={14} />
                <span>Multi-Rink</span>
                {pinnedGamesForDate.length > 0 && (
                  <span className="redzone-count-pill">{pinnedGamesForDate.length}</span>
                )}
              </button>
              {(selectedGame || redZoneMode) && (
                <button
                  className="games-collapse-toggle"
                  onClick={() => setGamesCollapsed(prev => !prev)}
                  aria-label={gamesCollapsed ? 'Show all games' : 'Collapse games'}
                >
                  {gamesCollapsed ? (
                    <><span className="collapse-toggle-label">Show Games</span><ChevronDown size={16} /></>
                  ) : (
                    <><span className="collapse-toggle-label">Hide Games</span><ChevronUp size={16} /></>
                  )}
                </button>
              )}
            </div>
          </div>
          <AnimatePresence initial={false}>
            {!(gamesCollapsed && (selectedGame || redZoneMode)) && (
              <motion.div
                key="schedule-games-collapse"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.3, ease: [0.4, 0, 0.2, 1] }}
                style={{ overflow: "hidden", padding: "6px", margin: "-6px" }}
              >
                <div className="game-cards-container">
                  {scheduleGames.map(game => (
                    <GameCard
                      key={game.id}
                      game={game}
                      selected={!redZoneMode && selectedGame?.id === game.id}
                      winProbability={selectedGame?.id === game.id ? winProbability : game.winProbability}
                      onSelect={handleSelectGame}
                      pinned={pinnedGameIds.includes(game.id)}
                      onTogglePin={handleTogglePin}
                    />
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* Goal celebration overlay */}
      {goalCelebration && (
        <GoalCelebration
          visible={goalCelebration.visible}
          teamAbbr={goalCelebration.teamAbbr}
          teamColor={getTeamColor(goalCelebration.teamAbbr, league)}
          teamName={goalCelebration.teamName}
          onDone={() => setGoalCelebration(null)}
        />
      )}

      <AnimatePresence mode="wait">
        {redZoneMode ? (
          <motion.div
            key="redzone-stage"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
          >
            <RedZoneGrid
              pinnedGames={pinnedGamesForDate}
              livePayloads={pinnedLiveData}
              onUnpin={handleUnpin}
              onClearAll={() => setPinnedGameIds([])}
              onPinAllLive={handlePinAllLive}
              hasUnpinnedLiveGames={unpinnedLiveGames.length > 0}
              onExpandGame={handleSelectGame}
              isConnected={isConnected}
            />
          </motion.div>
        ) : selectedGame ? (
          <motion.div
            key={`game-stage-${selectedGame.id}`}
            className="selected-game-stage"
            initial={{ opacity: 0, y: 18, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.99 }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
          >
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            >
              <Scoreboard 
                stats={s} 
                homeTeamAbbr={homeTeamAbbr} 
                awayTeamAbbr={awayTeamAbbr} 
                homeTeamName={homeTeamName} 
                awayTeamName={awayTeamName} 
                winProbability={winProbability}
                gameState={selectedGame.gameState}
                clock={gameClock ?? selectedGame.clock}
                periodDescriptor={periodDescriptor ?? selectedGame.periodDescriptor}
                startTimeUTC={selectedGame.startTimeUTC}
                timeouts={timeouts}
                powerPlay={powerPlay}
                shootout={shootout}
                testPenaltyPreview={testPenaltyPreview}
                onDismissTestPenalty={() => setTestPenaltyPreview(false)}
              />
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, delay: 0.06, ease: [0.22, 1, 0.36, 1] }}
            >
              <PlayByPlayFeed
                plays={playByPlay}
                gameState={selectedGame.gameState}
                isLive={isLive}
              />
            </motion.div>

            <motion.div
              className="selected-game-lower"
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.32, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className="status-bar">
                <div className="status-message">
                  {gameStatus === "live" && isLive && (
                    <span className="pulse-dot" />
                  )}
                  <span className={gameStatus === "error" ? "text-error" : ""}>{statusMsg}</span>
                </div>
                <div className="status-controls">
                  {isConnected ? (
                    <div className="live-sync-indicator" title="Connected to chelstatz live real-time synchronization engine">
                      <span className="pulse-dot-green" />
                      <span className="live-sync-text">Live Sync</span>
                    </div>
                  ) : pollingActive ? (
                    <>
                      <span className="status-text">Refresh in {countdown}s</span>
                      <button className="btn-secondary" onClick={stopPolling}>Pause</button>
                    </>
                  ) : (
                    selectedGame && (
                      <button
                        className="btn-secondary"
                        onClick={async () => {
                          const gameIsLive = await fetchGameData(selectedGame);
                          if (gameIsLive && !isConnected) {
                            startPolling(selectedGame);
                          }
                        }}
                      >
                        {isLive ? "Resume" : "Refresh"}
                      </button>
                    )
                  )}
                  {lastUpdated && (
                    <span className="status-text">Updated {lastUpdated.toLocaleTimeString()}</span>
                  )}
                  {/* Test button – always visible when game loaded */}
                  <button
                    className="btn-secondary"
                    style={{ opacity: 0.6, fontSize: "0.75rem" }}
                    title="Test the goal celebration animation"
                    onClick={() => {
                      // Alternate between home and away for testing
                      const useHome = Math.random() > 0.5;
                      setGoalCelebration({
                        visible: true,
                        teamAbbr: useHome ? homeTeamAbbr : awayTeamAbbr,
                        teamName: useHome ? homeTeamName : awayTeamName,
                      });
                    }}
                  >
                    Test Goal
                  </button>
                  <button
                    className="btn-secondary"
                    style={{
                      opacity: testPenaltyPreview ? 1 : 0.6,
                      fontSize: "0.75rem",
                      borderColor: testPenaltyPreview ? "#f59e0b" : undefined,
                      color: testPenaltyPreview ? "#f59e0b" : undefined,
                    }}
                    title="Test the penalty box mugshot widget"
                    onClick={() => setTestPenaltyPreview(prev => !prev)}
                  >
                    {testPenaltyPreview ? "Hide Penalty" : "Test Penalty"}
                  </button>
                </div>
              </div>

              <div className="rink-section">
                <HockeyRink 
                  shots={shots} 
                  homeTeamId={homeTeamId} 
                  homeAbbr={homeTeamAbbr} 
                  awayAbbr={awayTeamAbbr} 
                />
              </div>

              <GameInsightsPanel
                insights={gameInsights}
                stats={s}
                awayTeamAbbr={awayTeamAbbr}
                homeTeamAbbr={homeTeamAbbr}
                homeTeamId={homeTeamId}
                gameState={selectedGame.gameState}
                awayRanking={teamRankings[awayTeamAbbr] ?? null}
                homeRanking={teamRankings[homeTeamAbbr] ?? null}
                awayInjuries={gameInjuries.away}
                homeInjuries={gameInjuries.home}
                lifetimeMatchup={lifetimeMatchup}
                matchups={matchups}
              />
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {!selectedGame && !redZoneMode && (
        <div className="dashboard-news-section">
          <NewsFeedCard
            articles={newsArticles}
            loading={newsLoading}
            title={newsFilterFavs && leagueFavorites.length > 0 ? "My Teams Headlines" : `Latest ${config.name} Headlines`}
            emptyMessage={`No recent ${config.name} headlines found right now.`}
            headerAction={
              leagueFavorites.length > 0 ? (
                <div className="gi-mini-seg">
                  <button
                    type="button"
                    className={!newsFilterFavs ? "active" : ""}
                    onClick={() => setNewsFilterFavs(false)}
                  >
                    League
                  </button>
                  <button
                    type="button"
                    className={newsFilterFavs ? "active" : ""}
                    onClick={() => setNewsFilterFavs(true)}
                  >
                    My Teams
                  </button>
                </div>
              ) : undefined
            }
          />
        </div>
      )}
    </div>
  );
}
