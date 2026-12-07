import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { Award, Flame, HeartPulse, X } from "lucide-react";
import type { RosterPlayer } from "./RosterCard";
import type { InjuryItem } from "../types";
import { getTeamColor, getTeamSecondaryColor, getReadableTeamColor } from "../utils/helpers";
import { useLeague } from "../context/LeagueContext";

interface PlayerProfileModalProps {
  player: RosterPlayer | null;
  details: any;
  loading: boolean;
  teamAbbr: string;
  teamLogo?: string;
  injury?: InjuryItem | null;
  onClose: () => void;
}

function formatSeasonCode(season: number | string | undefined): string {
  if (!season) return "—";
  const s = String(season);
  if (s.length === 8) return `${s.slice(0, 4)}–${s.slice(6, 8)}`;
  return s;
}

function calcAge(birthDate?: string): number | null {
  if (!birthDate) return null;
  const dob = new Date(birthDate);
  if (isNaN(dob.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - dob.getFullYear();
  const m = now.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < dob.getDate())) age--;
  return age;
}

export function PlayerProfileModal({
  player,
  details,
  loading,
  teamAbbr,
  teamLogo,
  injury,
  onClose,
}: PlayerProfileModalProps) {
  const { league, config } = useLeague();
  const [careerTab, setCareerTab] = useState<"reg" | "po">("reg");

  // Lock background page scrolling & allow Escape key to close while modal is open
  useEffect(() => {
    if (!player) return;
    const prevOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [player, onClose]);

  const primaryColor = getTeamColor(teamAbbr, league);
  const secondaryColor = getTeamSecondaryColor(teamAbbr, league);
  const readableColor = getReadableTeamColor(teamAbbr, league);

  const isGoalie = player?.positionCode === "G";

  const currentSeason = useMemo(() => {
    const sub = details?.featuredStats?.regularSeason?.subSeason;
    if (sub) {
      return {
        season: details?.featuredStats?.season,
        ...sub,
      };
    }
    const nhlReg = (details?.seasonTotals || []).filter(
      (s: any) => s.leagueAbbrev === config.name && s.gameTypeId === 2
    );
    return nhlReg.length > 0 ? nhlReg[nhlReg.length - 1] : null;
  }, [details, config.name]);

  const nhlSeasons = useMemo(() => {
    const gameTypeId = careerTab === "reg" ? 2 : 3;
    return (details?.seasonTotals || [])
      .filter((s: any) => s.leagueAbbrev === config.name && s.gameTypeId === gameTypeId)
      .slice()
      .reverse()
      .slice(0, 8);
  }, [details, careerTab, config.name]);

  const careerTotals = useMemo(() => {
    return careerTab === "reg"
      ? details?.careerTotals?.regularSeason
      : details?.careerTotals?.playoffs;
  }, [details, careerTab]);

  const last5 = useMemo(() => {
    return Array.isArray(details?.last5Games) ? details.last5Games.slice(0, 5) : [];
  }, [details]);

  const awards = useMemo(() => {
    if (!Array.isArray(details?.awards)) return [];
    return details.awards.map((a: any) => ({
      name: a.trophy?.default || "Award",
      count: Array.isArray(a.seasons) ? a.seasons.length : 1,
    }));
  }, [details]);

  const age = calcAge(details?.birthDate);

  const modalTree = (
    <AnimatePresence>
      {player && (
        <motion.div
          className="pp-backdrop"
          onClick={onClose}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
        >
          <motion.div
            className="pp-modal"
            style={
              {
                "--team": primaryColor,
                "--team-sec": secondaryColor,
                "--team-text": readableColor,
              } as React.CSSProperties
            }
            onClick={(e) => e.stopPropagation()}
            initial={{ opacity: 0, y: 36, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.97 }}
            transition={{ type: "spring", stiffness: 360, damping: 30 }}
          >
            {/* Branded Action Hero Banner */}
            <div className="pp-hero">
              {details?.heroImage && (
                <img src={details.heroImage} alt="" className="pp-hero-bg" aria-hidden="true" />
              )}
              {teamLogo && (
                <img src={teamLogo} alt="" className="pp-hero-watermark" aria-hidden="true" />
              )}
              <div className="pp-hero-scrim" aria-hidden="true" />

              <button type="button" className="pp-close-btn" onClick={onClose} aria-label="Close player profile">
                <X size={20} />
              </button>

              <div className="pp-hero-inner">
                <div className="pp-avatar-ring">
                  <img
                    src={player.headshot}
                    alt={`${player.firstName.default} ${player.lastName.default}`}
                    className="pp-avatar"
                  />
                  <span className="pp-jersey-badge">#{player.sweaterNumber ?? "--"}</span>
                </div>

                <div className="pp-hero-identity">
                  <div className="pp-hero-kicker">
                    <span className="pp-pos-pill">{player.positionCode}</span>
                    <span className="pp-team-tag">{teamAbbr}</span>
                    {injury && (
                      <span className="pp-injury-pill">
                        <HeartPulse size={11} /> {injury.status}
                      </span>
                    )}
                  </div>
                  <h2 className="pp-name">
                    <span className="pp-first">{player.firstName.default}</span>{" "}
                    <span className="pp-last">{player.lastName.default}</span>
                  </h2>
                  {details && (
                    <div className="pp-bio-inline">
                      {details.heightInInches && (
                        <span>
                          {Math.floor(details.heightInInches / 12)}&apos;{details.heightInInches % 12}&quot;
                        </span>
                      )}
                      {details.weightInPounds && <span>{details.weightInPounds} lbs</span>}
                      {age != null && <span>Age {age}</span>}
                      {details.shootsCatches && (
                        <span>
                          {isGoalie ? "Catches" : "Shoots"} {details.shootsCatches === "L" ? "L" : "R"}
                        </span>
                      )}
                      {details.birthCity?.default && (
                        <span>
                          {details.birthCity.default}
                          {details.birthCountry ? `, ${details.birthCountry}` : ""}
                        </span>
                      )}
                    </div>
                  )}
                  {details?.draftDetails && (
                    <div className="pp-draft-line">
                      Drafted {details.draftDetails.year} · Round {details.draftDetails.round}, #
                      {details.draftDetails.overallPick} ({details.draftDetails.teamAbbrev})
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Scrollable Body */}
            <div className="pp-body">
              {loading ? (
                <div className="pp-loading">Loading player stats…</div>
              ) : !details ? (
                <div className="pp-loading">Could not load detailed stats for this player.</div>
              ) : (
                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.22 }}
                  className="pp-sections"
                >
                  {/* Injury Note Banner */}
                  {injury?.shortComment && (
                    <div className="pp-injury-note">
                      <HeartPulse size={14} />
                      <span>
                        <strong>{injury.status}:</strong> {injury.shortComment}
                      </span>
                    </div>
                  )}

                  {/* Current Season KPIs */}
                  {currentSeason && (
                    <section className="pp-section">
                      <div className="pp-section-head">
                        <span className="pp-section-title">
                          Current Season ({formatSeasonCode(currentSeason.season)})
                        </span>
                      </div>
                      <div className="pp-kpi-grid">
                        <div className="pp-kpi">
                          <span className="pp-kpi-label">GP</span>
                          <span className="pp-kpi-val">{currentSeason.gamesPlayed ?? 0}</span>
                        </div>
                        {!isGoalie ? (
                          <>
                            <div className="pp-kpi accent">
                              <span className="pp-kpi-label">PTS</span>
                              <span className="pp-kpi-val">{currentSeason.points ?? 0}</span>
                            </div>
                            <div className="pp-kpi">
                              <span className="pp-kpi-label">G</span>
                              <span className="pp-kpi-val">{currentSeason.goals ?? 0}</span>
                            </div>
                            <div className="pp-kpi">
                              <span className="pp-kpi-label">A</span>
                              <span className="pp-kpi-val">{currentSeason.assists ?? 0}</span>
                            </div>
                            <div className="pp-kpi">
                              <span className="pp-kpi-label">+/-</span>
                              <span
                                className={`pp-kpi-val${
                                  (currentSeason.plusMinus ?? 0) > 0
                                    ? " pos"
                                    : (currentSeason.plusMinus ?? 0) < 0
                                      ? " neg"
                                      : ""
                                }`}
                              >
                                {(currentSeason.plusMinus ?? 0) > 0
                                  ? `+${currentSeason.plusMinus}`
                                  : currentSeason.plusMinus ?? 0}
                              </span>
                            </div>
                            <div className="pp-kpi">
                              <span className="pp-kpi-label">PPG</span>
                              <span className="pp-kpi-val">{currentSeason.powerPlayGoals ?? 0}</span>
                            </div>
                            <div className="pp-kpi">
                              <span className="pp-kpi-label">GWG</span>
                              <span className="pp-kpi-val">{currentSeason.gameWinningGoals ?? 0}</span>
                            </div>
                            <div className="pp-kpi">
                              <span className="pp-kpi-label">S%</span>
                              <span className="pp-kpi-val">
                                {currentSeason.shootingPctg != null
                                  ? `${(currentSeason.shootingPctg * 100).toFixed(1)}%`
                                  : "—"}
                              </span>
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="pp-kpi accent">
                              <span className="pp-kpi-label">SV%</span>
                              <span className="pp-kpi-val">
                                {currentSeason.savePctg != null
                                  ? currentSeason.savePctg.toFixed(3).replace(/^0/, "")
                                  : "—"}
                              </span>
                            </div>
                            <div className="pp-kpi">
                              <span className="pp-kpi-label">GAA</span>
                              <span className="pp-kpi-val">
                                {currentSeason.goalsAgainstAvg != null
                                  ? currentSeason.goalsAgainstAvg.toFixed(2)
                                  : "—"}
                              </span>
                            </div>
                            <div className="pp-kpi">
                              <span className="pp-kpi-label">W-L-OT</span>
                              <span className="pp-kpi-val">
                                {currentSeason.wins ?? 0}-{currentSeason.losses ?? 0}-
                                {currentSeason.otLosses ?? 0}
                              </span>
                            </div>
                            <div className="pp-kpi">
                              <span className="pp-kpi-label">SO</span>
                              <span className="pp-kpi-val">{currentSeason.shutouts ?? 0}</span>
                            </div>
                          </>
                        )}
                      </div>
                    </section>
                  )}

                  {/* Last 5 Games Form */}
                  {last5.length > 0 && (
                    <section className="pp-section">
                      <div className="pp-section-head">
                        <span className="pp-section-title">
                          <Flame size={13} /> Last {last5.length} Games
                        </span>
                      </div>
                      <div className="pp-table-wrap">
                        <table className="pp-table">
                          <thead>
                            <tr>
                              <th className="left">Date</th>
                              <th className="left">Opp</th>
                              {!isGoalie ? (
                                <>
                                  <th>G</th>
                                  <th>A</th>
                                  <th>PTS</th>
                                  <th>SOG</th>
                                  <th>TOI</th>
                                </>
                              ) : (
                                <>
                                  <th>DEC</th>
                                  <th>GA</th>
                                  <th>SV%</th>
                                  <th>TOI</th>
                                </>
                              )}
                            </tr>
                          </thead>
                          <tbody>
                            {last5.map((g: any, idx: number) => (
                              <tr key={g.gameId ?? idx}>
                                <td className="left muted">{g.gameDate?.slice(5) || "—"}</td>
                                <td className="left bold">
                                  {g.homeRoadFlag === "R" ? "@" : "vs"} {g.opponentAbbrev}
                                </td>
                                {!isGoalie ? (
                                  <>
                                    <td>{g.goals ?? 0}</td>
                                    <td>{g.assists ?? 0}</td>
                                    <td className="bold accent-text">{g.points ?? 0}</td>
                                    <td>{g.shots ?? 0}</td>
                                    <td className="muted">{g.toi || "—"}</td>
                                  </>
                                ) : (
                                  <>
                                    <td className="bold">{g.decision || "—"}</td>
                                    <td>{g.goalsAgainst ?? 0}</td>
                                    <td className="bold accent-text">
                                      {g.savePctg != null ? g.savePctg.toFixed(3).replace(/^0/, "") : "—"}
                                    </td>
                                    <td className="muted">{g.toi || "—"}</td>
                                  </>
                                )}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  )}

                  {/* Career & Season-by-Season Table */}
                  {(careerTotals || nhlSeasons.length > 0) && (
                    <section className="pp-section">
                      <div className="pp-section-head">
                        <span className="pp-section-title">NHL Career &amp; Seasons</span>
                        <div className="gi-mini-seg">
                          <button
                            type="button"
                            className={careerTab === "reg" ? "active" : ""}
                            onClick={() => setCareerTab("reg")}
                          >
                            Regular
                          </button>
                          <button
                            type="button"
                            className={careerTab === "po" ? "active" : ""}
                            onClick={() => setCareerTab("po")}
                          >
                            Playoffs
                          </button>
                        </div>
                      </div>

                      {careerTotals && (
                        <div className="pp-career-ribbon">
                          <span>
                            <strong>{careerTotals.gamesPlayed ?? 0}</strong> GP
                          </span>
                          {!isGoalie ? (
                            <>
                              <span>
                                <strong>{careerTotals.goals ?? 0}</strong> G
                              </span>
                              <span>
                                <strong>{careerTotals.assists ?? 0}</strong> A
                              </span>
                              <span className="accent-text">
                                <strong>{careerTotals.points ?? 0}</strong> PTS
                              </span>
                            </>
                          ) : (
                            <>
                              <span>
                                <strong>{careerTotals.wins ?? 0}</strong> W
                              </span>
                              <span className="accent-text">
                                <strong>
                                  {careerTotals.savePctg != null
                                    ? careerTotals.savePctg.toFixed(3).replace(/^0/, "")
                                    : "—"}
                                </strong>{" "}
                                SV%
                              </span>
                              <span>
                                <strong>
                                  {careerTotals.goalsAgainstAvg != null
                                    ? careerTotals.goalsAgainstAvg.toFixed(2)
                                    : "—"}
                                </strong>{" "}
                                GAA
                              </span>
                              <span>
                                <strong>{careerTotals.shutouts ?? 0}</strong> SO
                              </span>
                            </>
                          )}
                        </div>
                      )}

                      {nhlSeasons.length > 0 && (
                        <div className="pp-table-wrap">
                          <table className="pp-table">
                            <thead>
                              <tr>
                                <th className="left">Season</th>
                                <th className="left">Team</th>
                                <th>GP</th>
                                {!isGoalie ? (
                                  <>
                                    <th>G</th>
                                    <th>A</th>
                                    <th>PTS</th>
                                    <th>+/-</th>
                                  </>
                                ) : (
                                  <>
                                    <th>W</th>
                                    <th>SV%</th>
                                    <th>GAA</th>
                                    <th>SO</th>
                                  </>
                                )}
                              </tr>
                            </thead>
                            <tbody>
                              {nhlSeasons.map((s: any, idx: number) => (
                                <tr key={`${s.season}-${idx}`}>
                                  <td className="left muted">{formatSeasonCode(s.season)}</td>
                                  <td className="left bold">
                                    {s.teamCommonName?.default || s.teamName?.default || "NHL"}
                                  </td>
                                  <td>{s.gamesPlayed ?? 0}</td>
                                  {!isGoalie ? (
                                    <>
                                      <td>{s.goals ?? 0}</td>
                                      <td>{s.assists ?? 0}</td>
                                      <td className="bold accent-text">{s.points ?? 0}</td>
                                      <td>
                                        {(s.plusMinus ?? 0) > 0 ? `+${s.plusMinus}` : s.plusMinus ?? 0}
                                      </td>
                                    </>
                                  ) : (
                                    <>
                                      <td>{s.wins ?? 0}</td>
                                      <td className="bold accent-text">
                                        {s.savePctg != null ? s.savePctg.toFixed(3).replace(/^0/, "") : "—"}
                                      </td>
                                      <td>
                                        {s.goalsAgainstAvg != null ? s.goalsAgainstAvg.toFixed(2) : "—"}
                                      </td>
                                      <td>{s.shutouts ?? 0}</td>
                                    </>
                                  )}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </section>
                  )}

                  {/* Awards */}
                  {awards.length > 0 && (
                    <section className="pp-section">
                      <div className="pp-section-head">
                        <span className="pp-section-title">
                          <Award size={13} /> NHL Hardware
                        </span>
                      </div>
                      <div className="pp-awards-list">
                        {awards.map((aw: { name: string; count: number }) => (
                          <span key={aw.name} className="pp-award-chip">
                            🏆 {aw.name}
                            {aw.count > 1 ? ` ×${aw.count}` : ""}
                          </span>
                        ))}
                      </div>
                    </section>
                  )}
                </motion.div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  if (typeof document === "undefined") return null;
  return createPortal(modalTree, document.body);
}
