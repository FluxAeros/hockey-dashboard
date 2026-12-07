import { NavLink } from "react-router-dom";
import { Activity, Calendar, Trophy, Users, LogIn, Star, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { useLeague } from "../context/LeagueContext";
import { BetaBadge } from "../components/BetaBadge";

function useMobile() {
  const [isMobile, setIsMobile] = useState(() => window.matchMedia("(max-width: 767px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    setIsMobile(mq.matches);
    const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);
  return isMobile;
}

const BASE_NAV_ITEMS = [
  { subpath: "", icon: Activity, label: "Live", accent: "live" },
  { subpath: "/schedule", icon: Calendar, label: "Schedule", accent: "schedule" },
  { subpath: "/standings", icon: Trophy, label: "Standings", accent: "standings" },
  { subpath: "/teams", icon: Users, label: "Teams", accent: "teams" },
];

export function Sidebar() {
  const isMobile = useMobile();
  const { user, favorites, openAuthModal } = useAuth();
  const { league, leaguePath, switchLeague } = useLeague();

  const navLinks = BASE_NAV_ITEMS.map((item) => ({
    ...item,
    to: leaguePath(item.subpath),
    isLiveTab: item.subpath === "",
  }));

  const sidebarNavLinks = user?.is_admin
    ? [...navLinks, { subpath: "/admin", to: "/admin", icon: ShieldCheck, label: "Admin", accent: "admin", isLiveTab: false }]
    : navLinks;

  const handleNavClick = (isLiveTab: boolean) => {
    if (isLiveTab) {
      window.dispatchEvent(new CustomEvent("chelstatz:reset-live"));
    }
  };

  if (isMobile) {
    return (
      <nav className="bottom-nav" aria-label="Primary navigation">
        {navLinks.map(({ to, icon: Icon, label, accent, isLiveTab }) => (
          <NavLink
            key={to}
            to={to}
            end={isLiveTab}
            onClick={() => handleNavClick(isLiveTab)}
            className={({ isActive }) => `bottom-nav-link nav-accent-${accent}${isActive ? " active" : ""}`}
          >
            <Icon size={22} />
            <span className="bottom-nav-label">{label}</span>
          </NavLink>
        ))}
        <button
          type="button"
          className={`bottom-nav-link league-mobile-toggle league-${league}`}
          onClick={() => switchLeague(league === "nhl" ? "pwhl" : "nhl")}
          aria-label={`Switch to ${league === "nhl" ? "PWHL" : "NHL"}`}
          title={`Switch to ${league === "nhl" ? "PWHL" : "NHL"}`}
        >
          <span className="league-mobile-pill">{league.toUpperCase()}</span>
          <span className="bottom-nav-label">League</span>
        </button>
      </nav>
    );
  }

  return (
    <aside className="sidebar" aria-label="Primary navigation">
      <div className="sidebar-brand">
        <img
          src="/images/logo.png"
          alt="Chel Statz"
          className="brand-logo"
        />
        <BetaBadge />
      </div>

      <div className="league-switcher" role="group" aria-label="Select hockey league">
        <button
          type="button"
          className={`league-switcher-btn${league === "nhl" ? " active" : ""}`}
          onClick={() => switchLeague("nhl")}
          aria-pressed={league === "nhl"}
        >
          NHL
        </button>
        <button
          type="button"
          className={`league-switcher-btn league-pwhl${league === "pwhl" ? " active" : ""}`}
          onClick={() => switchLeague("pwhl")}
          aria-pressed={league === "pwhl"}
        >
          PWHL
        </button>
      </div>
      
      <nav className="sidebar-nav">
        {sidebarNavLinks.map(({ to, icon: Icon, label, accent, isLiveTab }) => (
          <NavLink
            key={to}
            to={to}
            end={isLiveTab}
            onClick={() => handleNavClick(isLiveTab)}
            className={({ isActive }) => `nav-link nav-accent-${accent}${isActive ? " active" : ""}`}
          >
            <Icon className="nav-icon" />
            <span className="nav-text">{label}</span>
          </NavLink>
        ))}
      </nav>

      <div className="sidebar-footer">
        {user ? (
          <NavLink
            to="/profile"
            className={({ isActive }) => `user-profile-badge${isActive ? " active" : ""}`}
            title={`Profile (${user.username})`}
            aria-label={`Profile (${user.username})`}
          >
            <div className="user-avatar-circle">
              {user.username.charAt(0).toUpperCase()}
            </div>
            <div className="user-info-text">
              <span className="user-name-label">
                {user.username}
                {user.is_admin && <span className="user-admin-indicator">ADM</span>}
              </span>
              <span className="user-favs-count">
                <Star size={11} className="fill-amber text-amber" />
                {favorites.length} followed
              </span>
            </div>
          </NavLink>
        ) : (
          <button className="nav-link auth-login-trigger" onClick={() => openAuthModal("login")} title="Sign In / Register">
            <LogIn className="nav-icon" />
            <span className="nav-text nav-text-desktop">Sign In / Register</span>
            <span className="nav-text nav-text-rail">Sign In</span>
          </button>
        )}
      </div>
    </aside>
  );
}
