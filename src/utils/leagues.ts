export type LeagueId = "nhl" | "pwhl";

export interface LeagueConfig {
  id: LeagueId;
  name: string;
  fullName: string;
  /** Prefix prepended to backend API routes ("" for NHL, "/pwhl" for PWHL) */
  apiPrefix: string;
  /** Prefix prepended to SPA routes ("/nhl" or "/pwhl") */
  routePrefix: string;
  hasDivisions: boolean;
  hasWildCard: boolean;
  hasStandingsHistory: boolean;
  hasTeamRankings: boolean;
  hasInjuries: boolean;
  hasNews: boolean;
  hasMatchups: boolean;
  hasGameInsights: boolean;
  hasLifetimeMatchup: boolean;
  hasWebSocketSync: boolean;
  pointsSystem: "2-1-0" | "3-2-1-0";
  trophyName: string;
  playoffCutoffPerConference: number;
  playoffCutoffLeague: number;
}

export const LEAGUE_CONFIGS: Record<LeagueId, LeagueConfig> = {
  nhl: {
    id: "nhl",
    name: "NHL",
    fullName: "National Hockey League",
    apiPrefix: "",
    routePrefix: "/nhl",
    hasDivisions: true,
    hasWildCard: true,
    hasStandingsHistory: true,
    hasTeamRankings: true,
    hasInjuries: true,
    hasNews: true,
    hasMatchups: true,
    hasGameInsights: true,
    hasLifetimeMatchup: true,
    hasWebSocketSync: true,
    pointsSystem: "2-1-0",
    trophyName: "Stanley Cup",
    playoffCutoffPerConference: 8,
    playoffCutoffLeague: 16,
  },
  pwhl: {
    id: "pwhl",
    name: "PWHL",
    fullName: "Professional Women's Hockey League",
    apiPrefix: "/pwhl",
    routePrefix: "/pwhl",
    hasDivisions: false,
    hasWildCard: false,
    hasStandingsHistory: true,
    hasTeamRankings: true,
    hasInjuries: false,
    hasNews: true,
    hasMatchups: false,
    hasGameInsights: true,
    hasLifetimeMatchup: true,
    hasWebSocketSync: true,
    pointsSystem: "3-2-1-0",
    trophyName: "Walter Cup",
    playoffCutoffPerConference: 4,
    playoffCutoffLeague: 8,
  },
};

/**
 * Namespace favorite team keys so colliding abbreviations (BOS, MIN, MTL, OTT, TOR, SEA, VAN, DET)
 * never conflict between NHL and PWHL.
 * NHL keys stay bare ("BOS") for 100% backwards compatibility with existing user accounts;
 * PWHL keys are prefixed ("PWHL:BOS").
 */
export function toFavoriteKey(league: LeagueId, teamAbbrev: string): string {
  const clean = (teamAbbrev || "").toUpperCase().trim();
  if (!clean) return "";
  if (clean.startsWith("PWHL:")) return clean;
  return league === "pwhl" ? `PWHL:${clean}` : clean;
}

export function parseFavoriteKey(favKey: string): { league: LeagueId; abbrev: string } {
  const clean = (favKey || "").toUpperCase().trim();
  if (clean.startsWith("PWHL:")) {
    return { league: "pwhl", abbrev: clean.slice(5) };
  }
  return { league: "nhl", abbrev: clean };
}
