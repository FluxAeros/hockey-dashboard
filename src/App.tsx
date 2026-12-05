import { useEffect } from "react";
import { BrowserRouter, Routes, Route, useLocation } from "react-router-dom";
import { AppLayout } from "./layout/AppLayout";
import Dashboard from "./pages/Dashboard";
import Schedule from "./pages/Schedule";
import Teams from "./pages/Teams";
import Standings from "./pages/Standings";
import AdminDashboard from "./pages/AdminDashboard";
import Profile from "./pages/Profile";
import { AuthProvider } from "./context/AuthContext";
import { AuthModal } from "./components/AuthModal";
import { FeedbackModal } from "./components/FeedbackModal";
import "./App.css";

const ROUTE_META: Record<string, { title: string; description: string }> = {
  "/": {
    title: "Live NHL Games & xG Shot Maps — Chel Statz",
    description:
      "Follow live NHL games with real-time expected goals (xG) shot maps, win probability, play-by-play, and penalty box tracking.",
  },
  "/schedule": {
    title: "NHL Schedule & Scores — Chel Statz",
    description:
      "Browse the full NHL schedule by date, conference, division, or your followed teams with local puck-drop times.",
  },
  "/standings": {
    title: "NHL Standings & Playoff Trends — Chel Statz",
    description:
      "Live NHL division, wild card, conference, and league standings with weekly trend charts and playoff cutoff lines.",
  },
  "/teams": {
    title: "NHL Teams & Rosters — Chel Statz",
    description:
      "Explore all 32 NHL teams, active rosters, player stats, and franchise Stanley Cup history.",
  },
  "/profile": {
    title: "Profile & Followed Teams — Chel Statz",
    description: "Manage your Chel Statz account, followed NHL teams, and live goal alert preferences.",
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
      title: "Chel Statz — Live NHL Analytics, xG Shot Maps & Standings",
      description:
        "Real-time NHL game tracker with live expected goals (xG) shot maps, win probability, schedules, and standings.",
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
        <RouteMetaSync />
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/" element={<Dashboard />} />
            <Route path="/schedule" element={<Schedule />} />
            <Route path="/standings" element={<Standings />} />
            <Route path="/teams" element={<Teams />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="/admin" element={<AdminDashboard />} />
          </Route>
        </Routes>
        <AuthModal />
        <FeedbackModal />
      </BrowserRouter>
    </AuthProvider>
  );
}
