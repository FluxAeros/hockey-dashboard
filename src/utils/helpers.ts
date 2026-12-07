import type { LeagueId } from "./leagues";
import {
  PWHL_TEAM_COLORS,
  PWHL_TEAM_SECONDARY_COLORS,
  getPwhlTeamLogo,
} from "./pwhlTeamsData";

/**
 * Returns the current NHL game day (YYYY-MM-DD) using America/New_York with a 5:00 AM ET rollover.
 * This keeps late West Coast games and international viewers aligned with the official NHL schedule day,
 * while individual puck-drop times are always displayed in the viewer's local timezone.
 */
export function todayDateString(): string {
  const shifted = new Date(Date.now() - 5 * 60 * 60 * 1000);
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(shifted);
    const yyyy = parts.find((p) => p.type === "year")?.value;
    const mm = parts.find((p) => p.type === "month")?.value;
    const dd = parts.find((p) => p.type === "day")?.value;
    if (yyyy && mm && dd) {
      return `${yyyy}-${mm}-${dd}`;
    }
  } catch {
    // Fallback to local clock if Intl timeZone is unavailable
  }
  const yyyy = shifted.getFullYear();
  const mm = String(shifted.getMonth() + 1).padStart(2, "0");
  const dd = String(shifted.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

/** Format a UTC ISO game start time in the viewer's local timezone. */
export function formatLocalGameTime(startTimeUTC?: string, includeTimeZone = false): string {
  if (!startTimeUTC) return "";
  const date = new Date(startTimeUTC);
  if (isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
    ...(includeTimeZone ? { timeZoneName: "short" } : {}),
  });
}

/** Extract up to `max` unique TV/streaming network names, prioritizing national broadcasts. */
export function formatBroadcastNetworks(
  broadcasts?: Array<{ market?: string; network?: string }>,
  max = 3
): string[] {
  if (!broadcasts || broadcasts.length === 0) return [];
  const sorted = [...broadcasts].sort((a, b) => {
    const aNat = a.market === "N" ? 0 : 1;
    const bNat = b.market === "N" ? 0 : 1;
    return aNat - bNat;
  });
  const seen = new Set<string>();
  const out: string[] = [];
  for (const b of sorted) {
    const net = (b.network || "").trim();
    if (!net || seen.has(net)) continue;
    seen.add(net);
    out.push(net);
    if (out.length >= max) break;
  }
  return out;
}

/** Shift a YYYY-MM-DD string by `days` (positive = forward, negative = back). */
export function shiftDate(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(y, m - 1, d + days);
  const yyyy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

/** Format YYYY-MM-DD string into localized date without UTC midnight timezone rollback. */
export function formatLocalDateString(dateStr: string, options?: Intl.DateTimeFormatOptions): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return dateStr;
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString(undefined, options || { weekday: "long", month: "short", day: "numeric" });
}

/**
 * Format game start time from UTC ISO string into localized time/date string.
 * Example: "7:00 PM" (if today) or "Oct 12 at 7:00 PM" (if another date).
 */
export function formatGameScheduleDateTime(startTimeUTC?: string): string {
  if (!startTimeUTC) return "";
  const date = new Date(startTimeUTC);
  if (isNaN(date.getTime())) return "";
  const isToday = date.toDateString() === new Date().toDateString();
  const timeStr = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (isToday) {
    return timeStr;
  }
  const dateStr = date.toLocaleDateString([], { month: "short", day: "numeric" });
  return `${dateStr} at ${timeStr}`;
}

/**
 * Checks if a game is currently live and actively being played based on its game state and schedule time.
 */
export function isGameActiveLive(
  game?: { gameState?: string; startTimeUTC?: string } | null,
  currentGameState?: string
): boolean {
  if (!game) return false;
  const state = (currentGameState || game.gameState || "").toUpperCase();

  // Concluded/final game states are never live
  if (["OVER", "OFF", "FINAL"].includes(state)) {
    return false;
  }

  // Explicit in-progress live game states
  if (state === "LIVE" || state === "CRIT") {
    return true;
  }

  // If scheduled in the future, check against start time
  if (game.startTimeUTC) {
    const startTime = new Date(game.startTimeUTC).getTime();
    if (!isNaN(startTime) && Date.now() < startTime) {
      return false;
    }
  }

  // If state is explicitly FUT, it is not live
  if (state === "FUT") {
    return false;
  }

  return false;
}


export function xgToRadius(xg: number): number {
  return 1.5 + xg * 6;
}

export const STATE_LABELS: Record<string, string> = {
  FUT: "Scheduled",
  PRE: "Pre-game",
  LIVE: "Live",
  CRIT: "Live",
  OVER: "Final",
  OFF: "Final",
};

export const STATE_COLORS: Record<string, string> = {
  FUT: "#888780",
  PRE: "#BA7517",
  LIVE: "#E24B4A",
  CRIT: "#E24B4A",
  OVER: "#3B6D11",
  OFF: "#3B6D11",
};

function brightenHex(hex: string): string {
  hex = hex.replace("#", "");
  const r = parseInt(hex.substring(0, 2), 16) / 255;
  const g = parseInt(hex.substring(2, 4), 16) / 255;
  const b = parseInt(hex.substring(4, 6), 16) / 255;

  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0, l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      case b: h = (r - g) / d + 4; break;
    }
    h /= 6;
  }

  // Boost lightness if it's too dark for dark mode backgrounds
  if (l < 0.55) {
    l = 0.55; 
  }

  let r2, g2, b2;
  if (s === 0) {
    r2 = g2 = b2 = l;
  } else {
    const hue2rgb = (p: number, q: number, t: number) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1/6) return p + (q - p) * 6 * t;
      if (t < 1/2) return q;
      if (t < 2/3) return p + (q - p) * (2/3 - t) * 6;
      return p;
    };
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r2 = hue2rgb(p, q, h + 1/3);
    g2 = hue2rgb(p, q, h);
    b2 = hue2rgb(p, q, h - 1/3);
  }

  const toHex = (x: number) => {
    const hexStr = Math.round(x * 255).toString(16);
    return hexStr.length === 1 ? '0' + hexStr : hexStr;
  };

  return `#${toHex(r2)}${toHex(g2)}${toHex(b2)}`.toUpperCase();
}

export const RAW_TEAM_COLORS: Record<string, string> = {
  ANA: "#F47A38", BOS: "#FFB81C", BUF: "#002654", CGY: "#C8102E",
  CAR: "#CE1126", CHI: "#CF0A2C", COL: "#6F263D", CBJ: "#002654",
  DAL: "#006847", DET: "#CE1126", EDM: "#FF4C00", FLA: "#C8102E",
  LAK: "#111111", MIN: "#154734", MTL: "#AF1E2D", NSH: "#FFB81C",
  NJD: "#CE1126", NYI: "#00539B", NYR: "#0038A8", OTT: "#C52032",
  PHI: "#F74902", PIT: "#FCB514", SJS: "#006D75", SEA: "#99D9D9",
  STL: "#002F87", TBL: "#002868", TOR: "#00205B", VAN: "#00205B",
  VGK: "#B4975A", WSH: "#C8102E", WPG: "#041E42", UTA: "#71AFE5"
};

export const TEAM_SECONDARY_COLORS: Record<string, string> = {
  ANA: "#B9975B", BOS: "#FFB81C", BUF: "#FCB514", CGY: "#F1BE48",
  CAR: "#E03A3E", CHI: "#CF0A2C", COL: "#236192", CBJ: "#CE1126",
  DAL: "#00843D", DET: "#CE1126", EDM: "#FF4C00", FLA: "#B9975B",
  LAK: "#A2AAAD", MIN: "#DDCBA4", MTL: "#AF1E2D", NSH: "#FFB81C",
  NJD: "#CE1126", NYI: "#F47D30", NYR: "#E03A3E", OTT: "#C52032",
  PHI: "#F74902", PIT: "#FCB514", SJS: "#00A3AD", SEA: "#99D9D9",
  STL: "#FCB514", TBL: "#4DA3FF", TOR: "#4DA3FF", VAN: "#00843D",
  VGK: "#B4975A", WSH: "#C8102E", WPG: "#AC162C", UTA: "#71AFE5"
};

/** Returns true if a hex color has low relative luminance against dark slate backgrounds. */
export function isDarkColor(hex: string): boolean {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.substring(0, 2), 16) / 255;
  const g = parseInt(clean.substring(2, 4), 16) / 255;
  const b = parseInt(clean.substring(4, 6), 16) / 255;
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance < 0.24;
}

/** True authentic NHL primary colors (no artificial HSL lightening). */
export const TEAM_COLORS: Record<string, string> = RAW_TEAM_COLORS;

/**
 * Light-mode text-safe overrides ONLY for the few bright yellow / pale-ice NHL primaries
 * that would otherwise lose contrast on pure white cards. All other teams use 100% authentic hexes.
 */
const LIGHT_BG_TEXT_OVERRIDES: Record<string, string> = {
  BOS: "#C48400",
  NSH: "#C48400",
  PIT: "#C28200",
  SEA: "#0F6D78",
  VGK: "#8C7038",
  UTA: "#2563A6",
};

export function getTeamColor(abbr?: string, league: LeagueId = "nhl"): string {
  if (!abbr) return "#0284C7";
  const key = abbr.toUpperCase();
  if (league === "pwhl") {
    return PWHL_TEAM_COLORS[key] || "#6E2B8B";
  }
  return RAW_TEAM_COLORS[key] || "#0284C7";
}

export function getTeamSecondaryColor(abbr?: string, league: LeagueId = "nhl"): string {
  if (!abbr) return "#64748B";
  const key = abbr.toUpperCase();
  if (league === "pwhl") {
    return PWHL_TEAM_SECONDARY_COLORS[key] || "#C4A8E0";
  }
  return TEAM_SECONDARY_COLORS[key] || "#64748B";
}

export function getTeamLogoUrl(abbr?: string, league: LeagueId = "nhl", explicitLogo?: string): string {
  if (explicitLogo) return explicitLogo;
  if (!abbr) return "";
  const key = abbr.toUpperCase();
  if (league === "pwhl") {
    return getPwhlTeamLogo(key);
  }
  return `https://assets.nhle.com/logos/nhl/svg/${key}_light.svg`;
}

export function getReadableTeamColor(abbr?: string, league: LeagueId = "nhl"): string {
  if (!abbr) return "#0284C7";
  const key = abbr.toUpperCase();
  if (league === "pwhl") {
    if (key === "HAM") return "#B45309";
    return PWHL_TEAM_COLORS[key] || "#6E2B8B";
  }
  return LIGHT_BG_TEXT_OVERRIDES[key] || RAW_TEAM_COLORS[key] || "#0284C7";
}

export const BRIGHTENED_TEAM_COLORS: Record<string, string> = Object.fromEntries(
  Object.entries(RAW_TEAM_COLORS).map(([team, hex]) => [team, brightenHex(hex)])
);

export function formatTOI(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = String(seconds % 60).padStart(2, "0");
  return `${m}:${s}`;
}

export interface PeriodClockInfo {
  statusType: "intermission" | "live" | "period_end" | "final" | "pre";
  primaryText: string;             // e.g. "1st Intermission", "1st Period", "Final"
  shortText: string;               // e.g. "1st Int", "P1", "Final"
  timeRemaining?: string;          // e.g. "02:04", "14:22"
  nextPeriodStartEstimate?: string;// e.g. "5:59 PM"
  nextPeriodLabel?: string;        // e.g. "2nd Period starts at ~5:59 PM"
  nextPeriodName?: string;         // e.g. "2nd Period"
  isRunning?: boolean;
  periodNumber?: number;
  badgeText: string;               // e.g. "1st Int · P2 ~5:59 PM" or "P1 · 14:22"
}

export function getPeriodClockInfo(
  gameState?: string,
  clock?: {
    timeRemaining?: string;
    secondsRemaining?: number;
    running?: boolean;
    inIntermission?: boolean;
  } | null,
  periodDescriptor?: {
    number?: number;
    periodType?: string;
  } | null,
  startTimeUTC?: string
): PeriodClockInfo {
  const state = (gameState || "").toUpperCase();
  const isFinal = ["FINAL", "OFF", "OVER"].includes(state);
  const isLive = state === "LIVE" || state === "CRIT";

  if (isFinal) {
    const periodNum = periodDescriptor?.number ?? 3;
    let label = "Final";
    if (periodNum === 4 || periodDescriptor?.periodType === "OT") label = "Final / OT";
    else if (periodNum > 4 || periodDescriptor?.periodType === "SO") label = "Final / SO";
    return {
      statusType: "final",
      primaryText: label,
      shortText: label,
      badgeText: label,
    };
  }

  if (!isLive) {
    let startStr = "";
    if (startTimeUTC) {
      startStr = new Date(startTimeUTC).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    }
    const label = startStr ? `Starts ${startStr}` : "Scheduled";
    return {
      statusType: "pre",
      primaryText: label,
      shortText: startStr || "Pre",
      badgeText: startStr || "Scheduled",
      nextPeriodStartEstimate: startStr || undefined,
    };
  }

  const periodNum = periodDescriptor?.number ?? 1;
  const getOrdinalPeriod = (n: number) => {
    if (n === 1) return "1st";
    if (n === 2) return "2nd";
    if (n === 3) return "3rd";
    if (n === 4) return "OT";
    if (n === 5) return "SO";
    return `P${n}`;
  };

  const currentOrdinal = getOrdinalPeriod(periodNum);
  const nextPeriodNum = periodNum + 1;
  const nextOrdinal = getOrdinalPeriod(nextPeriodNum);
  const nextPeriodName = nextPeriodNum <= 3 ? `${nextOrdinal} Period` : (nextPeriodNum === 4 ? "Overtime" : "Shootout");
  const nextPeriodShort = nextPeriodNum > 3 ? (nextPeriodNum === 4 ? "OT" : "SO") : `P${nextPeriodNum}`;

  // 1. Intermission Check
  if (clock?.inIntermission) {
    let nextStartStr: string | undefined;
    let nextLabel: string | undefined;

    if (clock.secondsRemaining != null && clock.secondsRemaining >= 0) {
      const estDate = new Date(Date.now() + clock.secondsRemaining * 1000);
      nextStartStr = estDate.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      nextLabel = `${nextPeriodName} starts at ~${nextStartStr}`;
    } else if (clock.timeRemaining) {
      const parts = clock.timeRemaining.split(":");
      if (parts.length === 2) {
        const sec = parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
        if (!isNaN(sec) && sec >= 0) {
          const estDate = new Date(Date.now() + sec * 1000);
          nextStartStr = estDate.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
          nextLabel = `${nextPeriodName} starts at ~${nextStartStr}`;
        }
      }
    }

    if (!nextLabel) {
      nextLabel = `${nextPeriodName} starts soon`;
    }

    const badgeText = nextStartStr 
      ? `Int · ${nextPeriodShort} ~${nextStartStr}`
      : `${currentOrdinal} Int${clock.timeRemaining ? ` (${clock.timeRemaining})` : ""}`;

    return {
      statusType: "intermission",
      primaryText: `${currentOrdinal} Intermission`,
      shortText: `${currentOrdinal} Int`,
      timeRemaining: clock.timeRemaining || undefined,
      nextPeriodStartEstimate: nextStartStr,
      nextPeriodLabel: nextLabel,
      nextPeriodName,
      isRunning: false,
      periodNumber: periodNum,
      badgeText,
    };
  }

  // 2. Period End (00:00) before intermission flag is set
  const timeRem = clock?.timeRemaining ?? "";
  if (timeRem === "00:00") {
    const estDate = new Date(Date.now() + 18 * 60 * 1000);
    const nextStartStr = estDate.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    return {
      statusType: "period_end",
      primaryText: `End of ${currentOrdinal}`,
      shortText: `End ${currentOrdinal}`,
      timeRemaining: "00:00",
      nextPeriodStartEstimate: nextStartStr,
      nextPeriodLabel: `${nextPeriodName} starts at ~${nextStartStr}`,
      nextPeriodName,
      isRunning: false,
      periodNumber: periodNum,
      badgeText: `End ${currentOrdinal} · ${nextPeriodShort} ~${nextStartStr}`,
    };
  }

  // 3. Live Active Period
  const periodLabel = periodNum <= 3 ? `${currentOrdinal} Period` : (periodNum === 4 ? "Overtime" : "Shootout");
  const shortLabel = periodNum > 3 ? (periodNum === 4 ? "OT" : "SO") : `P${periodNum}`;
  const badgeText = timeRem ? `${shortLabel} · ${timeRem}` : periodLabel;

  return {
    statusType: "live",
    primaryText: periodLabel,
    shortText: shortLabel,
    timeRemaining: timeRem || undefined,
    isRunning: clock?.running ?? true,
    periodNumber: periodNum,
    badgeText,
  };
}

