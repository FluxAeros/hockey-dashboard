import { createContext, useContext, useMemo, useCallback, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { LEAGUE_CONFIGS, type LeagueConfig, type LeagueId } from "../utils/leagues";

interface LeagueContextValue {
  league: LeagueId;
  config: LeagueConfig;
  isPwhl: boolean;
  /** Build a route path inside the active league (e.g. leaguePath("/standings") -> "/pwhl/standings") */
  leaguePath: (subpath?: string, targetLeague?: LeagueId) => string;
  /** Switch between NHL and PWHL while staying on the equivalent tab */
  switchLeague: (nextLeague: LeagueId) => void;
}

const LeagueContext = createContext<LeagueContextValue | undefined>(undefined);

const LEAGUE_TABS = ["", "/schedule", "/standings", "/teams"] as const;

export function LeagueProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();

  const league: LeagueId = location.pathname.startsWith("/pwhl") ? "pwhl" : "nhl";
  const config = LEAGUE_CONFIGS[league];

  const leaguePath = useCallback(
    (subpath = "", targetLeague?: LeagueId) => {
      const lg = targetLeague ?? league;
      const prefix = LEAGUE_CONFIGS[lg].routePrefix;
      const clean = subpath.startsWith("/") ? subpath : subpath ? `/${subpath}` : "";
      if (clean === "/" || clean === "") return prefix;
      return `${prefix}${clean}`;
    },
    [league]
  );

  const switchLeague = useCallback(
    (nextLeague: LeagueId) => {
      if (nextLeague === league) return;
      const stripped = location.pathname.replace(/^\/(nhl|pwhl)/, "") || "";
      const normalized = stripped === "/" ? "" : stripped;
      const isLeagueTab = (LEAGUE_TABS as readonly string[]).includes(normalized);
      const targetSubpath = isLeagueTab ? normalized : "";
      navigate(leaguePath(targetSubpath, nextLeague));
    },
    [league, location.pathname, navigate, leaguePath]
  );

  const value = useMemo<LeagueContextValue>(
    () => ({
      league,
      config,
      isPwhl: league === "pwhl",
      leaguePath,
      switchLeague,
    }),
    [league, config, leaguePath, switchLeague]
  );

  return <LeagueContext.Provider value={value}>{children}</LeagueContext.Provider>;
}

export function useLeague(): LeagueContextValue {
  const ctx = useContext(LeagueContext);
  if (!ctx) {
    throw new Error("useLeague must be used within a LeagueProvider");
  }
  return ctx;
}
