import type { TeamInfo, TeamNameParts } from "./teamsData";

export const PWHL_TEAMS: TeamInfo[] = [
  { teamAbbrev: "BOS", teamName: "Boston Fleet", teamLogo: "https://assets.leaguestat.com/pwhl/logos/1.png" },
  { teamAbbrev: "DET", teamName: "Detroit Clutch", teamLogo: "https://assets.leaguestat.com/pwhl/logos/10.png" },
  { teamAbbrev: "HAM", teamName: "Hamilton Havoc", teamLogo: "https://assets.leaguestat.com/pwhl/logos/11.png" },
  { teamAbbrev: "MIN", teamName: "Minnesota Frost", teamLogo: "https://assets.leaguestat.com/pwhl/logos/2.jpg" },
  { teamAbbrev: "MTL", teamName: "Montréal Victoire", teamLogo: "https://assets.leaguestat.com/pwhl/logos/3.png" },
  { teamAbbrev: "NY", teamName: "New York Sirens", teamLogo: "https://assets.leaguestat.com/pwhl/logos/4.png" },
  { teamAbbrev: "OTT", teamName: "Ottawa Charge", teamLogo: "https://assets.leaguestat.com/pwhl/logos/5.png" },
  { teamAbbrev: "SJ", teamName: "San Jose Sea Lions", teamLogo: "https://assets.leaguestat.com/pwhl/logos/13.png" },
  { teamAbbrev: "SEA", teamName: "Seattle Torrent", teamLogo: "https://assets.leaguestat.com/pwhl/logos/8.png" },
  { teamAbbrev: "TOR", teamName: "Toronto Sceptres", teamLogo: "https://assets.leaguestat.com/pwhl/logos/6.png" },
  { teamAbbrev: "VAN", teamName: "Vancouver Goldeneyes", teamLogo: "https://assets.leaguestat.com/pwhl/logos/9.png" },
  { teamAbbrev: "VGS", teamName: "Vegas Vanguards", teamLogo: "https://assets.leaguestat.com/pwhl/logos/12.png" },
];

export const PWHL_TEAM_BY_ABBREV: Record<string, TeamInfo> = Object.fromEntries(
  PWHL_TEAMS.map((t) => [t.teamAbbrev, t])
);

export const PWHL_TEAM_CONFERENCE: Record<string, "Eastern" | "Western"> = {
  BOS: "Eastern",
  HAM: "Eastern",
  MTL: "Eastern",
  NY: "Eastern",
  OTT: "Eastern",
  TOR: "Eastern",
  DET: "Western",
  MIN: "Western",
  SJ: "Western",
  SEA: "Western",
  VAN: "Western",
  VGS: "Western",
};

export const PWHL_TEAM_NAME_PARTS: Record<string, TeamNameParts> = {
  BOS: { city: "Boston", mascot: "Fleet" },
  DET: { city: "Detroit", mascot: "Clutch" },
  HAM: { city: "Hamilton", mascot: "Havoc" },
  MIN: { city: "Minnesota", mascot: "Frost" },
  MTL: { city: "Montréal", mascot: "Victoire" },
  NY: { city: "New York", mascot: "Sirens" },
  OTT: { city: "Ottawa", mascot: "Charge" },
  SJ: { city: "San Jose", mascot: "Sea Lions" },
  SEA: { city: "Seattle", mascot: "Torrent" },
  TOR: { city: "Toronto", mascot: "Sceptres" },
  VAN: { city: "Vancouver", mascot: "Goldeneyes" },
  VGS: { city: "Vegas", mascot: "Vanguards" },
};

export const PWHL_TEAM_COLORS: Record<string, string> = {
  BOS: "#1B6B5A",
  DET: "#C8102E",
  HAM: "#FFB81C",
  MIN: "#6E2B8B",
  MTL: "#8B1E3F",
  NY: "#00B2A9",
  OTT: "#C8102E",
  SJ: "#006D75",
  SEA: "#008080",
  TOR: "#0055B8",
  VAN: "#0F4C81",
  VGS: "#B4975A",
};

export const PWHL_TEAM_SECONDARY_COLORS: Record<string, string> = {
  BOS: "#7BC8A4",
  DET: "#FFFFFF",
  HAM: "#111827",
  MIN: "#C4A8E0",
  MTL: "#D4AF7A",
  NY: "#FF5E5B",
  OTT: "#FDB927",
  SJ: "#F97316",
  SEA: "#99D9D9",
  TOR: "#F5C400",
  VAN: "#F59E0B",
  VGS: "#333F42",
};

export const WALTER_CUPS: Record<string, number[]> = {
  MIN: [2024, 2025],
  MTL: [2026],
};

export interface WalterCupStory {
  year: number;
  headline: string;
  opponent: string;
  series: string;
  mvp?: string;
  story: string;
}

export const WALTER_CUP_STORIES: Record<string, WalterCupStory> = {
  "MIN-2024": {
    year: 2024,
    headline: "Inaugural Walter Cup Champions",
    opponent: "Boston Fleet",
    series: "3–2",
    mvp: "Taylor Heise",
    story:
      "After rallying from an 0–2 semifinal deficit against Toronto, Minnesota shut out Boston 3–0 on the road in Game 5 to hoist the first-ever Walter Cup in PWHL history.",
  },
  "MIN-2025": {
    year: 2025,
    headline: "Back-to-Back in Overtime Drama",
    opponent: "Ottawa Charge",
    series: "3–1",
    mvp: "Gwyneth Philips",
    story:
      "Every single game of the 2025 Walter Cup Final was decided by a 2–1 score, with three straight overtime winners propelling the Minnesota Frost to repeat as champions on home ice.",
  },
  "MTL-2026": {
    year: 2026,
    headline: "Victoire Bring the Walter Cup to Montréal",
    opponent: "Western Conference Champion",
    series: "Walter Cup Final",
    story:
      "Backed by electric crowds at Place Bell, Montréal captured its first Walter Cup championship in franchise history, snapping Minnesota's two-year reign.",
  },
};

export function getWalterCupStory(teamAbbr: string, year: number, teamName: string): WalterCupStory {
  return (
    WALTER_CUP_STORIES[`${teamAbbr.toUpperCase()}-${year}`] || {
      year,
      headline: `${year} Walter Cup Champions`,
      opponent: "PWHL Finalist",
      series: "Walter Cup Final",
      story: `${teamName} captured the ${year} Walter Cup championship.`,
    }
  );
}

export const PWHL_TEAM_DESCRIPTIONS: Record<string, string> = {
  BOS: "Founding PWHL franchise representing New England hockey tradition from Tsongas Center.",
  DET: "Western Conference expansion franchise bringing high-tempo hockey to Hockeytown.",
  HAM: "Eastern Conference expansion franchise rooted in Southern Ontario's passionate hockey heartland.",
  MIN: "Perennial Walter Cup powerhouse from the State of Hockey.",
  MTL: "Founding franchise playing in front of electric crowds at Place Bell in Laval.",
  NY: "Founding franchise representing the New York metro area with fast, physical play.",
  OTT: "Founding franchise backed by one of the loudest home crowds in women's hockey at TD Place.",
  SJ: "Western Conference expansion franchise bringing PWHL hockey to Northern California.",
  SEA: "Pacific Northwest franchise playing at Climate Pledge Arena.",
  TOR: "Founding franchise showcasing elite talent in the heart of Toronto.",
  VAN: "Pacific Coast franchise competing out of historic Pacific Coliseum.",
  VGS: "Western Conference expansion franchise bringing PWHL action to the Las Vegas valley.",
};

export function getPwhlTeamLogo(abbrev?: string): string {
  const key = (abbrev || "").toUpperCase();
  return PWHL_TEAM_BY_ABBREV[key]?.teamLogo || "";
}
