import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, ChevronDown, ChevronsDownUp, ChevronsUpDown, TrendingUp, Trophy } from "lucide-react";
import type { StandingItem, StandingsResponse, StandingsHistoryResponse } from "../types";
import { getTeamColor, getTeamSecondaryColor, getReadableTeamColor } from "../utils/helpers";
import { useLeague } from "../context/LeagueContext";
import { API_BASE } from "../utils/api";
import { Sparkline } from "../components/Sparkline";
import { StandingsTrendChart, type TrendMetric, type TrendSeries } from "../components/StandingsTrendChart";
import "./Standings.css";

type ViewMode = "division" | "wildcard" | "conference" | "league";
type SortKey =
  | "points"
  | "pointPctg"
  | "gamesPlayed"
  | "wins"
  | "losses"
  | "otLosses"
  | "regulationWins"
  | "goalFor"
  | "goalAgainst"
  | "goalDifferential";
type RankKey = "div" | "conf" | "lg" | "wc";
type StatusType = "div" | "wc" | "out";

interface PlayoffStatus {
  type: StatusType;
  desc: string;
}

interface Section {
  id: string;
  title: string;
  subtitle?: string;
  teams: StandingItem[];
  rankKey: RankKey;
  rankMax: number;
  cutoff?: number;
  cutoffLabel?: string;
  cutoffHint?: string;
}

interface SectionGroup {
  id: string;
  heading?: string;
  twoCol?: boolean;
  sections: Section[];
}

const DIVISION_ORDER = ["Atlantic", "Metropolitan", "Central", "Pacific"];
const CONFERENCE_ORDER = ["Eastern", "Western"];
const COLLAPSED_STORAGE_KEY = "chelstatz_standings_collapsed";
const VIEW_STORAGE_KEY = "chelstatz_standings_view";

const VIEW_TABS: Array<{ id: ViewMode; label: string }> = [
  { id: "division", label: "Division" },
  { id: "wildcard", label: "Wild Card" },
  { id: "conference", label: "Conference" },
  { id: "league", label: "League" },
];

const COLUMNS: Array<{ key: SortKey; label: string; title: string }> = [
  { key: "gamesPlayed", label: "GP", title: "Games played" },
  { key: "wins", label: "W", title: "Wins" },
  { key: "losses", label: "L", title: "Regulation losses" },
  { key: "otLosses", label: "OT", title: "Overtime / shootout losses" },
  { key: "points", label: "PTS", title: "Points" },
  { key: "pointPctg", label: "P%", title: "Points percentage" },
  { key: "regulationWins", label: "RW", title: "Regulation wins (1st tiebreaker)" },
  { key: "goalFor", label: "GF", title: "Goals for" },
  { key: "goalAgainst", label: "GA", title: "Goals against" },
  { key: "goalDifferential", label: "DIFF", title: "Goal differential" },
];

const METRIC_OPTIONS: Array<{ id: TrendMetric; label: string; caption: string }> = [
  { id: "points", label: "Points", caption: "Steep line = piling up points. Flat line = stalled." },
  { id: "pct", label: "Point %", caption: "Points earned per point available. Evens out games-in-hand." },
  { id: "rank", label: "Position", caption: "Where each team sat in this table, week by week." },
];

const CLINCH_LABELS: Record<string, string> = {
  x: "Clinched playoff berth",
  y: "Clinched division",
  z: "Clinched conference",
  p: "Clinched Presidents' Trophy",
  e: "Eliminated from playoff contention",
};

const FALLBACK_CHART_COLORS = ["#0EA5E9", "#A855F7", "#F97316", "#14B8A6", "#EAB308", "#EC4899", "#84CC16", "#6366F1"];

const abbrOf = (t: StandingItem) => t.teamAbbrev?.default ?? "";

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return [128, 128, 128];
  return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)];
}

function colorDistance(a: string, b: string): number {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  return Math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2);
}

/** Give each team in a chart a color that's distinguishable from the others (many NHL teams are red or navy). */
function assignChartColors(abbrs: string[], league: "nhl" | "pwhl" = "nhl"): Record<string, string> {
  const used: string[] = [];
  const out: Record<string, string> = {};
  let fb = 0;
  for (const a of abbrs) {
    const candidates = [getReadableTeamColor(a, league), getTeamSecondaryColor(a, league)].filter(Boolean) as string[];
    let pick = candidates.find((c) => used.every((u) => colorDistance(u, c) > 85));
    if (!pick) {
      while (fb < FALLBACK_CHART_COLORS.length - 1 && used.some((u) => colorDistance(u, FALLBACK_CHART_COLORS[fb]) < 85)) fb++;
      pick = FALLBACK_CHART_COLORS[fb % FALLBACK_CHART_COLORS.length];
      fb++;
    }
    used.push(pick);
    out[a] = pick;
  }
  return out;
}

/** Wild Card position = rank among teams in the conference that are NOT top-3 in their division. */
function computeWildCardRanks(
  entries: Array<{ abbr: string; conf: string; div?: number | null; confSeq?: number | null }>
): Record<string, number> {
  const out: Record<string, number> = {};
  const byConf: Record<string, typeof entries> = {};
  entries.forEach((e) => {
    if (e.div == null || e.confSeq == null) return;
    (byConf[e.conf] ||= []).push(e);
  });
  Object.values(byConf).forEach((list) => {
    list
      .filter((e) => (e.div ?? 0) > 3)
      .sort((a, b) => (a.confSeq ?? 99) - (b.confSeq ?? 99))
      .forEach((e, i) => {
        out[e.abbr] = i + 1;
      });
  });
  return out;
}

function formatShortDate(iso?: string): string {
  if (!iso) return "last week";
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState(() => window.matchMedia("(max-width: 767px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);
  return isMobile;
}

function MoveIndicator({ delta, since }: { delta: number | null; since: string }) {
  if (!delta) return null;
  const up = delta > 0;
  return (
    <span
      className={`st-move ${up ? "up" : "down"}`}
      title={`${up ? "Up" : "Down"} ${Math.abs(delta)} spot${Math.abs(delta) === 1 ? "" : "s"} since ${since}`}
    >
      {up ? "▲" : "▼"}
      {Math.abs(delta)}
    </span>
  );
}

function ClinchBadge({ code }: { code?: string }) {
  if (!code) return null;
  const key = code.toLowerCase();
  return (
    <span className={`st-clinch${key === "e" ? " e" : ""}`} title={CLINCH_LABELS[key] || `Clinch status: ${code}`}>
      {code}
    </span>
  );
}

export default function Standings() {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const { league, config, isPwhl, leaguePath } = useLeague();

  const availableTabs = useMemo(
    () =>
      config.hasDivisions
        ? VIEW_TABS
        : VIEW_TABS.filter((t) => t.id === "conference" || t.id === "league"),
    [config.hasDivisions]
  );

  const [standings, setStandings] = useState<StandingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<StandingsHistoryResponse | null>(null);
  const [historyFailed, setHistoryFailed] = useState(false);

  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    const saved = sessionStorage.getItem(VIEW_STORAGE_KEY) as ViewMode | null;
    if (!config.hasDivisions && (saved === "division" || saved === "wildcard" || !saved)) {
      return "conference";
    }
    return saved && VIEW_TABS.some((t) => t.id === saved) ? saved : "division";
  });

  useEffect(() => {
    if (!config.hasDivisions && (viewMode === "division" || viewMode === "wildcard")) {
      setViewMode("conference");
    }
  }, [config.hasDivisions, viewMode]);
  const [sortKey, setSortKey] = useState<SortKey>("points");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem(COLLAPSED_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(parsed) ? parsed : []);
    } catch {
      return new Set();
    }
  });
  const [trendOpen, setTrendOpen] = useState<Set<string>>(new Set());
  const [trendMetric, setTrendMetric] = useState<TrendMetric>("points");
  const [expandedTeams, setExpandedTeams] = useState<Set<string>>(new Set());

  useEffect(() => {
    sessionStorage.setItem(VIEW_STORAGE_KEY, viewMode);
  }, [viewMode]);

  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify([...collapsed]));
    } catch {
      // ignore storage errors
    }
  }, [collapsed]);

  useEffect(() => {
    let cancelled = false;
    setHistory(null);
    setHistoryFailed(false);
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`${API_BASE}${config.apiPrefix}/standings/now`);
        if (!res.ok) throw new Error("Failed to load standings data");
        const data = (await res.json()) as StandingsResponse;
        if (!cancelled) setStandings(data.standings || []);
      } catch (err: any) {
        if (!cancelled) setError(err.message || "Could not fetch standings.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    if (config.hasStandingsHistory) {
      // Trend history loads separately so the table never waits on it
      (async () => {
        try {
          const res = await fetch(`${API_BASE}${config.apiPrefix}/standings/history?weeks=12`);
          if (!res.ok) throw new Error("history");
          const data = (await res.json()) as StandingsHistoryResponse;
          if (!cancelled) setHistory(data);
        } catch {
          if (!cancelled) setHistoryFailed(true);
        }
      })();
    }
    return () => {
      cancelled = true;
    };
  }, [config.apiPrefix, config.hasStandingsHistory]);

  // ---------- Derived data ----------

  const currentWc = useMemo(
    () =>
      computeWildCardRanks(
        standings.map((t) => ({
          abbr: abbrOf(t),
          conf: t.conferenceAbbrev,
          div: t.divisionSequence,
          confSeq: t.conferenceSequence,
        }))
      ),
    [standings]
  );

  const status = useMemo(() => {
    const out: Record<string, PlayoffStatus> = {};
    if (!config.hasDivisions) {
      const cutoff = config.playoffCutoffPerConference;
      standings.forEach((t) => {
        const abbr = abbrOf(t);
        if (t.conferenceSequence <= cutoff) {
          out[abbr] = { type: "div", desc: `${t.conferenceName} #${t.conferenceSequence} · playoff spot` };
        } else {
          const backSpots = t.conferenceSequence - cutoff;
          out[abbr] = {
            type: "out",
            desc: `Outside the playoffs · ${backSpots} spot${backSpots === 1 ? "" : "s"} back`,
          };
        }
      });
      return out;
    }
    standings.forEach((t) => {
      const abbr = abbrOf(t);
      if (t.divisionSequence <= 3) {
        out[abbr] = { type: "div", desc: `${t.divisionName} #${t.divisionSequence} · division playoff spot` };
      } else {
        const wc = currentWc[abbr];
        out[abbr] =
          wc != null && wc <= 2
            ? { type: "wc", desc: `Wild Card ${wc} · playoff spot` }
            : { type: "out", desc: `Outside the playoffs${wc ? ` · ${wc - 2} spot${wc - 2 === 1 ? "" : "s"} back of WC2` : ""}` };
      }
    });
    return out;
  }, [standings, currentWc, config.hasDivisions, config.playoffCutoffPerConference]);

  const conferenceOf = useMemo(() => {
    const m: Record<string, string> = {};
    standings.forEach((t) => (m[abbrOf(t)] = t.conferenceAbbrev));
    return m;
  }, [standings]);

  // Wild Card ranks at every history snapshot (for movement arrows + position charts)
  const wcByIdx = useMemo(() => {
    if (!history) return [] as Array<Record<string, number>>;
    return history.dates.map((_, idx) =>
      computeWildCardRanks(
        Object.entries(history.teams).map(([abbr, series]) => ({
          abbr,
          conf: conferenceOf[abbr] ?? "",
          div: series[idx]?.div ?? null,
          confSeq: series[idx]?.conf ?? null,
        }))
      )
    );
  }, [history, conferenceOf]);

  const prevIdx = history && history.dates.length >= 2 ? history.dates.length - 2 : null;
  const prevDateLabel = formatShortDate(prevIdx != null ? history?.dates[prevIdx] : undefined);

  const currentRank = useCallback(
    (t: StandingItem, key: RankKey): number => {
      if (key === "div") return t.divisionSequence;
      if (key === "conf") return t.conferenceSequence;
      if (key === "lg") return t.leagueSequence;
      return currentWc[abbrOf(t)] ?? 99;
    },
    [currentWc]
  );

  const historyValue = useCallback(
    (abbr: string, idx: number, metric: TrendMetric | "rank", rankKey: RankKey): number | null => {
      const h = history?.teams[abbr]?.[idx];
      if (!h) return null;
      if (metric === "points") return h.pts;
      if (metric === "pct") return h.pct;
      if (rankKey === "div") return h.div ?? null;
      if (rankKey === "conf") return h.conf ?? null;
      if (rankKey === "lg") return h.lg ?? null;
      return wcByIdx[idx]?.[abbr] ?? null;
    },
    [history, wcByIdx]
  );

  const movementFor = useCallback(
    (t: StandingItem, key: RankKey): number | null => {
      if (prevIdx == null) return null;
      const prev = historyValue(abbrOf(t), prevIdx, "rank", key);
      const cur = currentRank(t, key);
      if (prev == null || !cur || cur === 99) return null;
      return prev - cur;
    },
    [prevIdx, historyValue, currentRank]
  );

  const pctSeries = useCallback(
    (abbr: string) => (history?.teams[abbr] ?? []).map((h) => (h ? h.pct : null)).slice(-8),
    [history]
  );

  const isDefaultSort = sortKey === "points" && sortOrder === "desc";

  const orderTeams = useCallback(
    (teams: StandingItem[], key: RankKey) => {
      if (isDefaultSort) return [...teams].sort((a, b) => currentRank(a, key) - currentRank(b, key));
      return [...teams].sort((a, b) => {
        const va = (a[sortKey] as number) ?? 0;
        const vb = (b[sortKey] as number) ?? 0;
        if (va !== vb) return sortOrder === "asc" ? va - vb : vb - va;
        return b.points - a.points || b.regulationWins - a.regulationWins || b.goalDifferential - a.goalDifferential;
      });
    },
    [isDefaultSort, sortKey, sortOrder, currentRank]
  );

  const groups = useMemo<SectionGroup[]>(() => {
    if (!standings.length) return [];

    if (viewMode === "league") {
      return [
        {
          id: "league",
          sections: [
            {
              id: "league-all",
              title: "League Standings",
              subtitle: `All ${standings.length} teams`,
              teams: standings,
              rankKey: "lg",
              rankMax: Math.max(standings.length, config.playoffCutoffLeague),
              cutoff: isPwhl ? config.playoffCutoffLeague : undefined,
              cutoffLabel: isPwhl ? "Playoff line" : undefined,
            },
          ],
        },
      ];
    }

    if (viewMode === "conference") {
      const confCutoff = config.playoffCutoffPerConference;
      return [
        {
          id: "conf",
          twoCol: true,
          sections: CONFERENCE_ORDER.map((conf) => {
            const confTeams = standings.filter((t) => t.conferenceName === conf);
            return {
              id: `conf-${conf}`,
              title: `${conf} Conference`,
              subtitle: `${confCutoff} teams per conference make the playoffs`,
              teams: confTeams,
              rankKey: "conf" as RankKey,
              rankMax: Math.max(confCutoff, confTeams.length),
              cutoff: confCutoff,
              cutoffLabel: "Playoff line",
              cutoffHint: isPwhl
                ? `Top ${confCutoff} per conference qualify for the ${config.trophyName} Playoffs`
                : `Top ${confCutoff} by points shown above · badges show exact berths`,
            };
          }),
        },
      ];
    }

    if (viewMode === "wildcard") {
      return CONFERENCE_ORDER.map((conf) => {
        const confTeams = standings.filter((t) => t.conferenceName === conf);
        const divisions = DIVISION_ORDER.filter((d) => confTeams.some((t) => t.divisionName === d));
        const leaderSections: Section[] = divisions.map((div) => ({
          id: `wc-${conf}-${div}`,
          title: `${div} Division`,
          subtitle: "Top 3 qualify automatically",
          teams: confTeams.filter((t) => t.divisionName === div && t.divisionSequence <= 3),
          rankKey: "div",
          rankMax: 3,
        }));
        const raceTeams = confTeams.filter((t) => t.divisionSequence > 3);
        return {
          id: `wc-${conf}`,
          heading: `${conf} Conference`,
          twoCol: true,
          sections: [
            ...leaderSections,
            {
              id: `wc-${conf}-race`,
              title: "Wild Card Race",
              subtitle: "Best 2 remaining teams in the conference qualify",
              teams: raceTeams,
              rankKey: "wc" as RankKey,
              rankMax: Math.max(2, raceTeams.length),
              cutoff: 2,
              cutoffLabel: "Wild Card line",
              cutoffHint: "Top 2 take the last playoff spots",
            },
          ],
        };
      });
    }

    // Division view
    return [
      {
        id: "div",
        twoCol: true,
        sections: DIVISION_ORDER.map((div) => {
          const teams = standings.filter((t) => t.divisionName === div);
          return {
            id: `div-${div}`,
            title: `${div} Division`,
            subtitle: teams[0] ? `${teams[0].conferenceName} Conference` : undefined,
            teams,
            rankKey: "div" as RankKey,
            rankMax: Math.max(3, teams.length),
            cutoff: 3,
            cutoffLabel: "Playoff line",
            cutoffHint: "Top 3 get a division spot · teams below chase the 2 Wild Cards",
          };
        }),
      },
    ];
  }, [standings, viewMode, config.playoffCutoffPerConference, config.playoffCutoffLeague, config.trophyName, isPwhl]);

  const allSectionIds = useMemo(() => groups.flatMap((g) => g.sections.map((s) => s.id)), [groups]);
  const allCollapsed = allSectionIds.length > 0 && allSectionIds.every((id) => collapsed.has(id));
  const hasClinch = standings.some((t) => t.clinchIndicator);

  // ---------- Handlers ----------

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      if (key === "points" && sortOrder === "asc") {
        setSortOrder("desc");
      } else {
        setSortOrder((o) => (o === "desc" ? "asc" : "desc"));
      }
    } else {
      setSortKey(key);
      setSortOrder("desc");
    }
  };

  const toggleSet = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, id: string) =>
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const setAllCollapsed = (collapse: boolean) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      allSectionIds.forEach((id) => (collapse ? next.add(id) : next.delete(id)));
      return next;
    });

  const openTeam = (abbr: string) => {
    if (abbr) navigate(leaguePath("/teams"), { state: { selectedTeam: abbr, fromStandings: true } });
  };

  // ---------- Renderers ----------

  const renderTrendPanel = (section: Section, ordered: StandingItem[]) => {
    if (!history) {
      return (
        <div className="st-trend-panel">
          <div className="st-trend-loading">{historyFailed ? "Trend data is unavailable right now." : "Loading trend data…"}</div>
        </div>
      );
    }
    const abbrs = ordered.map(abbrOf);
    const colors = assignChartColors(abbrs, league);
    const series: TrendSeries[] = ordered.map((t) => {
      const abbr = abbrOf(t);
      return {
        abbr,
        name: t.teamName?.default,
        logo: t.teamLogo,
        color: colors[abbr],
        values: history.dates.map((_, i) => historyValue(abbr, i, trendMetric, section.rankKey)),
      };
    });
    const metricInfo = METRIC_OPTIONS.find((m) => m.id === trendMetric)!;
    return (
      <div className="st-trend-panel">
        <div className="st-trend-panel-head">
          <span className="st-trend-panel-title">Last {history.dates.length} weeks</span>
          <div className="st-seg" role="tablist" aria-label="Trend metric">
            {METRIC_OPTIONS.map((m) => (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={trendMetric === m.id}
                className={trendMetric === m.id ? "active" : ""}
                onClick={() => setTrendMetric(m.id)}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>
        <StandingsTrendChart
          dates={history.dates}
          series={series}
          metric={trendMetric}
          rankMax={section.rankMax}
          rankCutoff={section.cutoff}
          height={isMobile ? 210 : 240}
          compact={isMobile}
        />
        <p className="st-trend-caption">
          {metricInfo.caption} Tap a team below to highlight its line.
        </p>
      </div>
    );
  };

  const renderCutoff = (section: Section, cutoffTeam: StandingItem, mobile: boolean) => (
    <div className={`st-cutoff${mobile ? " st-cutoff-mobile" : ""}`}>
      <span className="st-cutoff-line" aria-hidden="true" />
      <span className="st-cutoff-label">
        <span className="st-cutoff-name">{section.cutoffLabel}</span>
        <span className="st-cutoff-sep" aria-hidden="true">·</span>
        <span className="st-cutoff-pts">{cutoffTeam.points} pts cutoff</span>
      </span>
      <span className="st-cutoff-line" aria-hidden="true" />
    </div>
  );

  const renderDesktopTable = (section: Section, ordered: StandingItem[], showLine: boolean, cutoffTeam: StandingItem | null) => (
    <div className="st-desktop">
      <div className="st-table-wrap">
        <table className="st-table">
          <thead>
            <tr>
              <th className="st-th-rank" title="Position (color = playoff status)">#</th>
              <th className="st-th-team">Team</th>
              {COLUMNS.map((c) => (
                <th
                  key={c.key}
                  className={`st-th-num sortable${sortKey === c.key ? " sorted" : ""}${c.key === "points" ? " st-th-pts" : ""}`}
                  onClick={() => handleSort(c.key)}
                  title={`${c.title} — click to sort`}
                  aria-sort={sortKey === c.key ? (sortOrder === "desc" ? "descending" : "ascending") : "none"}
                >
                  {c.label}
                  {sortKey === c.key && <span className="st-sort-arrow">{sortOrder === "desc" ? "↓" : "↑"}</span>}
                </th>
              ))}
              <th className="st-th-num" title="Current streak">STRK</th>
              <th className="st-th-num" title="Record in last 10 games">L10</th>
              <th className="st-th-num" title="Point % trend over recent weeks">TREND</th>
            </tr>
          </thead>
          <tbody>
            {ordered.map((team, idx) => {
              const abbr = abbrOf(team);
              const st = status[abbr];
              const below = showLine && section.cutoff != null && idx >= section.cutoff;
              const back = below && cutoffTeam ? cutoffTeam.points - team.points : null;
              const streak = (team.streakCode || "").toLowerCase();
              return (
                <Fragment key={abbr || idx}>
                  {showLine && cutoffTeam && idx === section.cutoff && (
                    <tr className="st-cutoff-row">
                      <td colSpan={COLUMNS.length + 5}>{renderCutoff(section, cutoffTeam, false)}</td>
                    </tr>
                  )}
                  <tr
                    className={`st-row${below ? " is-below" : ""}`}
                    style={
                      {
                        "--team": getTeamColor(abbr, league),
                        "--team-text": getReadableTeamColor(abbr, league),
                      } as React.CSSProperties
                    }
                  >
                    <td className="st-td-rank">
                      <span className={`st-rank st-rank-${st?.type ?? "out"}`} title={st?.desc}>
                        {idx + 1}
                      </span>
                    </td>
                    <td className="st-td-team">
                      <button type="button" className="st-team-btn" onClick={() => openTeam(abbr)} title={`View ${team.teamName?.default} roster`}>
                        <img src={team.teamLogo} alt="" className="st-team-logo" />
                        <span className="st-team-name">{team.teamName?.default}</span>
                        <span className="st-team-meta">
                          <span className="st-team-abbr">{abbr}</span>
                          <MoveIndicator delta={movementFor(team, section.rankKey)} since={prevDateLabel} />
                          <ClinchBadge code={team.clinchIndicator} />
                        </span>
                      </button>
                    </td>
                    <td>{team.gamesPlayed}</td>
                    <td>{team.wins}</td>
                    <td>{team.losses}</td>
                    <td>{team.otLosses}</td>
                    <td className="st-td-pts">
                      <span className="st-pts">{team.points}</span>
                      {back != null && back > 0 && <span className="st-back">{back} back</span>}
                    </td>
                    <td>{(team.pointPctg || 0).toFixed(3).replace(/^0/, "")}</td>
                    <td>{team.regulationWins}</td>
                    <td>{team.goalFor}</td>
                    <td>{team.goalAgainst}</td>
                    <td className={team.goalDifferential > 0 ? "pos" : team.goalDifferential < 0 ? "neg" : ""}>
                      {team.goalDifferential > 0 ? `+${team.goalDifferential}` : team.goalDifferential}
                    </td>
                    <td>
                      <span className={`st-streak ${streak}`}>
                        {team.streakCode}
                        {team.streakCount}
                      </span>
                    </td>
                    <td className="st-muted">
                      {team.l10Wins}-{team.l10Losses}-{team.l10OtLosses}
                    </td>
                    <td className="st-td-trend">
                      {history ? <Sparkline values={pctSeries(abbr)} /> : <span className="st-spark-empty">…</span>}
                    </td>
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );

  const renderMobileList = (section: Section, ordered: StandingItem[], showLine: boolean, cutoffTeam: StandingItem | null) => (
    <div className="st-mobile">
      {ordered.map((team, idx) => {
        const abbr = abbrOf(team);
        const st = status[abbr];
        const below = showLine && section.cutoff != null && idx >= section.cutoff;
        const back = below && cutoffTeam ? cutoffTeam.points - team.points : null;
        const expandKey = `${section.id}:${abbr}`;
        const isOpen = expandedTeams.has(expandKey);
        const teamSeries: TrendSeries[] = history
          ? [
              {
                abbr,
                name: team.teamName?.default,
                color: getReadableTeamColor(abbr, league),
                values: history.dates.map((_, i) => historyValue(abbr, i, "points", section.rankKey)),
              },
            ]
          : [];
        return (
          <Fragment key={abbr || idx}>
            {showLine && cutoffTeam && idx === section.cutoff && renderCutoff(section, cutoffTeam, true)}
            <div
              className={`st-mcard${isOpen ? " is-open" : ""}${below ? " is-below" : ""}`}
              style={
                {
                  "--team": getTeamColor(abbr, league),
                  "--team-text": getReadableTeamColor(abbr, league),
                } as React.CSSProperties
              }
            >
              <button type="button" className="st-mrow" onClick={() => toggleSet(setExpandedTeams, expandKey)} aria-expanded={isOpen}>
                <span className={`st-rank st-rank-${st?.type ?? "out"}`}>{idx + 1}</span>
                <img src={team.teamLogo} alt="" className="st-mlogo" />
                <span className="st-mteam">
                  <span className="st-mabbr">
                    {abbr}
                    <MoveIndicator delta={movementFor(team, section.rankKey)} since={prevDateLabel} />
                    <ClinchBadge code={team.clinchIndicator} />
                  </span>
                  <span className="st-mname">{team.teamCommonName?.default || team.teamName?.default}</span>
                </span>
                <span className="st-mrecord">
                  {team.wins}-{team.losses}-{team.otLosses}
                </span>
                <span className="st-mspark">
                  {history ? <Sparkline values={pctSeries(abbr)} width={44} height={20} /> : null}
                </span>
                <span className="st-mpts-wrap">
                  <span className="st-pts">{team.points}</span>
                  {back != null && back > 0 && <span className="st-back">−{back}</span>}
                </span>
                <ChevronDown size={16} className="st-mchev" />
              </button>

              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.div
                    key="detail"
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.2 }}
                    style={{ overflow: "hidden" }}
                  >
                    <div className="st-mdetail">
                      <div className={`st-mstatus st-mstatus-${st?.type ?? "out"}`}>
                        <span className={`st-rank sm st-rank-${st?.type ?? "out"}`}>{idx + 1}</span>
                        {st?.desc}
                        {back != null && back > 0 ? ` · ${back} pts back of the line` : ""}
                      </div>
                      <div className="st-mstats">
                        {[
                          ["GP", team.gamesPlayed],
                          ["P%", (team.pointPctg || 0).toFixed(3).replace(/^0/, "")],
                          ["RW", team.regulationWins],
                          ["DIFF", team.goalDifferential > 0 ? `+${team.goalDifferential}` : team.goalDifferential],
                          ["GF", team.goalFor],
                          ["GA", team.goalAgainst],
                          ["STRK", `${team.streakCode ?? ""}${team.streakCount ?? ""}`],
                          ["L10", `${team.l10Wins}-${team.l10Losses}-${team.l10OtLosses}`],
                        ].map(([label, value]) => (
                          <div key={label as string} className="st-mstat">
                            <span className="st-mstat-label">{label}</span>
                            <span className="st-mstat-value">{value}</span>
                          </div>
                        ))}
                      </div>
                      {history && (
                        <div className="st-mchart">
                          <div className="st-mchart-title">Points by week</div>
                          <StandingsTrendChart dates={history.dates} series={teamSeries} metric="points" height={140} compact />
                        </div>
                      )}
                      <button type="button" className="st-roster-btn" onClick={() => openTeam(abbr)}>
                        View {team.teamCommonName?.default || abbr} roster <ArrowRight size={14} />
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </Fragment>
        );
      })}
    </div>
  );

  const renderSection = (section: Section) => {
    const ordered = orderTeams(section.teams, section.rankKey);
    const isCollapsed = collapsed.has(section.id);
    const showTrend = trendOpen.has(section.id);
    const showLine = isDefaultSort && section.cutoff != null && ordered.length > section.cutoff;
    const cutoffTeam = showLine ? ordered[(section.cutoff as number) - 1] : null;

    return (
      <section key={section.id} className={`st-card${isCollapsed ? " is-collapsed" : ""}`}>
        <header className="st-card-header">
          <button type="button" className="st-card-toggle" onClick={() => toggleSet(setCollapsed, section.id)} aria-expanded={!isCollapsed}>
            <ChevronDown size={18} className="st-chevron" />
            <span className="st-card-titles">
              <span className="st-card-title">{section.title}</span>
              {section.subtitle && <span className="st-card-subtitle">{section.subtitle}</span>}
            </span>
            {isCollapsed && (
              <span className="st-collapsed-summary">
                {orderTeams(section.teams, section.rankKey)
                  .slice(0, 3)
                  .map((t) => (
                    <span key={abbrOf(t)} className="st-sum-team">
                      <img src={t.teamLogo} alt="" />
                      <span className="st-sum-abbr">{abbrOf(t)}</span>
                      <span className="st-sum-pts">{t.points}</span>
                    </span>
                  ))}
              </span>
            )}
          </button>
          {!isCollapsed && (
            <button
              type="button"
              className={`st-trend-toggle${showTrend ? " active" : ""}`}
              onClick={() => toggleSet(setTrendOpen, section.id)}
              aria-pressed={showTrend}
              title="Show how these teams have trended week by week"
            >
              <TrendingUp size={15} />
              <span>Trends</span>
            </button>
          )}
        </header>

        <AnimatePresence initial={false}>
          {!isCollapsed && (
            <motion.div
              key="body"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.22, ease: "easeOut" }}
              style={{ overflow: "hidden" }}
            >
              {showTrend && renderTrendPanel(section, ordered)}
              {renderDesktopTable(section, ordered, showLine, cutoffTeam)}
              {renderMobileList(section, ordered, showLine, cutoffTeam)}
            </motion.div>
          )}
        </AnimatePresence>
      </section>
    );
  };

  return (
    <div className="st-page">
      <div className="st-header">
        <div className="st-title-group">
          <h1 className="page-title">{config.name} Standings</h1>
          <p className="st-subtitle">
            {isPwhl
              ? "Live PWHL standings (3-2-1-0 points system: 3 RW · 2 OTW · 1 OTL)"
              : "Live NHL standings, playoff picture and weekly trends"}
          </p>
        </div>
        <div className="st-tabs" role="tablist" aria-label="Standings view">
          {availableTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={viewMode === tab.id}
              className={`st-tab${viewMode === tab.id ? " active" : ""}`}
              onClick={() => setViewMode(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="st-toolbar">
        <div className="st-legend">
          <span className="st-legend-item">
            <span className="st-rank sm st-rank-div">1</span> {config.hasDivisions ? "Division spot" : "Playoff spot"}
          </span>
          {config.hasWildCard && (
            <span className="st-legend-item">
              <span className="st-rank sm st-rank-wc">1</span> Wild Card
            </span>
          )}
          <span className="st-legend-item">
            <span className="st-rank sm st-rank-out">1</span> Outside
          </span>
          {prevIdx != null && (
            <span className="st-legend-item">
              <span className="st-move up">▲</span>
              <span className="st-move down">▼</span> Moved since {prevDateLabel}
            </span>
          )}
          {hasClinch && (
            <span className="st-legend-item st-legend-clinch" title={Object.entries(CLINCH_LABELS).map(([k, v]) => `${k}: ${v}`).join("\n")}>
              <span className="st-clinch">x</span> Clinched · <span className="st-clinch e">e</span> Eliminated
            </span>
          )}
        </div>
        {allSectionIds.length > 1 && (
          <button type="button" className="st-ghost-btn" onClick={() => setAllCollapsed(!allCollapsed)}>
            {allCollapsed ? <ChevronsUpDown size={15} /> : <ChevronsDownUp size={15} />}
            {allCollapsed ? "Expand all" : "Collapse all"}
          </button>
        )}
      </div>

      {!isDefaultSort && (
        <div className="st-sort-note">
          Sorted by {COLUMNS.find((c) => c.key === sortKey)?.title.toLowerCase()} — playoff lines are hidden.{" "}
          <button
            type="button"
            onClick={() => {
              setSortKey("points");
              setSortOrder("desc");
            }}
          >
            Reset to standings order
          </button>
        </div>
      )}

      {loading && <div className="st-loading">Loading standings…</div>}
      {error && <div className="alert-error mt-6">{error}</div>}

      {!loading && !error && (
        <motion.div key={viewMode} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="st-groups">
          {groups.map((group) => (
            <div key={group.id} className="st-group">
              {group.heading && (
                <h2 className="st-group-title">
                  <Trophy size={17} /> {group.heading}
                </h2>
              )}
              <div className={`st-grid${group.twoCol ? " two" : ""}`}>{group.sections.map(renderSection)}</div>
            </div>
          ))}
        </motion.div>
      )}
    </div>
  );
}
