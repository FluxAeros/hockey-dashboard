import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import type { NHLGame, StandingsResponse } from "../types";
import { ScheduleGameRow } from "../components/ScheduleGameRow";
import { useNavigate } from "react-router-dom";
import { formatLocalDateString, isGameActiveLive, shiftDate, todayDateString } from "../utils/helpers";
import { ChevronLeft, ChevronRight, ChevronDown, Filter, SlidersHorizontal, Star, X } from "lucide-react";
import { NHL_TEAMS_METADATA, CONFERENCES } from "../utils/nhlDivisions";
import { PWHL_TEAM_CONFERENCE } from "../utils/pwhlTeamsData";
import { parseFavoriteKey } from "../utils/leagues";
import { useAuth } from "../context/AuthContext";
import { useLeague } from "../context/LeagueContext";
import { API_BASE } from "../utils/api";
import "./Schedule.css";

interface GameDay {
  date: string;
  dayAbbrev: string;
  numberOfGames: number;
  games: NHLGame[];
}

const GAME_TYPE_FILTERS: Array<{ id: "ALL" | "1" | "2" | "3"; label: string }> = [
  { id: "ALL", label: "All" },
  { id: "2", label: "Regular" },
  { id: "1", label: "Preseason" },
  { id: "3", label: "Playoffs" },
];

const CONF_DIVISIONS: Record<string, string[]> = {
  Eastern: ["Atlantic", "Metropolitan"],
  Western: ["Central", "Pacific"],
};

function sortGamesByStatus(games: NHLGame[]): NHLGame[] {
  const rank = (g: NHLGame) => {
    const s = (g.gameState || "").toUpperCase();
    if (s === "LIVE" || s === "CRIT") return 0;
    if (["FINAL", "OFF", "OVER"].includes(s)) return 2;
    return 1;
  };
  return [...games].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    return (a.startTimeUTC || "").localeCompare(b.startTimeUTC || "");
  });
}

export default function Schedule() {
  const navigate = useNavigate();
  const { favorites, isFavorite } = useAuth();
  const { league, config, isPwhl, leaguePath } = useLeague();
  const leagueFavoritesCount = useMemo(
    () => favorites.filter((f) => parseFavoriteKey(f).league === league).length,
    [favorites, league]
  );
  const nhlToday = todayDateString();

  const [currentDate, setCurrentDate] = useState<string>(() => {
    return sessionStorage.getItem("schedule_date") || nhlToday;
  });

  useEffect(() => {
    sessionStorage.setItem("schedule_date", currentDate);
  }, [currentDate]);

  const [scheduleWeek, setScheduleWeek] = useState<GameDay[]>([]);
  const [nextStartDate, setNextStartDate] = useState<string | null>(null);
  const [previousStartDate, setPreviousStartDate] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Day focus ("ALL" = show whole week, or a specific YYYY-MM-DD in the 7-day strip)
  const [focusedDate, setFocusedDate] = useState<string>("ALL");

  // Filters
  const [gameTypeFilter, setGameTypeFilter] = useState<"ALL" | "1" | "2" | "3">("ALL");
  const [selectedConference, setSelectedConference] = useState<string>("ALL");
  const [selectedDivision, setSelectedDivision] = useState<string>("ALL");
  const [favoritesOnly, setFavoritesOnly] = useState<boolean>(false);
  const [filtersOpen, setFiltersOpen] = useState<boolean>(false);

  const [searchingNext, setSearchingNext] = useState<boolean>(false);
  const [collapsedDays, setCollapsedDays] = useState<Set<string>>(new Set());
  const [teamRecords, setTeamRecords] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    setTeamRecords({});
    fetch(`${API_BASE}${config.apiPrefix}/standings/now`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: StandingsResponse | null) => {
        if (cancelled || !d?.standings) return;
        const map: Record<string, string> = {};
        for (const s of d.standings) {
          const abbr = s.teamAbbrev?.default;
          if (abbr) map[abbr] = `${s.wins}-${s.losses}-${s.otLosses}`;
        }
        setTeamRecords(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [config.apiPrefix]);

  const toggleDayCollapsed = (date: string) => {
    setCollapsedDays((prev) => {
      const next = new Set(prev);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  };

  const navDirectionRef = useRef<"forward" | "backward">("forward");
  const scheduleReqIdRef = useRef<number>(0);

  const fetchSchedule = useCallback(async (dateStr: string) => {
    const reqId = ++scheduleReqIdRef.current;
    setLoading(true);
    setError(null);

    const maxAttempts = 4;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const res = await fetch(`${API_BASE}${config.apiPrefix}/schedule/${dateStr}`);
        if (!res.ok) throw new Error("Failed to load schedule");
        const data = await res.json();
        if (reqId !== scheduleReqIdRef.current) return;

        const week: GameDay[] = data.gameWeek || [];
        const nextStart = data.nextStartDate || null;
        const prevStart = data.previousStartDate || null;

        setNextStartDate(nextStart);
        setPreviousStartDate(prevStart);

        const totalGamesInWeek = week.reduce(
          (sum, d) => sum + (d.numberOfGames || (d.games ? d.games.length : 0)),
          0
        );

        if (totalGamesInWeek === 0) {
          if (navDirectionRef.current === "backward" && prevStart && prevStart < dateStr) {
            setCurrentDate(prevStart);
            setLoading(false);
            return;
          } else if (nextStart && nextStart > dateStr) {
            setCurrentDate(nextStart);
            setLoading(false);
            return;
          }
        }

        setScheduleWeek(week);
        setFocusedDate("ALL");
        setLoading(false);
        return;
      } catch {
        if (reqId !== scheduleReqIdRef.current) return;
        if (attempt < maxAttempts - 1) {
          await new Promise((resolve) => setTimeout(resolve, 700 * (attempt + 1)));
        } else {
          setError(`Could not load schedule from ${config.name} API.`);
          setLoading(false);
        }
      }
    }
  }, [config.apiPrefix, config.name]);

  useEffect(() => {
    fetchSchedule(currentDate);
  }, [currentDate, fetchSchedule]);

  const matchesFilter = useCallback(
    (
      game: NHLGame,
      typeFilter: "ALL" | "1" | "2" | "3" = gameTypeFilter,
      confFilter: string = selectedConference,
      divFilter: string = selectedDivision,
      favOnly: boolean = favoritesOnly
    ): boolean => {
      if (typeFilter !== "ALL" && String(game.gameType) !== typeFilter) return false;

      const awayAbbr = game.awayTeam?.abbrev;
      const homeAbbr = game.homeTeam?.abbrev;
      const awayConf = isPwhl ? PWHL_TEAM_CONFERENCE[awayAbbr] : NHL_TEAMS_METADATA[awayAbbr]?.conference;
      const homeConf = isPwhl ? PWHL_TEAM_CONFERENCE[homeAbbr] : NHL_TEAMS_METADATA[homeAbbr]?.conference;
      const awayDiv = !isPwhl && awayAbbr ? NHL_TEAMS_METADATA[awayAbbr]?.division : undefined;
      const homeDiv = !isPwhl && homeAbbr ? NHL_TEAMS_METADATA[homeAbbr]?.division : undefined;

      if (favOnly && !isFavorite(awayAbbr, league) && !isFavorite(homeAbbr, league)) return false;

      if (confFilter !== "ALL") {
        if (awayConf !== confFilter && homeConf !== confFilter) return false;
      }

      if (config.hasDivisions && divFilter !== "ALL") {
        if (awayDiv !== divFilter && homeDiv !== divFilter) return false;
      }

      return true;
    },
    [gameTypeFilter, selectedConference, selectedDivision, favoritesOnly, isFavorite, league, isPwhl, config.hasDivisions]
  );

  const findNextMatchingWeek = useCallback(
    async (
      startDate: string,
      direction: "forward" | "backward" = "forward",
      typeFilter: "ALL" | "1" | "2" | "3" = gameTypeFilter,
      confFilter: string = selectedConference,
      divFilter: string = selectedDivision,
      favOnly: boolean = favoritesOnly,
      allowOpposite = true
    ): Promise<string | null> => {
      const searchDirection = async (start: string, dir: "forward" | "backward", maxAttempts = 35) => {
        let cursor: string | null = start;
        let attempts = 0;

        while (cursor && attempts < maxAttempts) {
          attempts++;
          try {
            const res = await fetch(`${API_BASE}${config.apiPrefix}/schedule/${cursor}`);
            if (!res.ok) break;
            const data = await res.json();
            const week: GameDay[] = data.gameWeek || [];

            const matchingDay = week.find((day) =>
              (day.games || []).some((g) => matchesFilter(g, typeFilter, confFilter, divFilter, favOnly))
            );
            if (matchingDay) return cursor;

            const nextCursor: string | null =
              dir === "forward"
                ? data.nextStartDate || shiftDate(cursor, 7)
                : data.previousStartDate || shiftDate(cursor, -7);

            if (!nextCursor || nextCursor === cursor) break;
            cursor = nextCursor;
          } catch {
            break;
          }
        }
        return null;
      };

      const found = await searchDirection(startDate, direction);
      if (found) return found;
      if (allowOpposite) {
        const oppDir = direction === "forward" ? "backward" : "forward";
        return searchDirection(shiftDate(startDate, oppDir === "forward" ? 7 : -7), oppDir, 20);
      }
      return null;
    },
    [gameTypeFilter, selectedConference, selectedDivision, favoritesOnly, matchesFilter]
  );

  const maybeJumpForFilter = async (
    nextType: "ALL" | "1" | "2" | "3",
    nextConf: string,
    nextDiv: string,
    nextFav: boolean
  ) => {
    const hasMatchInWeek = scheduleWeek.some((day) =>
      (day.games || []).some((g) => matchesFilter(g, nextType, nextConf, nextDiv, nextFav))
    );
    if (!hasMatchInWeek && scheduleWeek.length > 0) {
      setSearchingNext(true);
      const nextDate = await findNextMatchingWeek(
        nextStartDate || shiftDate(currentDate, 7),
        "forward",
        nextType,
        nextConf,
        nextDiv,
        nextFav,
        true
      );
      setSearchingNext(false);
      if (nextDate) setCurrentDate(nextDate);
    }
  };

  const handleGameTypeClick = async (typeId: "ALL" | "1" | "2" | "3") => {
    setGameTypeFilter(typeId);
    if (typeId !== "ALL") {
      await maybeJumpForFilter(typeId, selectedConference, selectedDivision, favoritesOnly);
    }
  };

  const handleConferenceClick = async (conf: string) => {
    const nextConf = selectedConference === conf ? "ALL" : conf;
    setSelectedConference(nextConf);
    setSelectedDivision("ALL");
    if (nextConf !== "ALL") {
      await maybeJumpForFilter(gameTypeFilter, nextConf, "ALL", favoritesOnly);
    }
  };

  const handleDivisionClick = async (div: string) => {
    const nextDiv = selectedDivision === div ? "ALL" : div;
    setSelectedDivision(nextDiv);
    if (nextDiv !== "ALL") {
      await maybeJumpForFilter(gameTypeFilter, selectedConference, nextDiv, favoritesOnly);
    }
  };

  const handleFavoritesToggle = async () => {
    const nextFav = !favoritesOnly;
    setFavoritesOnly(nextFav);
    if (nextFav) {
      await maybeJumpForFilter(gameTypeFilter, selectedConference, selectedDivision, true);
    }
  };

  const handlePrevWeek = async () => {
    navDirectionRef.current = "backward";
    const targetStart =
      previousStartDate && previousStartDate < currentDate ? previousStartDate : shiftDate(currentDate, -7);
    if (hasActiveFilters) {
      setSearchingNext(true);
      const prevDate = await findNextMatchingWeek(
        targetStart,
        "backward",
        gameTypeFilter,
        selectedConference,
        selectedDivision,
        favoritesOnly,
        false
      );
      setSearchingNext(false);
      if (prevDate) {
        setCurrentDate(prevDate);
        return;
      }
    }
    setCurrentDate(targetStart);
  };

  const handleNextWeek = async () => {
    navDirectionRef.current = "forward";
    const targetStart = nextStartDate && nextStartDate > currentDate ? nextStartDate : shiftDate(currentDate, 7);
    if (hasActiveFilters) {
      setSearchingNext(true);
      const nextDate = await findNextMatchingWeek(
        targetStart,
        "forward",
        gameTypeFilter,
        selectedConference,
        selectedDivision,
        favoritesOnly,
        false
      );
      setSearchingNext(false);
      if (nextDate) {
        setCurrentDate(nextDate);
        return;
      }
    }
    setCurrentDate(targetStart);
  };

  const handleToday = () => {
    navDirectionRef.current = "forward";
    setCurrentDate(nhlToday);
    setFocusedDate("ALL");
  };

  const handleJumpToNextMatching = async () => {
    setSearchingNext(true);
    const nextDate = await findNextMatchingWeek(
      nextStartDate || shiftDate(currentDate, 7),
      "forward",
      gameTypeFilter,
      selectedConference,
      selectedDivision,
      favoritesOnly,
      true
    );
    setSearchingNext(false);
    if (nextDate) setCurrentDate(nextDate);
  };

  const daysWithFilteredGames = useMemo(
    () =>
      scheduleWeek.map((day) => {
        const filteredGames = sortGamesByStatus((day.games || []).filter((g) => matchesFilter(g)));
        const liveCount = filteredGames.filter((g) => isGameActiveLive(g, g.gameState)).length;
        return {
          ...day,
          filteredGames,
          liveCount,
        };
      }),
    [scheduleWeek, matchesFilter]
  );

  const visibleDays = useMemo(() => {
    if (focusedDate === "ALL") {
      return daysWithFilteredGames.filter((d) => d.filteredGames.length > 0);
    }
    return daysWithFilteredGames.filter((d) => d.date === focusedDate);
  }, [daysWithFilteredGames, focusedDate]);

  const totalFilteredGamesInWeek = useMemo(
    () => daysWithFilteredGames.reduce((sum, d) => sum + d.filteredGames.length, 0),
    [daysWithFilteredGames]
  );

  const weekRangeLabel =
    scheduleWeek.length > 0
      ? `${formatLocalDateString(scheduleWeek[0].date, { month: "short", day: "numeric" })} – ${formatLocalDateString(
          scheduleWeek[scheduleWeek.length - 1].date,
          { month: "short", day: "numeric", year: "numeric" }
        )}`
      : "";

  const activeFilterCount =
    (gameTypeFilter !== "ALL" ? 1 : 0) +
    (selectedConference !== "ALL" ? 1 : 0) +
    (selectedDivision !== "ALL" ? 1 : 0) +
    (favoritesOnly ? 1 : 0);

  const hasActiveFilters = activeFilterCount > 0;

  const resetFilters = () => {
    setGameTypeFilter("ALL");
    setSelectedConference("ALL");
    setSelectedDivision("ALL");
    setFavoritesOnly(false);
  };

  return (
    <div className="sc-page">
      {/* Top Header */}
      <div className="sc-header">
        <div className="sc-title-block">
          <h1 className="page-title">Schedule</h1>
          {weekRangeLabel && <p className="sc-week-range">{weekRangeLabel}</p>}
        </div>

        <div className="sc-header-actions">
          <div className="sc-week-nav">
            <button type="button" className="sc-icon-btn" onClick={handlePrevWeek} title="Previous week" aria-label="Previous week">
              <ChevronLeft size={17} />
            </button>
            <button type="button" className="sc-today-btn" onClick={handleToday}>
              This Week
            </button>
            <button type="button" className="sc-icon-btn" onClick={handleNextWeek} title="Next week" aria-label="Next week">
              <ChevronRight size={17} />
            </button>
          </div>

          <button
            type="button"
            className={`sc-filter-toggle${filtersOpen || hasActiveFilters ? " active" : ""}`}
            onClick={() => setFiltersOpen((o) => !o)}
            aria-expanded={filtersOpen}
          >
            <SlidersHorizontal size={15} />
            <span>Filters</span>
            {activeFilterCount > 0 && <span className="sc-filter-count">{activeFilterCount}</span>}
          </button>
        </div>
      </div>

      {/* Collapsible Filter Bar */}
      {(filtersOpen || hasActiveFilters) && (
        <div className="sc-filter-panel">
          <div className="sc-filter-group">
            <div className="sc-seg" role="tablist" aria-label="Game type">
              {GAME_TYPE_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  role="tab"
                  aria-selected={gameTypeFilter === f.id}
                  className={gameTypeFilter === f.id ? "active" : ""}
                  onClick={() => handleGameTypeClick(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {leagueFavoritesCount > 0 && (
              <button
                type="button"
                className={`sc-chip${favoritesOnly ? " active fav" : ""}`}
                onClick={handleFavoritesToggle}
              >
                <Star size={13} className={favoritesOnly ? "fill-amber text-amber" : ""} />
                <span>My Teams ({leagueFavoritesCount})</span>
              </button>
            )}
          </div>

          <div className="sc-filter-group">
            {CONFERENCES.map((conf) => (
              <button
                key={conf}
                type="button"
                className={`sc-chip${selectedConference === conf ? " active" : ""}`}
                onClick={() => handleConferenceClick(conf)}
              >
                {conf}
              </button>
            ))}

            {config.hasDivisions &&
              selectedConference !== "ALL" &&
              CONF_DIVISIONS[selectedConference].map((div) => (
                <button
                  key={div}
                  type="button"
                  className={`sc-chip sub${selectedDivision === div ? " active" : ""}`}
                  onClick={() => handleDivisionClick(div)}
                >
                  {div}
                </button>
              ))}

            {hasActiveFilters && (
              <button type="button" className="sc-reset-btn" onClick={resetFilters}>
                <X size={13} />
                Reset
              </button>
            )}
          </div>
        </div>
      )}

      {/* Sticky 7-Day Date Strip */}
      {!loading && scheduleWeek.length > 0 && (
        <div className="sc-day-strip" role="tablist" aria-label="Days of the week">
          <button
            type="button"
            role="tab"
            aria-selected={focusedDate === "ALL"}
            className={`sc-day-pill all${focusedDate === "ALL" ? " active" : ""}`}
            onClick={() => setFocusedDate("ALL")}
          >
            <span className="sc-day-abbrev">ALL</span>
            <span className="sc-day-num">7d</span>
            <span className="sc-day-count">{totalFilteredGamesInWeek}</span>
          </button>

          {daysWithFilteredGames.map((day) => {
            const isToday = day.date === nhlToday;
            const isSelected = focusedDate === day.date;
            const dayNum = day.date.split("-")[2]?.replace(/^0/, "") || "";
            const isEmpty = day.filteredGames.length === 0;
            return (
              <button
                key={day.date}
                type="button"
                role="tab"
                aria-selected={isSelected}
                className={`sc-day-pill${isSelected ? " active" : ""}${isToday ? " is-today" : ""}${isEmpty ? " is-empty" : ""}`}
                onClick={() => setFocusedDate((prev) => (prev === day.date ? "ALL" : day.date))}
              >
                <span className="sc-day-abbrev">
                  {day.dayAbbrev || formatLocalDateString(day.date, { weekday: "short" }).slice(0, 3)}
                </span>
                <span className="sc-day-num">{dayNum}</span>
                <span className="sc-day-count">
                  {day.liveCount > 0 && <span className="sc-live-dot" title={`${day.liveCount} live`} />}
                  {day.filteredGames.length}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {(loading || searchingNext) && (
        <div className="sc-loading">
          {searchingNext ? "Finding next available games…" : "Loading schedule…"}
        </div>
      )}
      {error && <div className="alert-error mt-4">{error}</div>}

      {!loading && !searchingNext && !error && (
        <div className="sc-days-list">
          {totalFilteredGamesInWeek === 0 ? (
            <div className="no-games">
              <Filter size={30} className="text-secondary mb-2" />
              <p>No games found matching your active filters for this week.</p>
              <div style={{ display: "flex", gap: "0.5rem", marginTop: "1rem", flexWrap: "wrap", justifyContent: "center" }}>
                <button className="btn-primary" onClick={handleJumpToNextMatching} disabled={searchingNext}>
                  Jump to Next Available Game
                </button>
                {hasActiveFilters && (
                  <button className="btn-secondary" onClick={resetFilters}>
                    Clear Filters
                  </button>
                )}
              </div>
            </div>
          ) : visibleDays.every((d) => d.filteredGames.length === 0) ? (
            <div className="no-games">
              <p>No games scheduled on {formatLocalDateString(focusedDate)}.</p>
              <button className="btn-secondary" style={{ marginTop: "0.75rem" }} onClick={() => setFocusedDate("ALL")}>
                Show All 7 Days
              </button>
            </div>
          ) : (
            visibleDays.map((day) => {
              const isCollapsed = collapsedDays.has(day.date) && focusedDate === "ALL";
              const isToday = day.date === nhlToday;
              return (
                <section key={day.date} className={`sc-day-card${isCollapsed ? " is-collapsed" : ""}`}>
                  <button
                    type="button"
                    className="sc-day-header"
                    onClick={() => {
                      if (focusedDate === "ALL") toggleDayCollapsed(day.date);
                    }}
                    aria-expanded={!isCollapsed}
                  >
                    <span className="sc-day-header-left">
                      {focusedDate === "ALL" && <ChevronDown size={17} className="sc-day-chev" />}
                      <span className="sc-day-title">{formatLocalDateString(day.date)}</span>
                      {isToday && <span className="sc-today-tag">NHL Today</span>}
                    </span>
                    <span className="sc-day-header-right">
                      {day.liveCount > 0 && (
                        <span className="sc-live-badge">
                          <span className="sc-live-dot" /> {day.liveCount} LIVE
                        </span>
                      )}
                      <span className="sc-game-count">
                        {day.filteredGames.length} game{day.filteredGames.length !== 1 ? "s" : ""}
                      </span>
                    </span>
                  </button>

                  {!isCollapsed && (
                    <div className="sc-slate-list">
                      {day.filteredGames.map((game) => (
                        <ScheduleGameRow
                          key={game.id}
                          game={game}
                          awayRecord={teamRecords[game.awayTeam.abbrev]}
                          homeRecord={teamRecords[game.homeTeam.abbrev]}
                          onSelect={() =>
                            navigate(leaguePath(""), { state: { selectedGame: game, selectedDate: day.date } })
                          }
                        />
                      ))}
                    </div>
                  )}
                </section>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
