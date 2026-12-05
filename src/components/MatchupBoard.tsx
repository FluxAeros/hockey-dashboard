import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, Swords } from "lucide-react";
import type { MatchupsResponse, PlayerCardData } from "../types";
import { TEAM_COLORS, getReadableTeamColor, formatTOI } from "../utils/helpers";

interface MatchupBoardProps {
  matchups: MatchupsResponse;
  homeTeamId: number | null;
  homeAbbr: string;
  awayAbbr: string;
}

const HEADSHOT_BASE = "https://assets.nhle.com/mugs/nhl/latest";

export function MatchupBoard({ matchups, homeTeamId, homeAbbr, awayAbbr }: MatchupBoardProps) {
  const [selectedSide, setSelectedSide] = useState<"away" | "home">("away");
  const [posFilter, setPosFilter] = useState<"ALL" | "F" | "D">("ALL");
  const [expandedId, setExpandedId] = useState<number | null>(null);

  if (!matchups || !matchups.team1 || !matchups.team2) return null;

  const isTeam1Home = matchups.team1.id === homeTeamId;
  const homeData = isTeam1Home ? matchups.team1 : matchups.team2;
  const awayData = isTeam1Home ? matchups.team2 : matchups.team1;

  const awayColor = TEAM_COLORS[awayAbbr] || "#0284c7";
  const homeColor = TEAM_COLORS[homeAbbr] || "#0284c7";
  const awayText = getReadableTeamColor(awayAbbr);
  const homeText = getReadableTeamColor(homeAbbr);

  // Deduplicated Top 5 highest-overlap head-to-head skater battles across the game
  const topBattles = useMemo(() => {
    const seen = new Set<string>();
    const pairs: Array<{
      key: string;
      awayPlayer: { id: number; name: string; pos: string };
      homePlayer: { id: number; name: string; pos: string };
      overlap: number;
    }> = [];

    const homePosMap = new Map<number, string>();
    for (const hp of homeData.players || []) {
      homePosMap.set(hp.id, hp.position);
    }

    for (const ap of awayData.players || []) {
      for (const opp of ap.opponents || []) {
        const pairKey = `${Math.min(ap.id, opp.id)}-${Math.max(ap.id, opp.id)}`;
        if (seen.has(pairKey)) continue;
        seen.add(pairKey);
        pairs.push({
          key: pairKey,
          awayPlayer: { id: ap.id, name: ap.name, pos: ap.position },
          homePlayer: { id: opp.id, name: opp.name, pos: homePosMap.get(opp.id) || "" },
          overlap: opp.overlap_seconds,
        });
      }
    }

    return pairs.sort((a, b) => b.overlap - a.overlap).slice(0, 5);
  }, [awayData.players, homeData.players]);

  const maxBattleSec = topBattles[0]?.overlap || 1;

  const activePlayers: PlayerCardData[] = useMemo(() => {
    const list = selectedSide === "away" ? awayData.players || [] : homeData.players || [];
    if (posFilter === "ALL") return list;
    return list.filter((p) => {
      const pos = (p.position || "").toUpperCase();
      if (posFilter === "D") return pos === "D";
      return pos !== "D" && pos !== "G";
    });
  }, [selectedSide, posFilter, awayData.players, homeData.players]);

  const activeTeamColor = selectedSide === "away" ? awayColor : homeColor;
  const oppTeamText = selectedSide === "away" ? homeText : awayText;

  return (
    <div className="mb-wrap">
      {/* Top 5 Head-to-Head Battles */}
      {topBattles.length > 0 && (
        <div className="mb-top-section">
          <div className="gi-section-kicker">
            <Swords size={13} /> Top 5 On-Ice Matchups
          </div>
          <div className="mb-battles-list">
            {topBattles.map((b) => {
              const pct = Math.max(12, Math.round((b.overlap / maxBattleSec) * 100));
              return (
                <div key={b.key} className="mb-battle-row">
                  <div className="mb-battle-players">
                    <span className="mb-bp away">
                      <img
                        src={`${HEADSHOT_BASE}/${b.awayPlayer.id}.png`}
                        alt=""
                        className="mb-mini-avatar"
                        onError={(e) => {
                          e.currentTarget.style.display = "none";
                        }}
                      />
                      <span className="mb-bp-name">{b.awayPlayer.name}</span>
                      <span className="mb-bp-team" style={{ color: awayText }}>{awayAbbr}</span>
                    </span>
                    <span className="mb-vs">vs</span>
                    <span className="mb-bp home">
                      <span className="mb-bp-team" style={{ color: homeText }}>{homeAbbr}</span>
                      <span className="mb-bp-name">{b.homePlayer.name}</span>
                      <img
                        src={`${HEADSHOT_BASE}/${b.homePlayer.id}.png`}
                        alt=""
                        className="mb-mini-avatar"
                        onError={(e) => {
                          e.currentTarget.style.display = "none";
                        }}
                      />
                    </span>
                  </div>
                  <div className="mb-battle-bar-row">
                    <div className="mb-bar-track">
                      <div
                        className="mb-bar-fill"
                        style={{
                          width: `${pct}%`,
                          background: `linear-gradient(90deg, ${awayColor}, ${homeColor})`,
                        }}
                      />
                    </div>
                    <span className="mb-toi-pill">{formatTOI(b.overlap)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Compact Roster Matchup Explorer */}
      <div className="mb-explorer">
        <div className="mb-controls">
          <div className="gi-mini-seg" role="tablist" aria-label="Select team">
            <button
              type="button"
              role="tab"
              aria-selected={selectedSide === "away"}
              className={selectedSide === "away" ? "active" : ""}
              onClick={() => {
                setSelectedSide("away");
                setExpandedId(null);
              }}
            >
              {awayAbbr} Skaters
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={selectedSide === "home"}
              className={selectedSide === "home" ? "active" : ""}
              onClick={() => {
                setSelectedSide("home");
                setExpandedId(null);
              }}
            >
              {homeAbbr} Skaters
            </button>
          </div>

          <div className="gi-mini-seg" role="tablist" aria-label="Filter position">
            {(["ALL", "F", "D"] as const).map((pf) => (
              <button
                key={pf}
                type="button"
                role="tab"
                aria-selected={posFilter === pf}
                className={posFilter === pf ? "active" : ""}
                onClick={() => setPosFilter(pf)}
              >
                {pf === "ALL" ? "All" : pf === "F" ? "Forwards" : "Defense"}
              </button>
            ))}
          </div>
        </div>

        <div className="mb-player-list">
          {activePlayers.map((player) => {
            const topOpp = player.opponents?.[0];
            const isOpen = expandedId === player.id;
            const maxOppSec = topOpp?.overlap_seconds || 1;
            return (
              <div key={player.id} className={`mb-prow${isOpen ? " is-open" : ""}`}>
                <button
                  type="button"
                  className="mb-prow-btn"
                  onClick={() => setExpandedId((prev) => (prev === player.id ? null : player.id))}
                  aria-expanded={isOpen}
                >
                  <div className="mb-prow-left">
                    <img
                      src={`${HEADSHOT_BASE}/${player.id}.png`}
                      alt=""
                      className="mb-row-avatar"
                      onError={(e) => {
                        e.currentTarget.style.display = "none";
                      }}
                    />
                    <span className="mb-row-name">{player.name}</span>
                    <span className="mb-row-pos">{player.position}</span>
                  </div>

                  <div className="mb-prow-right">
                    {topOpp && (
                      <span className="mb-top-opp">
                        <span className="mb-top-opp-label">vs</span>
                        <span className="mb-top-opp-name" style={{ color: oppTeamText }}>
                          {topOpp.name}
                        </span>
                        <span className="mb-toi-pill">{formatTOI(topOpp.overlap_seconds)}</span>
                      </span>
                    )}
                    <ChevronDown size={15} className={`mb-chev${isOpen ? " open" : ""}`} />
                  </div>
                </button>

                <AnimatePresence initial={false}>
                  {isOpen && player.opponents?.length > 0 && (
                    <motion.div
                      key="opps"
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.18 }}
                      style={{ overflow: "hidden" }}
                    >
                      <div className="mb-opp-breakdown">
                        {player.opponents.map((opp, idx) => {
                          const pct = Math.max(10, Math.round((opp.overlap_seconds / maxOppSec) * 100));
                          return (
                            <div key={opp.id ?? idx} className="mb-opp-item">
                              <div className="mb-opp-identity">
                                <span className="mb-opp-rank">{idx + 1}.</span>
                                <img
                                  src={`${HEADSHOT_BASE}/${opp.id}.png`}
                                  alt=""
                                  className="mb-mini-avatar"
                                  onError={(e) => {
                                    e.currentTarget.style.display = "none";
                                  }}
                                />
                                <span className="mb-opp-name">{opp.name}</span>
                              </div>
                              <div className="mb-opp-bar-wrap">
                                <div className="mb-bar-track small">
                                  <div
                                    className="mb-bar-fill"
                                    style={{ width: `${pct}%`, backgroundColor: activeTeamColor }}
                                  />
                                </div>
                                <span className="mb-opp-toi">{formatTOI(opp.overlap_seconds)}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
