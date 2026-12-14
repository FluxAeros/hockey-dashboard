import { useMemo, useState } from "react";
import { Award, BarChart3, Calendar, HeartPulse, History, Shield, Trophy, Users } from "lucide-react";
import type {
  GameInsights,
  GameStats,
  GoalieGameStat,
  InjuryItem,
  LifetimeMatchup,
  MatchupsResponse,
  TeamRankingEntry,
} from "../types";
import { getTeamColor, getReadableTeamColor, formatLocalDateString } from "../utils/helpers";
import { useLeague } from "../context/LeagueContext";
import { MatchupBoard } from "./MatchupBoard";
import "./GameInsightsPanel.css";

interface GameInsightsPanelProps {
  insights: GameInsights | null;
  stats: GameStats;
  awayTeamAbbr: string;
  homeTeamAbbr: string;
  homeTeamId?: number | null;
  gameState?: string;
  awayRanking?: TeamRankingEntry | null;
  homeRanking?: TeamRankingEntry | null;
  awayInjuries?: InjuryItem[];
  homeInjuries?: InjuryItem[];
  lifetimeMatchup?: LifetimeMatchup | null;
  matchups?: MatchupsResponse | null;
}

type InsightTab = "stats" | "goalies" | "scoring" | "series" | "matchups";

function formatPeriodLabel(p: number, type: string): string {
  const t = (type || "REG").toUpperCase();
  if (t === "OT") return p > 4 ? `${p - 3}OT` : "OT";
  if (t === "SO") return "SO";
  if (p === 1) return "1st";
  if (p === 2) return "2nd";
  if (p === 3) return "3rd";
  return `P${p}`;
}

function parseNumeric(val: string | number | null | undefined): number {
  if (typeof val === "number") return val;
  if (!val) return 0;
  const s = String(val).replace("%", "").trim();
  if (s.includes("/")) {
    const [a] = s.split("/");
    return parseFloat(a) || 0;
  }
  return parseFloat(s) || 0;
}

function formatStatDisplay(key: string, val: string | number | null | undefined): string {
  if (val == null || val === "") return "—";
  if (key === "faceoffWinningPctg") {
    const n = typeof val === "number" ? val : parseFloat(String(val));
    if (!Number.isNaN(n)) {
      const pct = n <= 1 ? n * 100 : n;
      return `${pct.toFixed(1)}%`;
    }
  }
  return String(val);
}

const TEAM_STAT_ROWS: Array<{ key: string; label: string }> = [
  { key: "sog", label: "Shots on Goal" },
  { key: "faceoffWinningPctg", label: "Faceoff %" },
  { key: "powerPlay", label: "Power Play" },
  { key: "hits", label: "Hits" },
  { key: "blockedShots", label: "Blocked Shots" },
  { key: "pim", label: "Penalty Minutes" },
  { key: "takeaways", label: "Takeaways" },
  { key: "giveaways", label: "Giveaways" },
];

export function GameInsightsPanel({
  insights,
  stats,
  awayTeamAbbr,
  homeTeamAbbr,
  homeTeamId = null,
  gameState,
  awayRanking,
  homeRanking,
  awayInjuries = [],
  homeInjuries = [],
  lifetimeMatchup,
  matchups,
}: GameInsightsPanelProps) {
  const { league, isPwhl } = useLeague();
  const stateUpper = (gameState || "").toUpperCase();
  const isPreGame = !["LIVE", "CRIT", "FINAL", "OFF", "OVER"].includes(stateUpper);

  const [activeTab, setActiveTab] = useState<InsightTab>(() => (isPreGame ? "series" : "stats"));
  const [linescoreMode, setLinescoreMode] = useState<"goals" | "sog">("goals");

  const awayColor = getTeamColor(awayTeamAbbr, league);
  const homeColor = getTeamColor(homeTeamAbbr, league);
  const awayText = getReadableTeamColor(awayTeamAbbr, league);
  const homeText = getReadableTeamColor(homeTeamAbbr, league);

  const statRows = useMemo(() => {
    if (!insights?.teamStats) return [];
    return TEAM_STAT_ROWS.filter((r) => insights.teamStats[r.key] != null);
  }, [insights]);

  const hasLinescore = Boolean(insights?.linescore?.byPeriod?.length);
  const hasGoalies = Boolean(insights?.goalies?.away?.length || insights?.goalies?.home?.length);
  const hasScoring = Boolean(insights?.scoringSummary?.some((p) => p.goals.length > 0));
  const hasInjuries = awayInjuries.length > 0 || homeInjuries.length > 0;
  const hasMatchups = Boolean(matchups?.team1?.players?.length || matchups?.team2?.players?.length);
  const hasSeries = Boolean(
    insights?.seasonSeries?.games?.length || awayRanking || homeRanking || lifetimeMatchup || hasInjuries
  );
  const hasThreeStars = Boolean(insights?.threeStars?.length);

  if (!insights && !awayRanking && !homeRanking && !lifetimeMatchup && !hasInjuries && !hasMatchups) return null;

  const renderGoalieCard = (goalie: GoalieGameStat, teamAbbr: string, teamText: string, xgAgainst: number, isOnlyGoalie: boolean) => {
    const svPctStr =
      goalie.savePctg != null
        ? goalie.savePctg.toFixed(3).replace(/^0/, "")
        : goalie.shotsAgainst > 0
          ? (goalie.saves / goalie.shotsAgainst).toFixed(3).replace(/^0/, "")
          : "—";
    // Only compute live GSAx if this goalie played the whole game (single goalie on team)
    const gsax = isOnlyGoalie && goalie.shotsAgainst > 0 ? xgAgainst - goalie.goalsAgainst : null;

    return (
      <div key={goalie.playerId ?? goalie.name} className="gi-goalie-card">
        <div className="gi-goalie-head">
          {goalie.headshot ? (
            <img src={goalie.headshot} alt={goalie.name} className="gi-goalie-img" />
          ) : (
            <div className="gi-goalie-fallback">🥅</div>
          )}
          <div className="gi-goalie-id">
            <span className="gi-goalie-team" style={{ color: teamText }}>
              {teamAbbr} {goalie.sweaterNumber != null ? `#${goalie.sweaterNumber}` : ""}
              {goalie.decision ? ` · ${goalie.decision}` : ""}
            </span>
            <span className="gi-goalie-name">{goalie.name}</span>
            <span className="gi-goalie-toi">TOI {goalie.toi}</span>
          </div>
        </div>
        <div className="gi-goalie-metrics">
          <div className="gi-gm">
            <span className="gi-gm-label">SV / SA</span>
            <span className="gi-gm-val">
              {goalie.saves}/{goalie.shotsAgainst}
            </span>
          </div>
          <div className="gi-gm">
            <span className="gi-gm-label">SV%</span>
            <span className="gi-gm-val">{svPctStr}</span>
          </div>
          <div className="gi-gm" title="Goals Saved Above Expected (Expected Goals Against minus Goals Allowed)">
            <span className="gi-gm-label">GSAx</span>
            <span
              className={`gi-gm-val${
                gsax != null ? (gsax > 0.15 ? " pos" : gsax < -0.15 ? " neg" : "") : ""
              }`}
            >
              {gsax != null ? `${gsax >= 0 ? "+" : ""}${gsax.toFixed(2)}` : "—"}
            </span>
          </div>
        </div>
      </div>
    );
  };

  const renderRankChip = (rank?: number) => {
    if (!rank) return null;
    const topCut = isPwhl ? 4 : 8;
    const botCut = isPwhl ? 9 : 25;
    const tier = rank <= topCut ? "top" : rank >= botCut ? "bot" : "mid";
    return <span className={`gi-rank-chip ${tier}`}>#{rank}</span>;
  };

  return (
    <div className="gi-panel">
      {/* Three Stars of the Game (Final Games) */}
      {hasThreeStars && insights && (
        <div className="gi-stars-bar">
          <div className="gi-section-kicker">
            <Award size={14} /> Three Stars of the Game
          </div>
          <div className="gi-stars-grid">
            {insights.threeStars.map((st) => {
              const tColor = getReadableTeamColor(st.teamAbbr, league);
              const statLine =
                st.position === "G"
                  ? `${st.savePctg != null ? st.savePctg.toFixed(3).replace(/^0/, "") + " SV%" : ""}`
                  : `${st.goals ?? 0}G · ${st.assists ?? 0}A`;
              return (
                <div key={st.star} className="gi-star-card">
                  <span className="gi-star-num">★{st.star}</span>
                  {st.headshot && <img src={st.headshot} alt={st.name} className="gi-star-img" />}
                  <div className="gi-star-info">
                    <span className="gi-star-name">{st.name}</span>
                    <span className="gi-star-meta">
                      <span style={{ color: tColor, fontWeight: 800 }}>{st.teamAbbr}</span>
                      {statLine ? ` · ${statLine}` : ""}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Period-by-Period Linescore */}
      {hasLinescore && insights && (
        <div className="gi-linescore-wrap">
          <div className="gi-linescore-head">
            <span className="gi-section-kicker">Linescore</span>
            <div className="gi-mini-seg">
              <button
                type="button"
                className={linescoreMode === "goals" ? "active" : ""}
                onClick={() => setLinescoreMode("goals")}
              >
                Goals
              </button>
              <button
                type="button"
                className={linescoreMode === "sog" ? "active" : ""}
                onClick={() => setLinescoreMode("sog")}
              >
                Shots
              </button>
            </div>
          </div>
          <div className="gi-linescore-scroll">
            <table className="gi-linescore-table">
              <thead>
                <tr>
                  <th className="gi-ls-team-col">Team</th>
                  {insights.linescore.byPeriod.map((bp, i) => (
                    <th key={i}>{formatPeriodLabel(bp.period, bp.periodType)}</th>
                  ))}
                  <th className="gi-ls-total">T</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="gi-ls-team-col" style={{ color: awayText }}>
                    {awayTeamAbbr}
                  </td>
                  {insights.linescore.byPeriod.map((bp, i) => (
                    <td key={i}>
                      {linescoreMode === "goals" ? bp.awayGoals : (bp.awaySog ?? "—")}
                    </td>
                  ))}
                  <td className="gi-ls-total" style={{ color: awayText }}>
                    {linescoreMode === "goals"
                      ? insights.linescore.totals.awayGoals
                      : insights.linescore.totals.awaySog}
                  </td>
                </tr>
                <tr>
                  <td className="gi-ls-team-col" style={{ color: homeText }}>
                    {homeTeamAbbr}
                  </td>
                  {insights.linescore.byPeriod.map((bp, i) => (
                    <td key={i}>
                      {linescoreMode === "goals" ? bp.homeGoals : (bp.homeSog ?? "—")}
                    </td>
                  ))}
                  <td className="gi-ls-total" style={{ color: homeText }}>
                    {linescoreMode === "goals"
                      ? insights.linescore.totals.homeGoals
                      : insights.linescore.totals.homeSog}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Section Tabs */}
      <div className="gi-tabs" role="tablist">
        {statRows.length > 0 && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "stats"}
            className={`gi-tab${activeTab === "stats" ? " active" : ""}`}
            onClick={() => setActiveTab("stats")}
          >
            <BarChart3 size={14} /> Team Stats
          </button>
        )}
        {hasGoalies && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "goalies"}
            className={`gi-tab${activeTab === "goalies" ? " active" : ""}`}
            onClick={() => setActiveTab("goalies")}
          >
            <Shield size={14} /> Goalies &amp; GSAx
          </button>
        )}
        {hasScoring && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "scoring"}
            className={`gi-tab${activeTab === "scoring" ? " active" : ""}`}
            onClick={() => setActiveTab("scoring")}
          >
            <Trophy size={14} /> Scoring
          </button>
        )}
        {hasSeries && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "series"}
            className={`gi-tab${activeTab === "series" ? " active" : ""}`}
            onClick={() => setActiveTab("series")}
          >
            <Calendar size={14} /> Matchup &amp; Ranks
          </button>
        )}
        {hasMatchups && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "matchups"}
            className={`gi-tab${activeTab === "matchups" ? " active" : ""}`}
            onClick={() => setActiveTab("matchups")}
          >
            <Users size={14} /> Line Matchups
          </button>
        )}
      </div>

      {/* Tab Body */}
      <div className="gi-body">
        {activeTab === "stats" && statRows.length > 0 && insights && (
          <div className="gi-stats-list">
            {statRows.map(({ key, label }) => {
              const pair = insights.teamStats[key];
              const aNum = parseNumeric(pair?.away);
              const hNum = parseNumeric(pair?.home);
              const total = aNum + hNum;
              const aPct = total > 0 ? (aNum / total) * 100 : 50;
              const hPct = total > 0 ? (hNum / total) * 100 : 50;
              return (
                <div key={key} className="gi-stat-row">
                  <div className="gi-stat-nums">
                    <span className="gi-stat-val" style={{ color: awayText }}>
                      {formatStatDisplay(key, pair?.away)}
                    </span>
                    <span className="gi-stat-label">{label}</span>
                    <span className="gi-stat-val" style={{ color: homeText }}>
                      {formatStatDisplay(key, pair?.home)}
                    </span>
                  </div>
                  <div className="gi-stat-bar">
                    <div className="gi-bar-fill away" style={{ width: `${aPct}%`, backgroundColor: awayColor }} />
                    <div className="gi-bar-fill home" style={{ width: `${hPct}%`, backgroundColor: homeColor }} />
                  </div>
                </div>
              );
            })}
            {(insights.coaches?.away || insights.coaches?.home) && (
              <div className="gi-coaches-strip">
                <span className="gi-coach-item">
                  <span className="gi-coach-abbr" style={{ color: awayText }}>{awayTeamAbbr}</span>{" "}
                  {insights.coaches.away || "—"}
                </span>
                <span className="gi-coach-label">Behind the Bench</span>
                <span className="gi-coach-item right">
                  {insights.coaches.home || "—"}{" "}
                  <span className="gi-coach-abbr" style={{ color: homeText }}>{homeTeamAbbr}</span>
                </span>
              </div>
            )}
          </div>
        )}

        {activeTab === "goalies" && hasGoalies && insights && (
          <div className="gi-goalies-grid">
            <div className="gi-goalies-col">
              {insights.goalies.away.map((g) =>
                renderGoalieCard(g, awayTeamAbbr, awayText, stats.homeXG, insights.goalies.away.length === 1)
              )}
            </div>
            <div className="gi-goalies-col">
              {insights.goalies.home.map((g) =>
                renderGoalieCard(g, homeTeamAbbr, homeText, stats.awayXG, insights.goalies.home.length === 1)
              )}
            </div>
          </div>
        )}

        {activeTab === "scoring" && hasScoring && insights && (
          <div className="gi-scoring-list">
            {insights.scoringSummary
              .filter((p) => p.goals.length > 0)
              .map((per, idx) => (
                <div key={idx} className="gi-scoring-period">
                  <div className="gi-scoring-period-label">
                    {formatPeriodLabel(per.period ?? idx + 1, per.periodType ?? "REG")} Period
                  </div>
                  {per.goals.map((g, gi) => {
                    const gColor = getReadableTeamColor(g.teamAbbr, league);
                    const str = (g.strength || "").toUpperCase();
                    return (
                      <div key={gi} className="gi-goal-row">
                        {g.headshot && <img src={g.headshot} alt={g.scorer} className="gi-goal-img" />}
                        <div className="gi-goal-info">
                          <div className="gi-goal-top">
                            <span className="gi-goal-team" style={{ color: gColor }}>{g.teamAbbr}</span>
                            <span className="gi-goal-scorer">
                              {g.scorer}
                              {g.goalsToDate != null ? ` (${g.goalsToDate})` : ""}
                            </span>
                            {str && str !== "EV" && (
                              <span className={`gi-strength-tag ${str.toLowerCase()}`}>{str}</span>
                            )}
                          </div>
                          <div className="gi-goal-assists">
                            {g.assists.length > 0 ? `Assists: ${g.assists.join(", ")}` : "Unassisted"}
                          </div>
                        </div>
                        <div className="gi-goal-right">
                          <span className="gi-goal-time">{g.timeInPeriod}</span>
                          {g.awayScore != null && g.homeScore != null && (
                            <span className="gi-goal-score">
                              {g.awayScore}–{g.homeScore}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
          </div>
        )}

        {activeTab === "series" && hasSeries && (
          <div className="gi-series-wrap">
            {/* Special Teams & League Rankings Comparison */}
            {(awayRanking || homeRanking) && (
              <div className="gi-rankings-box">
                <div className="gi-section-kicker">Season Special Teams &amp; League Ranks</div>
                <div className="gi-rank-rows">
                  {[
                    {
                      label: "Power Play %",
                      awayVal: awayRanking ? `${awayRanking.ppPct.toFixed(1)}%` : "—",
                      awayRank: awayRanking?.ppRank,
                      homeVal: homeRanking ? `${homeRanking.ppPct.toFixed(1)}%` : "—",
                      homeRank: homeRanking?.ppRank,
                    },
                    {
                      label: "Penalty Kill %",
                      awayVal: awayRanking ? `${awayRanking.pkPct.toFixed(1)}%` : "—",
                      awayRank: awayRanking?.pkRank,
                      homeVal: homeRanking ? `${homeRanking.pkPct.toFixed(1)}%` : "—",
                      homeRank: homeRanking?.pkRank,
                    },
                    {
                      label: "Goals / Game",
                      awayVal: awayRanking ? awayRanking.gfPerGame.toFixed(2) : "—",
                      awayRank: awayRanking?.gfRank,
                      homeVal: homeRanking ? homeRanking.gfPerGame.toFixed(2) : "—",
                      homeRank: homeRanking?.gfRank,
                    },
                    {
                      label: "Goals Against / GP",
                      awayVal: awayRanking ? awayRanking.gaPerGame.toFixed(2) : "—",
                      awayRank: awayRanking?.gaRank,
                      homeVal: homeRanking ? homeRanking.gaPerGame.toFixed(2) : "—",
                      homeRank: homeRanking?.gaRank,
                    },
                  ].map((row) => (
                    <div key={row.label} className="gi-rank-row">
                      <span className="gi-rank-side away">
                        {renderRankChip(row.awayRank)}
                        <strong style={{ color: awayText }}>{row.awayVal}</strong>
                      </span>
                      <span className="gi-rank-label">{row.label}</span>
                      <span className="gi-rank-side home">
                        <strong style={{ color: homeText }}>{row.homeVal}</strong>
                        {renderRankChip(row.homeRank)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Season Series */}
            {insights && insights.seasonSeries.games.length > 0 && (
              <div className="gi-season-series">
                <div className="gi-series-head">
                  <span className="gi-section-kicker">Season Series</span>
                  <span className="gi-series-summary">
                    <span style={{ color: awayText }}>{awayTeamAbbr} {insights.seasonSeries.awayWins}</span>
                    {" – "}
                    <span style={{ color: homeText }}>{insights.seasonSeries.homeWins} {homeTeamAbbr}</span>
                  </span>
                </div>
                <div className="gi-series-games">
                  {insights.seasonSeries.games.map((g) => {
                    const isDone = ["FINAL", "OFF", "OVER"].includes((g.gameState || "").toUpperCase());
                    return (
                      <div key={g.id} className="gi-series-game-row">
                        <span className="gi-sg-date">
                          {g.date ? formatLocalDateString(g.date, { month: "short", day: "numeric" }) : "—"}
                        </span>
                        <span className="gi-sg-matchup">
                          {g.awayAbbr} @ {g.homeAbbr}
                        </span>
                        <span className="gi-sg-result">
                          {isDone && g.awayScore != null && g.homeScore != null
                            ? `${g.awayAbbr} ${g.awayScore} – ${g.homeScore} ${g.homeAbbr}`
                            : g.gameState === "LIVE" || g.gameState === "CRIT"
                              ? "Live"
                              : "Upcoming"}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            {/* 10-Season Head-to-Head History */}
            {lifetimeMatchup && lifetimeMatchup.totalGames > 0 && (() => {
              const aRec = lifetimeMatchup.teams[awayTeamAbbr];
              const hRec = lifetimeMatchup.teams[homeTeamAbbr];
              if (!aRec || !hRec) return null;
              return (
                <div className="gi-h2h-box">
                  <div className="gi-series-head">
                    <span className="gi-section-kicker">
                      <History size={13} /> {isPwhl ? "All-Time PWHL Head-to-Head" : "10-Season Head-to-Head"} ({lifetimeMatchup.seasonsSpan})
                    </span>
                    <span className="gi-h2h-meta">
                      {lifetimeMatchup.totalGames} GP
                      {lifetimeMatchup.playoffGames > 0 ? ` · ${lifetimeMatchup.playoffGames} Playoff` : ""}
                    </span>
                  </div>
                  <div className="gi-h2h-summary">
                    <div className="gi-h2h-team">
                      <span className="gi-h2h-abbr" style={{ color: awayText }}>{awayTeamAbbr}</span>
                      <span className="gi-h2h-rec">{aRec.wins}-{aRec.losses}-{aRec.otLosses}</span>
                      <span className="gi-h2h-gf">{aRec.goalsFor} GF</span>
                    </div>
                    <div className="gi-h2h-bar">
                      <div
                        className="gi-bar-fill"
                        style={{
                          width: `${(aRec.wins / Math.max(1, aRec.wins + hRec.wins)) * 100}%`,
                          backgroundColor: awayColor,
                        }}
                      />
                      <div
                        className="gi-bar-fill"
                        style={{
                          width: `${(hRec.wins / Math.max(1, aRec.wins + hRec.wins)) * 100}%`,
                          backgroundColor: homeColor,
                        }}
                      />
                    </div>
                    <div className="gi-h2h-team right">
                      <span className="gi-h2h-abbr" style={{ color: homeText }}>{homeTeamAbbr}</span>
                      <span className="gi-h2h-rec">{hRec.wins}-{hRec.losses}-{hRec.otLosses}</span>
                      <span className="gi-h2h-gf">{hRec.goalsFor} GF</span>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Injury Report for Both Teams */}
            {hasInjuries && (
              <div className="gi-injuries-box">
                <div className="gi-section-kicker">
                  <HeartPulse size={13} /> Injury Report
                </div>
                <div className="gi-injuries-grid">
                  {[
                    { abbr: awayTeamAbbr, text: awayText, list: awayInjuries },
                    { abbr: homeTeamAbbr, text: homeText, list: homeInjuries },
                  ].map((side) => (
                    <div key={side.abbr} className="gi-inj-col">
                      <div className="gi-inj-team-title" style={{ color: side.text }}>
                        {side.abbr} ({side.list.length})
                      </div>
                      {side.list.length === 0 ? (
                        <div className="gi-inj-healthy">No reported injuries</div>
                      ) : (
                        side.list.slice(0, 6).map((inj) => {
                          const stLow = (inj.status || "").toLowerCase();
                          const badgeCls = stLow.includes("day")
                            ? "dtd"
                            : stLow.includes("ir") || stLow.includes("reserve")
                              ? "ir"
                              : "out";
                          return (
                            <div key={inj.sourceKey} className="gi-inj-row">
                              <div className="gi-inj-main">
                                <span className="gi-inj-name">
                                  {inj.playerName}
                                  {inj.position ? <small> {inj.position}</small> : null}
                                </span>
                                {inj.shortComment && (
                                  <span className="gi-inj-note">{inj.shortComment}</span>
                                )}
                              </div>
                              <span className={`gi-inj-badge ${badgeCls}`}>{inj.status}</span>
                            </div>
                          );
                        })
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === "matchups" && hasMatchups && matchups && (
          <MatchupBoard
            matchups={matchups}
            homeTeamId={homeTeamId}
            homeAbbr={homeTeamAbbr}
            awayAbbr={awayTeamAbbr}
          />
        )}
      </div>
    </div>
  );
}
