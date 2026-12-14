import { useState, useRef, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { RosterCard, type RosterPlayer } from "../components/RosterCard";
import { NewsFeedCard } from "../components/NewsFeedCard";
import { PlayerProfileModal } from "../components/PlayerProfileModal";
import type { TeamRankingEntry, TeamCoachInfo, InjuryItem, NewsArticleItem } from "../types";
import { getTeamColor, getTeamSecondaryColor, getReadableTeamColor } from "../utils/helpers";
import { NHL_TEAMS, TEAM_CONFERENCE, STANLEY_CUPS, getTeamCityAndMascot } from "../utils/teamsData";
import {
  PWHL_TEAMS,
  PWHL_TEAM_CONFERENCE,
  PWHL_TEAM_NAME_PARTS,
  WALTER_CUPS,
  PWHL_TEAM_DESCRIPTIONS,
  getWalterCupStory,
} from "../utils/pwhlTeamsData";
import { TEAM_DESCRIPTIONS } from "../utils/teamDescriptions";
import { getCupStory } from "../utils/stanleyCupStories";
import { ArrowLeft, Trophy, Star, ClipboardList, HeartPulse, Sparkles } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { useAuth } from "../context/AuthContext";
import { useLeague } from "../context/LeagueContext";
import "./TeamsRedesign.css";

import { API_BASE } from "../utils/api";

const gridContainerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.03,
      delayChildren: 0.05,
    },
  },
  exit: { opacity: 0, transition: { duration: 0.15 } },
};

const teamCardVariants = {
  hidden: { opacity: 0, y: 20, scale: 0.94 },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { type: "spring" as const, stiffness: 280, damping: 24, mass: 0.8 },
  },
};

export default function Teams() {
  const location = useLocation();
  const navigate = useNavigate();
  const isSelectingForFollow = Boolean(location.state?.fromAddFollowed);

  const { isFavorite, toggleFavorite } = useAuth();
  const { league, config, isPwhl, leaguePath } = useLeague();
  const [selectedTeam, setSelectedTeam] = useState<string | null>(null);
  const [cameFromStandings, setCameFromStandings] = useState<boolean>(false);
  const [raisingTeam, setRaisingTeam] = useState<string | null>(null);
  const [conferenceFilter, setConferenceFilter] = useState<"All" | "Eastern" | "Western">("All");
  const [rosterTab, setRosterTab] = useState<"forwards" | "defensemen" | "goalies">("forwards");
  const hasAnimatedGrid = useRef(false);
  
  const [roster, setRoster] = useState<{
    forwards: RosterPlayer[];
    defensemen: RosterPlayer[];
    goalies: RosterPlayer[];
  } | null>(null);
  
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedPlayer, setSelectedPlayer] = useState<RosterPlayer | null>(null);
  const [playerDetails, setPlayerDetails] = useState<any>(null);
  const [playerLoading, setPlayerLoading] = useState<boolean>(false);

  const [teamRankings, setTeamRankings] = useState<Record<string, TeamRankingEntry>>({});
  const [coachInfo, setCoachInfo] = useState<TeamCoachInfo | null>(null);
  const [teamInjuries, setTeamInjuries] = useState<InjuryItem[]>([]);
  const [teamNews, setTeamNews] = useState<NewsArticleItem[]>([]);
  const [selectedCupYear, setSelectedCupYear] = useState<number | null>(null);

  useEffect(() => {
    setSelectedTeam(null);
    setRoster(null);
    setSelectedPlayer(null);
    setSelectedCupYear(null);
    setConferenceFilter("All");
    hasAnimatedGrid.current = false;
  }, [league]);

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

  const handleSelectTeam = async (abbr: string) => {
    window.scrollTo({ top: 0, behavior: 'instant' });
    setSelectedTeam(abbr);
    setLoading(true);
    setError(null);
    setRoster(null);
    setCoachInfo(null);
    setTeamInjuries([]);
    setTeamNews([]);
    setSelectedCupYear(null);
    setRosterTab("forwards");

    try {
      const res = await fetch(`${API_BASE}${config.apiPrefix}/team/${abbr}/overview`);
      if (res.status === 429) throw new Error(`Too many requests to ${config.name} API. Please wait a moment.`);
      if (res.ok) {
        const data = await res.json();
        const r = data.roster || {};
        setRoster({
          forwards: r.forwards || [],
          defensemen: r.defensemen || [],
          goalies: r.goalies || [],
        });
        if (data.coach) setCoachInfo(data.coach);
        if (Array.isArray(data.injuries)) setTeamInjuries(data.injuries);
        if (Array.isArray(data.news)) setTeamNews(data.news);
      } else {
        // Fallback to standalone roster endpoint if backend hasn't been updated yet
        const fallback = await fetch(`${API_BASE}${config.apiPrefix}/roster/${abbr}`);
        if (!fallback.ok) throw new Error("Failed to load roster");
        const data = await fallback.json();
        setRoster({
          forwards: data.forwards || [],
          defensemen: data.defensemen || [],
          goalies: data.goalies || [],
        });
      }
    } catch (err: any) {
      setError(err.message || "Could not load roster for " + abbr);
    } finally {
      setLoading(false);
    }
  };

  // Auto-open a team's roster when navigated from Standings
  useEffect(() => {
    const incomingTeam = location.state?.selectedTeam;
    if (incomingTeam && typeof incomingTeam === "string") {
      setCameFromStandings(Boolean(location.state?.fromStandings));
      handleSelectTeam(incomingTeam);
      navigate(leaguePath("/teams"), { replace: true, state: {} });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state?.selectedTeam]);

  const handleCardClick = async (abbr: string) => {
    if (isSelectingForFollow) {
      if (!isFavorite(abbr, league)) {
        await toggleFavorite(abbr, league);
      }
      navigate(leaguePath(""));
      return;
    }
    handleSelectTeam(abbr);
  };

  const handleSelectPlayer = async (player: RosterPlayer) => {
    setSelectedPlayer(player);
    setPlayerDetails(null);
    setPlayerLoading(true);
    try {
      const res = await fetch(`${API_BASE}${config.apiPrefix}/player/${player.id}`);
      if (res.ok) {
        const data = await res.json();
        setPlayerDetails(data);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setPlayerLoading(false);
    }
  };

  const handleBack = () => {
    if (cameFromStandings) {
      setCameFromStandings(false);
      navigate(leaguePath("/standings"));
      return;
    }
    setRaisingTeam(selectedTeam);
    setSelectedTeam(null);
    setRoster(null);
    setError(null);
    setTimeout(() => setRaisingTeam(null), 600);
  };

  const closePlayerModal = () => {
    setSelectedPlayer(null);
  };

  const leagueTeams = isPwhl ? PWHL_TEAMS : NHL_TEAMS;
  const leagueConferences = isPwhl ? PWHL_TEAM_CONFERENCE : TEAM_CONFERENCE;
  const leagueCups = isPwhl ? WALTER_CUPS : STANLEY_CUPS;
  const leagueDescriptions = isPwhl ? PWHL_TEAM_DESCRIPTIONS : TEAM_DESCRIPTIONS;
  const getParts = (abbr: string, fallback?: string) =>
    isPwhl
      ? PWHL_TEAM_NAME_PARTS[abbr] || { city: "", mascot: fallback || abbr }
      : getTeamCityAndMascot(abbr, fallback);

  const activeTeamInfo = selectedTeam ? leagueTeams.find(t => t.teamAbbrev === selectedTeam) : null;
  const activeColor = selectedTeam ? getTeamColor(selectedTeam, league) : 'transparent';
  const activeSecondary = selectedTeam ? getTeamSecondaryColor(selectedTeam, league) : 'transparent';
  const activeTextColor = selectedTeam ? getReadableTeamColor(selectedTeam, league) : 'var(--text-primary)';

  const findPlayerInjury = (p: RosterPlayer): InjuryItem | null => {
    const full = `${p.firstName.default} ${p.lastName.default}`.toLowerCase().trim();
    return (
      teamInjuries.find((inj) => inj.playerName.toLowerCase().trim() === full) ?? null
    );
  };

  const filteredTeams = conferenceFilter === "All"
    ? leagueTeams
    : leagueTeams.filter(t => leagueConferences[t.teamAbbrev] === conferenceFilter);

  const CONF_FILTERS: Array<"All" | "Eastern" | "Western"> = ["All", "Eastern", "Western"];

  return (
    <div className="teams-page">
      {/* Grid view — fades out underneath the expanding card */}
      <AnimatePresence>
        {!selectedTeam && (
          <motion.div 
            key={`grid-view-${league}`}
            initial={hasAnimatedGrid.current ? false : "hidden"}
            animate="visible"
            exit="exit"
            variants={gridContainerVariants}
            onAnimationStart={() => { hasAnimatedGrid.current = true; }}
          >
            {isSelectingForFollow && (
              <div className="select-team-follow-banner">
                <div className="select-team-banner-content">
                  <Star size={18} className="fill-amber text-amber" />
                  <span className="font-semibold text-sm text-primary">
                    Click any team to add them to your Live Tracker followed list
                  </span>
                </div>
                <button className="btn-secondary text-xs" onClick={() => navigate(leaguePath(""))}>
                  Back to Tracker
                </button>
              </div>
            )}

            <div className="teams-page-header">
              <h1 className="page-title">Teams &amp; Rosters</h1>
              <div className="conference-filter">
                {CONF_FILTERS.map(f => (
                  <button
                    key={f}
                    className={`conf-filter-btn${conferenceFilter === f ? " active" : ""}`}
                    onClick={() => {
                      setConferenceFilter(f);
                      hasAnimatedGrid.current = false;
                    }}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>
            <div className="team-selector-grid">
              {filteredTeams.map(team => {
                const color = getTeamColor(team.teamAbbrev, league);
                const cups = leagueCups[team.teamAbbrev] || [];
                return (
                  <motion.div 
                    layoutId={`team-card-${league}-${team.teamAbbrev}`}
                    key={`${league}-${team.teamAbbrev}`}
                    variants={teamCardVariants}
                    className={`team-card-btn ${isSelectingForFollow ? 'selectable-follow-card' : ''}`}
                    onClick={() => handleCardClick(team.teamAbbrev)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleCardClick(team.teamAbbrev); }}
                    whileHover={{ 
                      scale: 1.03, 
                      y: -4, 
                      borderColor: color,
                      boxShadow: `0 12px 28px -6px ${color}55, 0 8px 14px -4px ${color}33`,
                      transition: { type: "spring", stiffness: 380, damping: 22 } 
                    }}
                    whileTap={{ scale: 0.97, transition: { type: "spring", stiffness: 500, damping: 28 } }}
                    style={{ 
                      backgroundColor: 'var(--bg-secondary)', 
                      borderColor: 'var(--border-primary)',
                      position: 'relative',
                      zIndex: raisingTeam === team.teamAbbrev ? 10 : 1,
                      cursor: 'pointer'
                    }}
                  >
                    {cups.length > 0 && (
                      <div className="team-card-cup-badge" title={`${cups.length} ${config.trophyName}${cups.length > 1 ? 's' : ''} (${cups.join(', ')})`}>
                        <Trophy size={13} className="cup-icon" />
                        <span>{cups.length}</span>
                      </div>
                    )}
                    <button
                      className={`team-card-fav-btn ${isFavorite(team.teamAbbrev, league) ? 'active' : ''}`}
                      onClick={async (e) => {
                        e.stopPropagation();
                        await toggleFavorite(team.teamAbbrev, league);
                        if (isSelectingForFollow) {
                          navigate(leaguePath(""));
                        }
                      }}
                      title={isFavorite(team.teamAbbrev, league) ? "Unfollow team" : "Follow team"}
                    >
                      <Star size={15} className={isFavorite(team.teamAbbrev, league) ? "fill-amber text-amber" : ""} />
                    </button>
                    <motion.div layoutId={`team-content-${league}-${team.teamAbbrev}`} className="team-card-content">
                      <motion.img layoutId={`team-logo-${league}-${team.teamAbbrev}`} src={team.teamLogo} alt={team.teamName} className="team-logo-img" />
                      <motion.div layoutId={`team-text-${league}-${team.teamAbbrev}`} className="team-card-text">
                        <span className="team-card-city">{getParts(team.teamAbbrev, team.teamName).city}</span>
                        <span className="team-card-mascot" style={{ color: color !== 'var(--border-primary)' ? color : 'var(--text-primary)' }}>
                          {getParts(team.teamAbbrev, team.teamName).mascot}
                        </span>
                      </motion.div>
                    </motion.div>
                  </motion.div>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Hero view — card expands via layoutId from the grid card's position */}
      <AnimatePresence>
        {selectedTeam && (
          <motion.div 
            key="hero-view"
            className="team-hero-view"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
          >
            <motion.button 
            className="back-btn" 
            onClick={handleBack}
            initial={{ opacity: 0, x: -16 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ type: "spring", stiffness: 320, damping: 26, delay: 0.15 }}
            >
              <ArrowLeft size={20} />
              <span>{cameFromStandings ? "Back to Standings" : "Back to Teams"}</span>
            </motion.button>
            
            <motion.div 
              className="team-hero-card themed-team-page"
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ type: "spring", stiffness: 220, damping: 30 }}
              style={
                {
                  "--team": activeColor,
                  "--team-sec": activeSecondary,
                  "--team-text": activeTextColor,
                } as React.CSSProperties
              }
            >
              {/* Branded Arena-Ice Top Banner */}
              <div className="team-branded-banner">
                {activeTeamInfo?.teamLogo && (
                  <img
                    src={activeTeamInfo.teamLogo}
                    alt=""
                    className="team-hero-watermark"
                    aria-hidden="true"
                  />
                )}
                <motion.div layoutId={`team-content-${league}-${selectedTeam}`} className="team-hero-header">
                  <motion.img layoutId={`team-logo-${league}-${selectedTeam}`} src={activeTeamInfo?.teamLogo} alt={activeTeamInfo?.teamName} className="team-hero-logo" />
                  <motion.div layoutId={`team-text-${league}-${selectedTeam}`} className="team-hero-title">
                    <h1 className="team-hero-city">{getParts(selectedTeam, activeTeamInfo?.teamName).city}</h1>
                    <h1 className="team-hero-mascot" style={{ color: activeTextColor }}>
                      {getParts(selectedTeam, activeTeamInfo?.teamName).mascot}
                    </h1>
                    <span className="team-hero-accent-bar" aria-hidden="true" />
                    {selectedTeam && (leagueCups[selectedTeam]?.length ?? 0) > 0 && (
                      <div className="cup-banners-section">
                        <div className="cup-banners-header">
                          <Trophy size={14} className="cup-icon" />
                          <span>
                            {leagueCups[selectedTeam].length} {config.trophyName}
                            {leagueCups[selectedTeam].length > 1 ? "s" : ""} · Select a year for the story
                          </span>
                        </div>
                        <div className="cup-banners-row">
                          {leagueCups[selectedTeam].map((yr) => {
                            const isActive = selectedCupYear === yr;
                            return (
                              <motion.button
                                key={yr}
                                type="button"
                                className={`cup-year-banner${isActive ? " active" : ""}`}
                                onClick={() => setSelectedCupYear((prev) => (prev === yr ? null : yr))}
                                whileHover={{ y: -2 }}
                                whileTap={{ scale: 0.95 }}
                              >
                                {yr}
                              </motion.button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </motion.div>
                  {selectedTeam && (
                    <button
                      className={`team-hero-star-btn ${isFavorite(selectedTeam, league) ? 'active' : ''}`}
                      onClick={() => toggleFavorite(selectedTeam, league)}
                      title={isFavorite(selectedTeam, league) ? "Unfollow team" : "Follow team"}
                    >
                      <Star size={18} className={isFavorite(selectedTeam, league) ? "fill-amber text-amber" : ""} />
                    </button>
                  )}
                </motion.div>

                {/* Animated Championship Story Drawer */}
                <AnimatePresence mode="wait">
                  {selectedTeam && selectedCupYear != null && (() => {
                    const story = isPwhl
                      ? getWalterCupStory(selectedTeam, selectedCupYear, activeTeamInfo?.teamName || selectedTeam)
                      : getCupStory(selectedTeam, selectedCupYear, activeTeamInfo?.teamName || selectedTeam);
                    return (
                      <motion.div
                        key={`${league}-${selectedTeam}-${selectedCupYear}`}
                        className="cup-story-card"
                        initial={{ opacity: 0, y: -8, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -6, scale: 0.98 }}
                        transition={{ type: "spring", stiffness: 320, damping: 26 }}
                      >
                        <div className="cup-story-top">
                          <div className="cup-story-title-group">
                            <span className="cup-story-year-pill">
                              <Sparkles size={12} /> {story.year} {config.trophyName.toUpperCase()}
                            </span>
                            <h3 className="cup-story-headline">{story.headline}</h3>
                          </div>
                          <div className="cup-story-chips">
                            <span className="cup-story-chip">
                              vs. {story.opponent} ({story.series})
                            </span>
                            {story.mvp && (
                              <span className="cup-story-chip mvp">
                                {isPwhl ? "Ilana Kloss MVP" : "Conn Smythe"}: {story.mvp}
                              </span>
                            )}
                          </div>
                        </div>
                        <p className="cup-story-body">{story.story}</p>
                      </motion.div>
                    );
                  })()}
                </AnimatePresence>
              </div>
              
              <motion.div 
                className="team-hero-content"
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ type: "spring", stiffness: 220, damping: 24, delay: 0.22 }}
              >
                {/* Head Coach & Special Teams Rankings Strip */}
                {selectedTeam && (coachInfo || teamRankings[selectedTeam]) && (() => {
                  const rk = teamRankings[selectedTeam];
                  const rec = coachInfo?.seasonRecord;
                  const rankBadge = (rank?: number) => {
                    if (!rank) return null;
                    const topCut = isPwhl ? 4 : 8;
                    const botCut = isPwhl ? 9 : 25;
                    const tier = rank <= topCut ? "top" : rank >= botCut ? "bot" : "mid";
                    return <span className={`team-rank-badge ${tier}`}>#{rank}</span>;
                  };
                  return (
                    <div className="team-overview-strip">
                      {coachInfo && (
                        <div className="team-coach-card">
                          <div className="team-coach-kicker">
                            <ClipboardList size={13} /> Behind the Bench
                          </div>
                          <div className="team-coach-name">
                            {coachInfo.headCoach || "Head Coach"}
                          </div>
                          {rec && rec.gamesPlayed > 0 && (
                            <div className="team-coach-splits">
                              <span>
                                <strong>{rec.wins}-{rec.losses}-{rec.otLosses}</strong> ({(rec.pointPctg || 0).toFixed(3).replace(/^0/, "")})
                              </span>
                              <span>Home {rec.homeRecord}</span>
                              <span>Road {rec.roadRecord}</span>
                              <span>L10 {rec.l10Record}</span>
                            </div>
                          )}
                        </div>
                      )}

                      {rk && (
                        <div className="team-ranks-grid">
                          <div className="team-rank-tile">
                            <span className="team-rank-label">PP%</span>
                            <span className="team-rank-val">{rk.ppPct.toFixed(1)}%</span>
                            {rankBadge(rk.ppRank)}
                          </div>
                          <div className="team-rank-tile">
                            <span className="team-rank-label">PK%</span>
                            <span className="team-rank-val">{rk.pkPct.toFixed(1)}%</span>
                            {rankBadge(rk.pkRank)}
                          </div>
                          <div className="team-rank-tile">
                            <span className="team-rank-label">GF / GP</span>
                            <span className="team-rank-val">{rk.gfPerGame.toFixed(2)}</span>
                            {rankBadge(rk.gfRank)}
                          </div>
                          <div className="team-rank-tile">
                            <span className="team-rank-label">GA / GP</span>
                            <span className="team-rank-val">{rk.gaPerGame.toFixed(2)}</span>
                            {rankBadge(rk.gaRank)}
                          </div>
                          <div className="team-rank-tile">
                            <span className="team-rank-label">FO%</span>
                            <span className="team-rank-val">{rk.foPct.toFixed(1)}%</span>
                            {rankBadge(rk.foRank)}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Injury Report & Latest Team News */}
                {selectedTeam && (
                  <div className="team-intel-grid" style={!config.hasInjuries ? { gridTemplateColumns: "1fr" } : undefined}>
                    {config.hasInjuries && (
                      <section className="team-injury-card">
                        <div className="team-injury-header">
                          <HeartPulse size={15} />
                          <span>Injury Report ({teamInjuries.length})</span>
                        </div>
                        {teamInjuries.length === 0 ? (
                          <div className="news-empty">No reported injuries for {selectedTeam}.</div>
                        ) : (
                          <div className="team-injury-list">
                            {teamInjuries.map((inj) => {
                              const stLow = (inj.status || "").toLowerCase();
                              const badgeCls = stLow.includes("day")
                                ? "dtd"
                                : stLow.includes("ir") || stLow.includes("reserve")
                                  ? "ir"
                                  : "out";
                              return (
                                <div key={inj.sourceKey} className="team-injury-row">
                                  <div className="team-injury-main">
                                    <span className="team-injury-name">
                                      {inj.playerName}
                                      {inj.position ? <small> · {inj.position}</small> : null}
                                    </span>
                                    {inj.shortComment && (
                                      <span className="team-injury-note">{inj.shortComment}</span>
                                    )}
                                  </div>
                                  <span className={`gi-inj-badge ${badgeCls}`}>{inj.status}</span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </section>
                    )}

                    <NewsFeedCard
                      articles={teamNews}
                      title={`Latest ${activeTeamInfo?.teamName || selectedTeam} News`}
                      emptyMessage={`No recent ${selectedTeam} headlines found.`}
                    />
                  </div>
                )}

                {/* Peek & Expand Team Description */}
                {selectedTeam && leagueDescriptions[selectedTeam] && (
                  <div className="team-description-peek-container" style={{ marginBottom: "2rem" }} tabIndex={0}>
                    <span className="font-semibold team-description-peek-title">About the {activeTeamInfo?.teamName}</span>
                    <div className="team-description-peek">
                      <p className="text-secondary leading-relaxed text-sm" style={{ maxWidth: "800px", margin: 0 }}>
                        {leagueDescriptions[selectedTeam]}
                      </p>
                    </div>
                    <span className="team-description-peek-label">Hover to read more</span>
                  </div>
                )}
                {loading && <div className="mt-8 text-secondary">Loading roster...</div>}
                {error && <div className="alert-error mt-8">{error}</div>}

                {roster && !loading && (
                  <div className="roster-container mt-8">
                    <div className="roster-tabs">
                      <button
                        className={`roster-tab-btn${rosterTab === 'forwards' ? ' active' : ''}`}
                        onClick={() => setRosterTab('forwards')}
                      >
                        Forwards <span className="roster-tab-count">{roster.forwards.length}</span>
                      </button>
                      <button
                        className={`roster-tab-btn${rosterTab === 'defensemen' ? ' active' : ''}`}
                        onClick={() => setRosterTab('defensemen')}
                      >
                        Defense <span className="roster-tab-count">{roster.defensemen.length}</span>
                      </button>
                      <button
                        className={`roster-tab-btn${rosterTab === 'goalies' ? ' active' : ''}`}
                        onClick={() => setRosterTab('goalies')}
                      >
                        Goalies <span className="roster-tab-count">{roster.goalies.length}</span>
                      </button>
                    </div>
                    <div className="roster-grid">
                      {(rosterTab === 'forwards' ? roster.forwards :
                        rosterTab === 'defensemen' ? roster.defensemen :
                        roster.goalies
                      ).map((p, i) => (
                        <RosterCard
                          key={p.id}
                          player={p}
                          onClick={handleSelectPlayer}
                          index={i}
                          injuryStatus={findPlayerInjury(p)?.status ?? null}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </motion.div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <PlayerProfileModal
        player={selectedPlayer}
        details={playerDetails}
        loading={playerLoading}
        teamAbbr={selectedTeam || ""}
        teamLogo={activeTeamInfo?.teamLogo}
        injury={selectedPlayer ? findPlayerInjury(selectedPlayer) : null}
        onClose={closePlayerModal}
      />
    </div>
  );
}
