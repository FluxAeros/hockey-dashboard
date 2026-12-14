export interface RivalryInfo {
  name: string;
  shortLabel: string;
  blurb: string;
}

const RIVALRY_MAP: Record<string, RivalryInfo> = {
  "BOS-MTL": {
    name: "Bruins vs. Canadiens",
    shortLabel: "Historic Rivalry",
    blurb: "The NHL's oldest and most-played playoff rivalry, dating back to 1924.",
  },
  "MTL-TOR": {
    name: "Canadiens vs. Maple Leafs",
    shortLabel: "Original Six",
    blurb: "Canada's iconic Original Six clash with over a century of history.",
  },
  "BOS-TOR": {
    name: "Bruins vs. Maple Leafs",
    shortLabel: "Original Six",
    blurb: "Fierce Atlantic Division & Original Six postseason rivals.",
  },
  "CGY-EDM": {
    name: "Battle of Alberta",
    shortLabel: "Battle of Alberta",
    blurb: "High-intensity provincial clash between Calgary and Edmonton.",
  },
  "PHI-PIT": {
    name: "Battle of Pennsylvania",
    shortLabel: "Battle of PA",
    blurb: "Cross-state Metropolitan Division grudge match.",
  },
  "NJD-NYR": {
    name: "Hudson River Rivalry",
    shortLabel: "Hudson Rivalry",
    blurb: "Cross-river rivals separated by just a few miles and decades of playoff battles.",
  },
  "NYI-NYR": {
    name: "Battle of New York",
    shortLabel: "Battle of NY",
    blurb: "Long Island vs. Manhattan in one of hockey's loudest arena rivalries.",
  },
  "FLA-TBL": {
    name: "Battle of Florida",
    shortLabel: "Battle of Florida",
    blurb: "Sunshine State showdown between recent Stanley Cup contenders.",
  },
  "OTT-TOR": {
    name: "Battle of Ontario",
    shortLabel: "Battle of Ontario",
    blurb: "Provincial rivals with heated Atlantic Division meetings.",
  },
  "CHI-DET": {
    name: "Blackhawks vs. Red Wings",
    shortLabel: "Original Six",
    blurb: "Classic Original Six matchup with over 700 all-time meetings.",
  },
  "CHI-STL": {
    name: "Blackhawks vs. Blues",
    shortLabel: "I-55 Rivalry",
    blurb: "Hard-hitting Central Division rivals along Interstate 55.",
  },
  "PIT-WSH": {
    name: "Penguins vs. Capitals",
    shortLabel: "Metro Rivalry",
    blurb: "Modern era classic defined by decades of playoff showdowns.",
  },
  "ANA-LAK": {
    name: "Freeway Faceoff",
    shortLabel: "Freeway Faceoff",
    blurb: "Southern California showdown along Interstate 5.",
  },
  "LAK-SJS": {
    name: "Kings vs. Sharks",
    shortLabel: "NorCal vs. SoCal",
    blurb: "Physical Pacific Division rivalry fueled by memorable playoff series.",
  },
  "COL-DET": {
    name: "Avalanche vs. Red Wings",
    shortLabel: "Historic Rivalry",
    blurb: "Born from one of the fiercest championship eras in NHL history.",
  },
  "EDM-VGK": {
    name: "Oilers vs. Golden Knights",
    shortLabel: "Pacific Rivalry",
    blurb: "Modern Pacific Division heavyweights with recent playoff bad blood.",
  },
  "SEA-VAN": {
    name: "Cascadia Rivalry",
    shortLabel: "Cascadia Clash",
    blurb: "Pacific Northwest border clash between Vancouver and Seattle.",
  },
  "DAL-MIN": {
    name: "Stars vs. Wild",
    shortLabel: "Central Rivalry",
    blurb: "Minnesota's current club vs. the franchise that relocated to Dallas.",
  },
  "BOS-NYR": {
    name: "Bruins vs. Rangers",
    shortLabel: "Original Six",
    blurb: "Boston vs. New York in a timeless Original Six matchup.",
  },
  "CAR-WSH": {
    name: "Hurricanes vs. Capitals",
    shortLabel: "Metro Rivalry",
    blurb: "Tightly contested Metropolitan Division playoff rivals.",
  },
  "COL-DAL": {
    name: "Avalanche vs. Stars",
    shortLabel: "Central Rivalry",
    blurb: "Recurring Western Conference playoff foes.",
  },
  "CGY-VAN": {
    name: "Flames vs. Canucks",
    shortLabel: "Western Canada",
    blurb: "Long-standing Western Canadian Pacific Division rivalry.",
  },
  "EDM-VAN": {
    name: "Oilers vs. Canucks",
    shortLabel: "Western Canada",
    blurb: "High-octane Western Canadian rivalry.",
  },
  "NJD-PHI": {
    name: "Devils vs. Flyers",
    shortLabel: "Turnpike Rivalry",
    blurb: "Physical Northeast division clash along the New Jersey Turnpike.",
  },
};

import type { LeagueId } from "./leagues";

const PWHL_RIVALRY_MAP: Record<string, RivalryInfo> = {
  "MTL-TOR": {
    name: "Victoire vs. Sceptres",
    shortLabel: "Canadian Classic",
    blurb: "Record-breaking crowds and fierce Original Six PWHL rivalry between Montréal and Toronto.",
  },
  "BOS-MIN": {
    name: "Fleet vs. Frost",
    shortLabel: "Walter Cup Rematch",
    blurb: "Inaugural 2024 Walter Cup Final rematch that went the full five games.",
  },
  "MIN-OTT": {
    name: "Frost vs. Charge",
    shortLabel: "Walter Cup Rematch",
    blurb: "Hard-fought 2025 Walter Cup Final rivals who battled through multiple overtime thrillers.",
  },
  "OTT-TOR": {
    name: "Battle of Ontario",
    shortLabel: "Battle of Ontario",
    blurb: "Electric provincial clash between Ottawa and Toronto.",
  },
  "BOS-MTL": {
    name: "Fleet vs. Victoire",
    shortLabel: "Eastern Rivalry",
    blurb: "Physical Founding Six showdown born from their 2024 playoff semifinal sweep.",
  },
  "BOS-NY": {
    name: "Fleet vs. Sirens",
    shortLabel: "Northeast Rivalry",
    blurb: "East Coast Founding Six rivals battling along the I-95 corridor.",
  },
  "SEA-VAN": {
    name: "Cascadia Clash",
    shortLabel: "Cascadia Clash",
    blurb: "Pacific Northwest border rivalry between Seattle Torrent and Vancouver Goldeneyes.",
  },
  "HAM-TOR": {
    name: "Golden Horseshoe Derby",
    shortLabel: "Ontario Derby",
    blurb: "QEW highway rivalry between Hamilton Havoc and Toronto Sceptres.",
  },
  "DET-MIN": {
    name: "Clutch vs. Frost",
    shortLabel: "Midwest Rivalry",
    blurb: "Western Conference showdown between Hockeytown and the State of Hockey.",
  },
};

export function getRivalry(awayAbbr?: string, homeAbbr?: string, league: LeagueId = "nhl"): RivalryInfo | null {
  if (!awayAbbr || !homeAbbr) return null;
  const pair = [awayAbbr.toUpperCase(), homeAbbr.toUpperCase()].sort().join("-");
  return (league === "pwhl" ? PWHL_RIVALRY_MAP : RIVALRY_MAP)[pair] ?? null;
}
