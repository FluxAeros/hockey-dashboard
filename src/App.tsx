import { useEffect } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { AppLayout } from "./layout/AppLayout";
import Dashboard from "./pages/Dashboard";
import Schedule from "./pages/Schedule";
import Teams from "./pages/Teams";
import Standings from "./pages/Standings";
import AdminDashboard from "./pages/AdminDashboard";
import Profile from "./pages/Profile";
import { AuthProvider } from "./context/AuthContext";
import { LeagueProvider } from "./context/LeagueContext";
import { AuthModal } from "./components/AuthModal";
import { FeedbackModal } from "./components/FeedbackModal";
import "./App.css";

const ROUTE_META: Record<string, { title: string; description: string }> = {
  "/nhl": {
    title: "Live NHL Games & xG Shot Maps — Chel Statz",
    description:
      "Follow live NHL games with real-time expected goals (xG) shot maps, win probability, play-by-play, and penalty box tracking.",
  },
  "/nhl/schedule": {
    title: "NHL Schedule & Scores — Chel Statz",
    description:
      "Browse the full NHL schedule by date, conference, division, or your followed teams with local puck-drop times.",
  },
  "/nhl/standings": {
    title: "NHL Standings & Playoff Trends — Chel Statz",
    description:
      "Live NHL division, wild card, conference, and league standings with weekly trend charts and playoff cutoff lines.",
  },
  "/nhl/teams": {
    title: "NHL Teams & Rosters — Chel Statz",
    description:
      "Explore all 32 NHL teams, active rosters, player stats, and franchise Stanley Cup history.",
  },
  "/pwhl": {
    title: "Live PWHL Games & xG Shot Maps — Chel Statz",
    description:
      "Follow live PWHL games with expected goals (xG) shot maps, play-by-play, boxscores, and real-time scores.",
  },
  "/pwhl/schedule": {
    title: "PWHL Schedule & Scores — Chel Statz",
    description:
      "Browse the full PWHL schedule by date, conference, or your followed teams with local puck-drop times.",
  },
  "/pwhl/standings": {
    title: "PWHL Standings — Chel Statz",
    description:
      "Live PWHL conference and league standings using the 3-2-1-0 points system.",
  },
  "/pwhl/teams": {
    title: "PWHL Teams & Rosters — Chel Statz",
    description:
      "Explore all 12 PWHL teams, active rosters, player stats, and Walter Cup history.",
  },
  "/profile": {
    title: "Profile & Followed Teams — Chel Statz",
    description: "Manage your Chel Statz account, followed NHL and PWHL teams, and live goal alert preferences.",
  },
  "/admin": {
    title: "Admin — Chel Statz",
    description: "Chel Statz administration and telemetry dashboard.",
  },
};

function RouteMetaSync() {
  const { pathname } = useLocation();

  useEffect(() => {
    const meta = ROUTE_META[pathname] ?? {
      title: "Chel Statz — Live NHL & PWHL Analytics, xG Shot Maps & Standings",
      description:
        "Real-time NHL and PWHL game tracker with live expected goals (xG) shot maps, win probability, schedules, and standings.",
    };
    document.title = meta.title;
    const descEl = document.querySelector('meta[name="description"]');
    if (descEl) {
      descEl.setAttribute("content", meta.description);
    }
  }, [pathname]);

  return null;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <LeagueProvider>
          <RouteMetaSync />
          <Routes>
            <Route element={<AppLayout />}>
              {/* Root & legacy NHL paths redirect cleanly to /nhl/* */}
              <Route path="/" element={<Navigate to="/nhl" replace />} />
              <Route path="/schedule" element={<Navigate to="/nhl/schedule" replace />} />
              <Route path="/standings" element={<Navigate to="/nhl/standings" replace />} />
              <Route path="/teams" element={<Navigate to="/nhl/teams" replace />} />

              {/* NHL Routes */}
              <Route path="/nhl" element={<Dashboard />} />
              <Route path="/nhl/schedule" element={<Schedule />} />
              <Route path="/nhl/standings" element={<Standings />} />
              <Route path="/nhl/teams" element={<Teams />} />

              {/* PWHL Routes */}
              <Route path="/pwhl" element={<Dashboard />} />
              <Route path="/pwhl/schedule" element={<Schedule />} />
              <Route path="/pwhl/standings" element={<Standings />} />
              <Route path="/pwhl/teams" element={<Teams />} />

              {/* League-agnostic Routes */}
              <Route path="/profile" element={<Profile />} />
              <Route path="/admin" element={<AdminDashboard />} />
            </Route>
          </Routes>
          <AuthModal />
          <FeedbackModal />
        </LeagueProvider>
      </BrowserRouter>
    </AuthProvider>
  );
}
