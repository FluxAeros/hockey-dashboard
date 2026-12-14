"""
PWHL Data Provider (HockeyTech / LeagueStat API)
Normalizes PWHL schedule, standings, teams, rosters, players, boxscores,
play-by-play, and shot coordinates into the exact DTO shapes consumed by Chel Statz.
"""
import json
import math
import re
from datetime import datetime, timedelta
from typing import Any, Callable, Dict, List, Optional, Tuple

import httpx
import pandas as pd

from cache import cache

HOCKEYTECH_BASE = "https://lscluster.hockeytech.com/feed/index.php"
PWHL_API_KEY = "694cfeed58c932ee"
PWHL_CLIENT_CODE = "pwhl"

SHOT_TYPE_CATEGORIES = [
    "wrist", "snap", "slap", "backhand", "tip-in", "deflected",
    "wrap-around", "bat", "poke", "cradle", "between-legs", "unknown"
]

DAY_ABBREVS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"]

_pwhl_standings_pctg: Dict[str, float] = {}


def _unwrap_jsonp(raw: str) -> Any:
    text = (raw or "").strip()
    if text.startswith("(") and text.endswith(")"):
        text = text[1:-1]
    elif "(" in text[:60] and text.endswith(")"):
        text = text[text.index("(") + 1 : -1]
    return json.loads(text)


async def _ht_get(client: httpx.AsyncClient, params: Dict[str, Any]) -> Any:
    query = {
        "key": PWHL_API_KEY,
        "client_code": PWHL_CLIENT_CODE,
        "fmt": "json",
        **params,
    }
    res = await client.get(HOCKEYTECH_BASE, params=query)
    if res.status_code != 200:
        raise RuntimeError(f"HockeyTech HTTP {res.status_code} for view={params.get('view')}")
    return _unwrap_jsonp(res.text)


def _safe_int(val: Any, default: int = 0) -> int:
    try:
        if val is None or val == "":
            return default
        return int(float(str(val).strip()))
    except Exception:
        return default


def _safe_float(val: Any, default: float = 0.0) -> float:
    try:
        if val is None or val == "":
            return default
        return float(str(val).strip())
    except Exception:
        return default


def _parse_time_to_seconds(t: Optional[str]) -> int:
    if not t:
        return 0
    parts = str(t).strip().split(":")
    try:
        if len(parts) == 2:
            return int(parts[0]) * 60 + int(parts[1])
        if len(parts) == 3:
            return int(parts[1]) * 60 + int(parts[2])
    except Exception:
        pass
    return 0


def _format_clock_mmss(raw_clock: Optional[str]) -> Tuple[str, int]:
    if not raw_clock:
        return "20:00", 1200
    s = str(raw_clock).strip()
    parts = s.split(":")
    try:
        if len(parts) == 3:
            # HockeyTech schedule often returns HH:MM:SS or 00:MM:SS
            h, m, sec = int(parts[0]), int(parts[1]), int(parts[2])
            total = h * 3600 + m * 60 + sec
            if total > 1200 and h == 0:
                total = m * 60 + sec
            return f"{total // 60:02d}:{total % 60:02d}", total
        if len(parts) == 2:
            m, sec = int(parts[0]), int(parts[1])
            total = m * 60 + sec
            return f"{m:02d}:{sec:02d}", total
    except Exception:
        pass
    return "00:00", 0


def _map_game_status(status: Any, started: Any, final: Any, game_status_str: str = "") -> str:
    st = str(status or "").strip()
    gs = str(game_status_str or "").lower()
    if str(final) == "1" or st == "4" or "final" in gs:
        return "FINAL"
    if st in ("2", "3") or (str(started) == "1" and str(final) != "1"):
        return "LIVE"
    return "FUT"


def _map_period_descriptor(period_raw: Any, overtime: Any = 0, shootout: Any = 0) -> Dict[str, Any]:
    pnum = _safe_int(period_raw, 1)
    if _safe_int(shootout, 0) == 1 or pnum >= 5:
        return {"number": max(pnum, 5), "periodType": "SO", "maxRegulationPeriods": 3}
    if _safe_int(overtime, 0) == 1 or pnum == 4:
        return {"number": 4, "periodType": "OT", "maxRegulationPeriods": 3}
    return {"number": max(1, pnum), "periodType": "REG", "maxRegulationPeriods": 3}


def _map_position_group(pos: str) -> str:
    p = (pos or "").upper().strip()
    if p == "G":
        return "goalies"
    if p in ("D", "LD", "RD"):
        return "defensemen"
    return "forwards"


def _normalize_pos_code(pos: str) -> str:
    p = (pos or "").upper().strip()
    if p in ("LD", "RD", "D"):
        return "D"
    if p in ("LW", "L"):
        return "L"
    if p in ("RW", "R"):
        return "R"
    if p == "C":
        return "C"
    if p == "G":
        return "G"
    return "F"


def _ht_coords_to_nhl(x_loc: Any, y_loc: Any) -> Tuple[Optional[float], Optional[float]]:
    """
    Convert HockeyTech 600x300 rink canvas coordinates to NHL rink feet:
    x in [-100, 100], y in [-42.5, 42.5].
    Center ice in HockeyTech is (300, 150).
    """
    if x_loc is None or y_loc is None or str(x_loc) == "" or str(y_loc) == "":
        return None, None
    try:
        hx = float(x_loc)
        hy = float(y_loc)
    except Exception:
        return None, None
    nx = (hx - 300.0) / 3.0
    ny = (150.0 - hy) * (42.5 / 150.0)
    nx = max(-100.0, min(100.0, nx))
    ny = max(-42.5, min(42.5, ny))
    return round(nx, 2), round(ny, 2)


async def get_active_season(client: httpx.AsyncClient) -> Dict[str, Any]:
    async def _fetch():
        data = await _ht_get(client, {"feed": "modulekit", "view": "seasons"})
        seasons = data.get("SiteKit", {}).get("Seasons", []) or []
        # Prefer latest career regular season, else latest career season, else first
        for s in seasons:
            if str(s.get("career")) == "1" and str(s.get("playoff")) == "0":
                return s
        for s in seasons:
            if str(s.get("career")) == "1":
                return s
        return seasons[0] if seasons else {"season_id": "11", "season_name": "2026-27 Regular Season"}

    return await cache.get_or_set("pwhl:active_season", _fetch, ttl=21600)


async def get_pwhl_teams_map(client: httpx.AsyncClient) -> Dict[str, Any]:
    """
    Returns {
      "season_id": str,
      "season_name": str,
      "teams": [...],
      "by_code": { "BOS": {...}, ... },
      "by_id": { "1": {...}, ... }
    }
    """
    async def _fetch():
        season = await get_active_season(client)
        season_id = str(season.get("season_id", "11"))
        data = await _ht_get(client, {
            "feed": "modulekit",
            "view": "teamsbyseason",
            "season_id": season_id,
        })
        raw_teams = data.get("SiteKit", {}).get("Teamsbyseason", []) or []
        teams = []
        by_code: Dict[str, Dict[str, Any]] = {}
        by_id: Dict[str, Dict[str, Any]] = {}
        for t in raw_teams:
            code = str(t.get("code") or "").upper()
            tid = str(t.get("id") or "")
            if not code or not tid:
                continue
            item = {
                "id": _safe_int(tid),
                "teamAbbrev": code,
                "teamName": t.get("name") or f"{t.get('city', '')} {t.get('nickname', '')}".strip(),
                "city": t.get("city") or "",
                "nickname": t.get("nickname") or "",
                "conference": t.get("division_long_name") or "PWHL",
                "teamLogo": t.get("team_logo_url") or f"https://assets.leaguestat.com/pwhl/logos/{tid}.png",
            }
            teams.append(item)
            by_code[code] = item
            by_id[tid] = item
        teams.sort(key=lambda x: x["teamName"])
        return {
            "season_id": season_id,
            "season_name": season.get("season_name", ""),
            "teams": teams,
            "by_code": by_code,
            "by_id": by_id,
        }

    return await cache.get_or_set("pwhl:teams_map", _fetch, ttl=21600)


async def _get_season_schedule_raw(client: httpx.AsyncClient) -> List[Dict[str, Any]]:
    async def _fetch():
        tmap = await get_pwhl_teams_map(client)
        season_id = tmap["season_id"]
        data = await _ht_get(client, {
            "feed": "modulekit",
            "view": "schedule",
            "season_id": season_id,
        })
        return data.get("SiteKit", {}).get("Schedule", []) or []

    return await cache.get_or_set("pwhl:season_schedule_raw", _fetch, ttl=180)


async def _get_scorebar_map(client: httpx.AsyncClient) -> Dict[str, Dict[str, Any]]:
    async def _fetch():
        data = await _ht_get(client, {
            "feed": "modulekit",
            "view": "scorebar",
            "numberofdaysahead": "7",
            "numberofdaysback": "7",
        })
        rows = data.get("SiteKit", {}).get("Scorebar", []) or []
        return {str(r.get("ID")): r for r in rows if r.get("ID")}

    return await cache.get_or_set("pwhl:scorebar_map", _fetch, ttl=20)


def _estimate_pwhl_win_prob(
    game_state: str,
    home_abbr: str,
    away_abbr: str,
    home_score: int,
    away_score: int,
) -> Dict[str, float]:
    if game_state == "FINAL":
        if home_score > away_score:
            return {"homeProb": 100.0, "awayProb": 0.0}
        if away_score > home_score:
            return {"homeProb": 0.0, "awayProb": 100.0}
        return {"homeProb": 50.0, "awayProb": 50.0}
    if game_state == "FUT":
        h_pct = _pwhl_standings_pctg.get(home_abbr, 0.5)
        a_pct = _pwhl_standings_pctg.get(away_abbr, 0.5)
        logit = 0.14 + (h_pct - a_pct) * 3.2
        hp = round(min(95.0, max(5.0, 100.0 / (1.0 + math.exp(-logit)))), 1)
        return {"homeProb": hp, "awayProb": round(100.0 - hp, 1)}
    score_diff = (home_score - away_score) * 1.15
    hp = round(min(99.5, max(0.5, 100.0 / (1.0 + math.exp(-(0.14 + score_diff))))), 1)
    return {"homeProb": hp, "awayProb": round(100.0 - hp, 1)}


def _normalize_schedule_game(
    g: Dict[str, Any],
    teams_by_id: Dict[str, Dict[str, Any]],
    scorebar_item: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    gid = _safe_int(g.get("game_id") or g.get("id"))
    home_id_str = str(g.get("home_team") or "")
    away_id_str = str(g.get("visiting_team") or "")
    home_meta = teams_by_id.get(home_id_str, {})
    away_meta = teams_by_id.get(away_id_str, {})

    sb = scorebar_item or {}
    status = sb.get("GameStatus") or g.get("status")
    started = g.get("started")
    final = g.get("final")
    status_str = sb.get("GameStatusString") or g.get("game_status") or ""
    game_state = _map_game_status(status, started, final, status_str)

    raw_clock = sb.get("GameClock") or g.get("game_clock")
    time_rem, sec_rem = _format_clock_mmss(raw_clock)
    in_intermission = str(sb.get("Intermission") or g.get("intermission") or "0") == "1"
    period_raw = sb.get("Period") or g.get("period") or 1
    pdesc = _map_period_descriptor(period_raw, g.get("overtime"), g.get("shootout"))

    home_score = _safe_int(sb.get("HomeGoals") if sb.get("HomeGoals") is not None else g.get("home_goal_count"), 0)
    away_score = _safe_int(sb.get("VisitorGoals") if sb.get("VisitorGoals") is not None else g.get("visiting_goal_count"), 0)

    # Broadcasts
    broadcasts = []
    b_obj = g.get("broadcasters") or {}
    if isinstance(b_obj, dict):
        seen_nets = set()
        for key, arr in b_obj.items():
            if not isinstance(arr, list):
                continue
            for item in arr:
                net = (item.get("name") or "").strip()
                if net and net not in seen_nets:
                    seen_nets.add(net)
                    broadcasts.append({
                        "market": "N",
                        "network": net,
                        "countryCode": "CA" if "fr" in key.lower() or net in ("CBC", "TSN", "RDS", "Sportsnet") else "US",
                    })

    game_type_str = str(g.get("game_type") or "").lower()
    if "playoff" in game_type_str:
        game_type = 3
    elif "pre" in game_type_str:
        game_type = 1
    else:
        game_type = 2

    start_iso = g.get("GameDateISO8601") or g.get("date_time_played") or f"{g.get('date_played', '')}T00:00:00Z"
    away_abbr = (g.get("visiting_team_code") or away_meta.get("teamAbbrev") or "AWAY").upper()
    home_abbr = (g.get("home_team_code") or home_meta.get("teamAbbrev") or "HOME").upper()

    return {
        "id": gid,
        "gameType": game_type,
        "gameState": game_state,
        "startTimeUTC": start_iso,
        "venue": {"default": g.get("venue_name") or ""},
        "tvBroadcasts": broadcasts,
        "awayTeam": {
            "id": _safe_int(away_id_str),
            "abbrev": away_abbr,
            "score": away_score,
            "name": {"default": g.get("visiting_team_name") or away_meta.get("teamName") or "Away"},
            "logo": away_meta.get("teamLogo") or sb.get("VisitorLogo") or "",
        },
        "homeTeam": {
            "id": _safe_int(home_id_str),
            "abbrev": home_abbr,
            "score": home_score,
            "name": {"default": g.get("home_team_name") or home_meta.get("teamName") or "Home"},
            "logo": home_meta.get("teamLogo") or sb.get("HomeLogo") or "",
        },
        "clock": {
            "timeRemaining": time_rem,
            "secondsRemaining": sec_rem,
            "running": game_state == "LIVE" and not in_intermission,
            "inIntermission": in_intermission,
        },
        "periodDescriptor": pdesc,
        "winProbability": _estimate_pwhl_win_prob(game_state, home_abbr, away_abbr, home_score, away_score),
    }


async def get_pwhl_schedule_for_date(client: httpx.AsyncClient, date_str: str) -> Dict[str, Any]:
    """
    Returns the same shape as NHL /schedule/{date}:
    {
      "date": date_str,
      "games": [...games on date_str...],
      "gameWeek": [7 day objects starting at date_str],
      "previousStartDate": YYYY-MM-DD,
      "nextStartDate": YYYY-MM-DD,
    }
    """
    try:
        base_dt = datetime.strptime(date_str, "%Y-%m-%d").date()
    except ValueError:
        base_dt = datetime.utcnow().date()
        date_str = base_dt.isoformat()

    tmap = await get_pwhl_teams_map(client)
    raw_games = await _get_season_schedule_raw(client)
    scorebar_map = await _get_scorebar_map(client)

    by_date: Dict[str, List[Dict[str, Any]]] = {}
    for g in raw_games:
        d = g.get("date_played")
        if not d:
            continue
        gid_str = str(g.get("game_id") or g.get("id") or "")
        norm = _normalize_schedule_game(g, tmap["by_id"], scorebar_map.get(gid_str))
        by_date.setdefault(d, []).append(norm)

    game_week = []
    for offset in range(7):
        d_obj = base_dt + timedelta(days=offset)
        d_iso = d_obj.isoformat()
        day_games = by_date.get(d_iso, [])
        game_week.append({
            "date": d_iso,
            "dayAbbrev": DAY_ABBREVS[d_obj.weekday()],
            "numberOfGames": len(day_games),
            "games": day_games,
        })

    return {
        "date": date_str,
        "games": by_date.get(date_str, []),
        "gameWeek": game_week,
        "previousStartDate": (base_dt - timedelta(days=7)).isoformat(),
        "nextStartDate": (base_dt + timedelta(days=7)).isoformat(),
    }


def _compute_splits_from_schedule(
    raw_games: List[Dict[str, Any]],
    teams_by_id: Dict[str, Dict[str, Any]],
) -> Dict[str, Dict[str, Any]]:
    """Compute home/road/L10 splits per team code from season schedule."""
    results_by_team: Dict[str, List[Tuple[str, str, bool]]] = {}  # code -> [(date, outcome W/L/OTL, is_home)]
    for g in raw_games:
        if str(g.get("final")) != "1":
            continue
        gtype = str(g.get("game_type") or "").lower()
        if "pre" in gtype or "playoff" in gtype:
            continue
        d = str(g.get("date_played") or "")
        hid = str(g.get("home_team") or "")
        aid = str(g.get("visiting_team") or "")
        h_code = (g.get("home_team_code") or teams_by_id.get(hid, {}).get("teamAbbrev") or "").upper()
        a_code = (g.get("visiting_team_code") or teams_by_id.get(aid, {}).get("teamAbbrev") or "").upper()
        if not h_code or not a_code:
            continue
        hg = _safe_int(g.get("home_goal_count"))
        ag = _safe_int(g.get("visiting_goal_count"))
        is_extra = str(g.get("overtime")) == "1" or str(g.get("shootout")) == "1"
        if hg > ag:
            h_res, a_res = "W", ("OTL" if is_extra else "L")
        elif ag > hg:
            a_res, h_res = "W", ("OTL" if is_extra else "L")
        else:
            continue
        results_by_team.setdefault(h_code, []).append((d, h_res, True))
        results_by_team.setdefault(a_code, []).append((d, a_res, False))

    splits: Dict[str, Dict[str, Any]] = {}
    for code, games in results_by_team.items():
        games.sort(key=lambda x: x[0])
        hw = hl = hotl = rw = rl = rotl = 0
        for _, res, is_home in games:
            if is_home:
                if res == "W": hw += 1
                elif res == "OTL": hotl += 1
                else: hl += 1
            else:
                if res == "W": rw += 1
                elif res == "OTL": rotl += 1
                else: rl += 1
        last10 = games[-10:]
        l10w = sum(1 for _, r, _ in last10 if r == "W")
        l10l = sum(1 for _, r, _ in last10 if r == "L")
        l10otl = sum(1 for _, r, _ in last10 if r == "OTL")
        splits[code] = {
            "homeWins": hw, "homeLosses": hl, "homeOtLosses": hotl,
            "roadWins": rw, "roadLosses": rl, "roadOtLosses": rotl,
            "l10Wins": l10w, "l10Losses": l10l, "l10OtLosses": l10otl,
        }
    return splits


async def get_pwhl_standings(client: httpx.AsyncClient) -> Dict[str, Any]:
    async def _fetch():
        tmap = await get_pwhl_teams_map(client)
        season_id = tmap["season_id"]
        data = await _ht_get(client, {
            "feed": "statviewfeed",
            "view": "teams",
            "groupTeamsBy": "division",
            "context": "overall",
            "site_id": "0",
            "season": season_id,
            "special": "false",
        })
        raw_sched = await _get_season_schedule_raw(client)
        splits = _compute_splits_from_schedule(raw_sched, tmap["by_id"])

        standings: List[Dict[str, Any]] = []
        sections = (data[0].get("sections", []) if isinstance(data, list) and data else []) or []

        for sec in sections:
            for entry in sec.get("data", []) or []:
                row = entry.get("row") or {}
                prop = entry.get("prop") or {}
                code = str(row.get("team_code") or "").upper()
                tid = str((prop.get("team_code") or {}).get("teamLink") or "")
                meta = tmap["by_code"].get(code) or tmap["by_id"].get(tid) or {}

                gp = _safe_int(row.get("games_played"))
                reg_w = _safe_int(row.get("regulation_wins"))
                ot_w = _safe_int(row.get("non_reg_wins"))
                ot_l = _safe_int(row.get("non_reg_losses"))
                losses = _safe_int(row.get("losses"))
                pts = _safe_int(row.get("points"))
                gf = _safe_int(row.get("goals_for"))
                ga = _safe_int(row.get("goals_against"))
                pctg = _safe_float(row.get("percentage"), (pts / (gp * 3.0)) if gp > 0 else 0.0)
                if code:
                    _pwhl_standings_pctg[code] = pctg

                streak_raw = str(row.get("streak_wl") or "").strip()
                streak_match = re.match(r"(\d+)\s*([A-Za-z]+)", streak_raw)
                streak_count = int(streak_match.group(1)) if streak_match else 0
                streak_code = streak_match.group(2).upper() if streak_match else ""

                conf_name = meta.get("conference") or "PWHL"
                conf_short = "Eastern" if "east" in conf_name.lower() else ("Western" if "west" in conf_name.lower() else conf_name)
                conf_abbrev = "E" if conf_short == "Eastern" else ("W" if conf_short == "Western" else "PWHL")
                sp = splits.get(code, {})

                standings.append({
                    "seasonId": _safe_int(season_id),
                    "teamAbbrev": {"default": code},
                    "teamName": {"default": row.get("name") or meta.get("teamName") or code},
                    "teamCommonName": {"default": meta.get("nickname") or row.get("name") or code},
                    "teamLogo": meta.get("teamLogo") or f"https://assets.leaguestat.com/pwhl/logos/{tid}.png",
                    "conferenceName": conf_short,
                    "conferenceAbbrev": conf_abbrev,
                    "divisionName": conf_short,
                    "divisionAbbrev": conf_abbrev,
                    "gamesPlayed": gp,
                    "wins": reg_w + ot_w,
                    "regulationWins": reg_w,
                    "otWins": ot_w,
                    "losses": losses,
                    "otLosses": ot_l,
                    "points": pts,
                    "pointPctg": pctg,
                    "goalFor": gf,
                    "goalAgainst": ga,
                    "goalDifferential": gf - ga,
                    "streakCode": streak_code,
                    "streakCount": streak_count,
                    "homeWins": sp.get("homeWins", 0),
                    "homeLosses": sp.get("homeLosses", 0),
                    "homeOtLosses": sp.get("homeOtLosses", 0),
                    "roadWins": sp.get("roadWins", 0),
                    "roadLosses": sp.get("roadLosses", 0),
                    "roadOtLosses": sp.get("roadOtLosses", 0),
                    "l10Wins": sp.get("l10Wins", 0),
                    "l10Losses": sp.get("l10Losses", 0),
                    "l10OtLosses": sp.get("l10OtLosses", 0),
                    "conferenceSequence": _safe_int(row.get("rank"), 99),
                    "divisionSequence": _safe_int(row.get("rank"), 99),
                    "leagueSequence": _safe_int(row.get("overall_rank"), 99),
                    "wildcardSequence": 0,
                    "clinchIndicator": row.get("clinched") or "",
                    "_rawRow": row,
                })

        standings.sort(key=lambda x: (-x["points"], -x["regulationWins"], -x["goalDifferential"]))
        # Assign clean 1-based league & conference sequences if API didn't populate them
        conf_counters: Dict[str, int] = {}
        for idx, st in enumerate(standings):
            if st["leagueSequence"] >= 99:
                st["leagueSequence"] = idx + 1
            cn = st["conferenceName"]
            conf_counters[cn] = conf_counters.get(cn, 0) + 1
            if st["conferenceSequence"] >= 99:
                st["conferenceSequence"] = conf_counters[cn]
                st["divisionSequence"] = conf_counters[cn]
        return {"standings": standings, "seasonId": season_id}

    return await cache.get_or_set("pwhl:standings_now", _fetch, ttl=120)


async def get_pwhl_roster(client: httpx.AsyncClient, team_abbr: str) -> Dict[str, Any]:
    code = team_abbr.upper()
    async def _fetch():
        tmap = await get_pwhl_teams_map(client)
        meta = tmap["by_code"].get(code)
        if not meta:
            raise KeyError(f"Unknown PWHL team: {code}")
        data = await _ht_get(client, {
            "feed": "modulekit",
            "view": "roster",
            "season_id": tmap["season_id"],
            "team_id": str(meta["id"]),
        })
        raw_players = data.get("SiteKit", {}).get("Roster", []) or []
        grouped: Dict[str, List[Dict[str, Any]]] = {"forwards": [], "defensemen": [], "goalies": []}
        for p in raw_players:
            if not isinstance(p, dict):
                continue
            pid = _safe_int(p.get("player_id") or p.get("id"))
            if not pid:
                continue
            pos_raw = p.get("position") or ""
            group = _map_position_group(pos_raw)
            jersey = _safe_int(p.get("tp_jersey_number"), 0)
            grouped[group].append({
                "id": pid,
                "headshot": p.get("player_image") or f"https://assets.leaguestat.com/pwhl/240x240/{pid}.jpg",
                "firstName": {"default": p.get("first_name") or ""},
                "lastName": {"default": p.get("last_name") or ""},
                "sweaterNumber": jersey if jersey > 0 else None,
                "positionCode": _normalize_pos_code(pos_raw),
                "shootsCatches": p.get("shoots") or "",
                "height": p.get("height") or "",
                "birthDate": p.get("birthdate") or "",
                "birthCity": {"default": p.get("birthtown") or p.get("hometown") or ""},
                "birthCountry": p.get("birthcntry") or p.get("homecntry") or "",
            })
        for k in grouped:
            grouped[k].sort(key=lambda x: (x["sweaterNumber"] or 999, x["lastName"]["default"]))
        return grouped

    return await cache.get_or_set(f"pwhl:roster:{code}", _fetch, ttl=3600)


async def get_pwhl_player(client: httpx.AsyncClient, player_id: str) -> Dict[str, Any]:
    pid = str(player_id)
    async def _fetch():
        prof_data = await _ht_get(client, {
            "feed": "modulekit",
            "view": "player",
            "category": "profile",
            "player_id": pid,
        })
        stats_data = await _ht_get(client, {
            "feed": "modulekit",
            "view": "player",
            "category": "seasonstats",
            "player_id": pid,
        })
        prof = prof_data.get("SiteKit", {}).get("Player") or {}
        if not prof:
            raise KeyError(f"PWHL player {pid} not found")
        seasons_reg = (stats_data.get("SiteKit", {}).get("Player") or {}).get("regular", []) or []
        cur = seasons_reg[0] if seasons_reg else {}
        pos_code = _normalize_pos_code(prof.get("position") or "")
        is_goalie = pos_code == "G"

        # Build NHL-compatible player landing shape for PlayerProfileModal
        featured_reg = {
            "gamesPlayed": _safe_int(cur.get("games_played")),
            "goals": _safe_int(cur.get("goals")),
            "assists": _safe_int(cur.get("assists")),
            "points": _safe_int(cur.get("points")),
            "plusMinus": _safe_int(cur.get("plus_minus")),
            "pim": _safe_int(cur.get("penalty_minutes")),
            "shots": _safe_int(cur.get("shots")),
            "shootingPctg": _safe_float(cur.get("shooting_percentage")) / 100.0,
            "powerPlayGoals": _safe_int(cur.get("power_play_goals")),
            "shorthandedGoals": _safe_int(cur.get("short_handed_goals")),
            "gameWinningGoals": _safe_int(cur.get("game_winning_goals")),
        }
        if is_goalie:
            featured_reg.update({
                "wins": _safe_int(cur.get("wins")),
                "losses": _safe_int(cur.get("losses")),
                "otLosses": _safe_int(cur.get("ot_losses")),
                "goalsAgainstAvg": _safe_float(cur.get("goals_against_average")),
                "savePctg": _safe_float(cur.get("save_percentage")),
                "shutouts": _safe_int(cur.get("shutouts")),
            })

        season_totals = []
        for s in seasons_reg:
            season_totals.append({
                "season": s.get("season_name") or s.get("shortname") or "",
                "leagueAbbrev": "PWHL",
                "teamName": {"default": s.get("team_name") or ""},
                "gameTypeId": 2,
                "gamesPlayed": _safe_int(s.get("games_played")),
                "goals": _safe_int(s.get("goals")),
                "assists": _safe_int(s.get("assists")),
                "points": _safe_int(s.get("points")),
                "plusMinus": _safe_int(s.get("plus_minus")),
                "pim": _safe_int(s.get("penalty_minutes")),
                "wins": _safe_int(s.get("wins")),
                "losses": _safe_int(s.get("losses")),
                "goalsAgainstAvg": _safe_float(s.get("goals_against_average")),
                "savePctg": _safe_float(s.get("save_percentage")),
            })

        team_code = str(prof.get("most_recent_team_code") or "").upper()
        tid = str(prof.get("most_recent_team_id") or "")
        return {
            "playerId": _safe_int(pid),
            "firstName": {"default": prof.get("first_name") or ""},
            "lastName": {"default": prof.get("last_name") or ""},
            "sweaterNumber": _safe_int(prof.get("jersey_number"), 0) or None,
            "position": pos_code,
            "headshot": f"https://assets.leaguestat.com/pwhl/240x240/{pid}.jpg",
            "currentTeamAbbrev": team_code,
            "fullTeamName": {"default": prof.get("most_recent_team_name") or team_code},
            "teamLogo": f"https://assets.leaguestat.com/pwhl/logos/{tid}.png" if tid else "",
            "shootsCatches": prof.get("shoots") or prof.get("catches") or "",
            "birthDate": prof.get("birthdate") or "",
            "heightInInches": None,
            "heightDisplay": prof.get("height") or "",
            "featuredStats": {
                "season": cur.get("season_name") or "2026-27",
                "regularSeason": {"subSeason": featured_reg},
            },
            "seasonTotals": season_totals,
        }

    return await cache.get_or_set(f"pwhl:player:{pid}", _fetch, ttl=3600)


async def get_pwhl_game_payload(
    client: httpx.AsyncClient,
    game_id: str,
    xg_model: Any = None,
) -> Dict[str, Any]:
    """
    Fetches HockeyTech gameSummary + gameCenterPlayByPlay and normalizes into:
    {
      shots, playByPlay, winProbability, gameState, clock,
      periodDescriptor, timeouts, powerPlay, shootout, boxscore
    }
    """
    gid = str(game_id)
    gs = await _ht_get(client, {
        "feed": "statviewfeed",
        "view": "gameSummary",
        "game_id": gid,
        "site_id": "0",
    })
    pbp_raw = await _ht_get(client, {
        "feed": "statviewfeed",
        "view": "gameCenterPlayByPlay",
        "game_id": gid,
        "site_id": "0",
    })
    if not isinstance(pbp_raw, list):
        pbp_raw = []

    details = gs.get("details") or {}
    home_raw = gs.get("homeTeam") or {}
    away_raw = gs.get("visitingTeam") or {}
    home_info = home_raw.get("info") or {}
    away_info = away_raw.get("info") or {}
    home_stats = home_raw.get("stats") or {}
    away_stats = away_raw.get("stats") or {}

    home_id = _safe_int(home_info.get("id"))
    away_id = _safe_int(away_info.get("id"))
    home_abbr = str(home_info.get("abbreviation") or "HOME").upper()
    away_abbr = str(away_info.get("abbreviation") or "AWAY").upper()

    is_final = str(details.get("final")) == "1" or "final" in str(details.get("status", "")).lower()
    is_started = str(details.get("started")) == "1"
    game_state = "FINAL" if is_final else ("LIVE" if is_started else "FUT")

    # Overlay live scorebar clock if game is live
    scorebar_map = await _get_scorebar_map(client)
    sb = scorebar_map.get(gid) or {}
    time_rem, sec_rem = _format_clock_mmss(sb.get("GameClock") or ("00:00" if is_final else "20:00"))
    in_intermission = str(sb.get("Intermission") or "0") == "1"
    periods = gs.get("periods") or []
    last_period_num = len(periods) if periods else _safe_int(sb.get("Period"), 1)
    has_so = bool(gs.get("hasShootout"))
    pdesc = _map_period_descriptor(last_period_num, overtime=(last_period_num == 4 and not has_so), shootout=has_so)

    # Parse shots & play-by-play
    shots: List[Dict[str, Any]] = []
    play_by_play: List[Dict[str, Any]] = []
    prev_shot_time: Optional[int] = None
    prev_shot_team: Optional[int] = None
    prev_shot_y: Optional[float] = None

    for idx, ev in enumerate(pbp_raw):
        ev_type = str(ev.get("event") or "").lower()
        d = ev.get("details") or {}
        p_obj = d.get("period") or {}
        p_num = _safe_int(p_obj.get("id") or p_obj.get("shortName"), 1)
        p_label = p_obj.get("shortName") or str(p_num)
        t_str = str(d.get("time") or "0:00")
        t_secs = _parse_time_to_seconds(t_str)
        rem_secs = max(0, (300 if p_num == 4 else 1200) - t_secs)
        t_rem = f"{rem_secs // 60:02d}:{rem_secs % 60:02d}"

        if ev_type in ("shot", "goal"):
            is_goal = 1 if (ev_type == "goal" or d.get("isGoal") is True) else 0
            if ev_type == "goal":
                shooter = d.get("scoredBy") or {}
                team_id = _safe_int((d.get("team") or {}).get("id"))
                team_abbr = str((d.get("team") or {}).get("abbreviation") or (home_abbr if team_id == home_id else away_abbr)).upper()
                props = d.get("properties") or {}
                is_pp = str(props.get("isPowerPlay")) == "1"
                is_sh = str(props.get("isShortHanded")) == "1"
            else:
                shooter = d.get("shooter") or {}
                team_id = _safe_int(d.get("shooterTeamId"))
                team_abbr = home_abbr if team_id == home_id else away_abbr
                is_pp = False
                is_sh = False

            nx, ny = _ht_coords_to_nhl(d.get("xLocation"), d.get("yLocation"))
            if nx is not None and ny is not None:
                # Distance to the nearer net (x = +89 or -89)
                target_x = 89.0 if nx >= 0 else -89.0
                dx = target_x - nx
                dy = ny
                distance = round(math.hypot(dx, dy), 2)
                angle = round(math.degrees(math.atan2(abs(dy), max(abs(dx), 0.1))), 2)

                is_rebound = 1 if (
                    prev_shot_team == team_id and prev_shot_time is not None and 0 <= (t_secs - prev_shot_time) <= 3
                ) else 0
                is_rush = 1 if (
                    prev_shot_time is not None and 0 <= (t_secs - prev_shot_time) <= 4 and abs(nx) < 55
                ) else 0
                crossed_royal_road = 1 if (
                    prev_shot_team == team_id and prev_shot_y is not None and (prev_shot_y * ny < 0) and 0 <= (t_secs - prev_shot_time) <= 3
                ) else 0

                raw_st = str(d.get("shotType") or "wrist").lower()
                shot_type = raw_st if raw_st in SHOT_TYPE_CATEGORIES else "wrist"

                shots.append({
                    "event_id": f"pwhl-{gid}-{idx}",
                    "period": p_num,
                    "time_in_period": t_str,
                    "raw_x": nx,
                    "raw_y": ny,
                    "xg": 0.08,  # overwritten by xg_model below
                    "is_goal": is_goal,
                    "is_sog": 1,
                    "event_type": "goal" if is_goal else "shot-on-goal",
                    "team_id": team_id,
                    "distance": distance,
                    "angle": angle,
                    "is_rebound": is_rebound,
                    "is_rush": is_rush,
                    "crossed_royal_road": crossed_royal_road,
                    "is_5v5": 0 if (is_pp or is_sh) else 1,
                    "shot_type": shot_type,
                })
                prev_shot_time = t_secs
                prev_shot_team = team_id
                prev_shot_y = ny

            shooter_name = f"{shooter.get('firstName', '')} {shooter.get('lastName', '')}".strip() or "Player"
            if is_goal:
                assists = [
                    f"{a.get('firstName', '')} {a.get('lastName', '')}".strip()
                    for a in (d.get("assists") or [])
                ]
                subtext = f"Assists: {', '.join(assists)}" if assists else "Unassisted"
                if is_pp:
                    subtext = f"PPG · {subtext}"
                elif is_sh:
                    subtext = f"SHG (Jailbreak) · {subtext}"
                play_by_play.append({
                    "id": f"pwhl-{gid}-{idx}",
                    "sortOrder": idx,
                    "type": "goal",
                    "category": "goal",
                    "isKeyEvent": True,
                    "period": p_num,
                    "periodType": "OT" if p_num == 4 else "REG",
                    "periodLabel": f"P{p_num}" if p_num <= 3 else "OT",
                    "timeInPeriod": t_str,
                    "timeRemaining": t_rem,
                    "teamId": team_id,
                    "teamAbbr": team_abbr,
                    "headline": f"GOAL — {shooter_name} scores",
                    "subtext": subtext,
                    "playerName": shooter_name,
                    "playerHeadshot": shooter.get("playerImageURL"),
                })
            else:
                goalie = d.get("goalie") or {}
                goalie_name = f"{goalie.get('firstName', '')} {goalie.get('lastName', '')}".strip()
                headline = f"{shooter_name} shot saved by {goalie_name}" if goalie_name else f"{shooter_name} shot on goal"
                play_by_play.append({
                    "id": f"pwhl-{gid}-{idx}",
                    "sortOrder": idx,
                    "type": "shot-on-goal",
                    "category": "shot",
                    "isKeyEvent": False,
                    "period": p_num,
                    "periodType": "OT" if p_num == 4 else "REG",
                    "periodLabel": f"P{p_num}" if p_num <= 3 else "OT",
                    "timeInPeriod": t_str,
                    "timeRemaining": t_rem,
                    "teamId": team_id,
                    "teamAbbr": team_abbr,
                    "headline": headline,
                    "subtext": d.get("shotQuality") or "",
                    "playerName": shooter_name,
                    "playerHeadshot": shooter.get("playerImageURL"),
                })

        elif ev_type == "penalty":
            taken = d.get("takenBy") or {}
            t_info = d.get("againstTeam") or {}
            team_id = _safe_int(t_info.get("id"))
            team_abbr = str(t_info.get("abbreviation") or (home_abbr if team_id == home_id else away_abbr)).upper()
            pname = f"{taken.get('firstName', '')} {taken.get('lastName', '')}".strip() or "Bench"
            mins = _safe_int(d.get("minutes"), 2)
            desc = d.get("description") or "Penalty"
            play_by_play.append({
                "id": f"pwhl-{gid}-{idx}",
                "sortOrder": idx,
                "type": "penalty",
                "category": "penalty",
                "isKeyEvent": True,
                "period": p_num,
                "periodType": "OT" if p_num == 4 else "REG",
                "periodLabel": f"P{p_num}" if p_num <= 3 else "OT",
                "timeInPeriod": t_str,
                "timeRemaining": t_rem,
                "teamId": team_id,
                "teamAbbr": team_abbr,
                "headline": f"PENALTY — {pname} ({mins} min, {desc})",
                "subtext": team_abbr,
                "playerName": pname,
                "playerHeadshot": taken.get("playerImageURL"),
            })

        elif ev_type == "hit":
            player = d.get("player") or {}
            on_player = d.get("onPlayer") or {}
            team_id = _safe_int(d.get("teamId"))
            team_abbr = home_abbr if team_id == home_id else away_abbr
            hitter = f"{player.get('firstName', '')} {player.get('lastName', '')}".strip() or "Player"
            hittee = f"{on_player.get('firstName', '')} {on_player.get('lastName', '')}".strip()
            play_by_play.append({
                "id": f"pwhl-{gid}-{idx}",
                "sortOrder": idx,
                "type": "hit",
                "category": "hit",
                "isKeyEvent": False,
                "period": p_num,
                "periodType": "OT" if p_num == 4 else "REG",
                "periodLabel": f"P{p_num}" if p_num <= 3 else "OT",
                "timeInPeriod": t_str,
                "timeRemaining": t_rem,
                "teamId": team_id,
                "teamAbbr": team_abbr,
                "headline": f"{hitter} hit {hittee}" if hittee else f"{hitter} delivered a hit",
                "subtext": "",
                "playerName": hitter,
                "playerHeadshot": player.get("playerImageURL"),
            })

        elif ev_type == "faceoff":
            hp = d.get("homePlayer") or {}
            vp = d.get("visitingPlayer") or {}
            home_won = str(d.get("homeWin")) == "1"
            winner = hp if home_won else vp
            loser = vp if home_won else hp
            team_id = home_id if home_won else away_id
            team_abbr = home_abbr if home_won else away_abbr
            w_name = f"{winner.get('firstName', '')} {winner.get('lastName', '')}".strip() or "Player"
            l_name = f"{loser.get('firstName', '')} {loser.get('lastName', '')}".strip()
            play_by_play.append({
                "id": f"pwhl-{gid}-{idx}",
                "sortOrder": idx,
                "type": "faceoff",
                "category": "faceoff",
                "isKeyEvent": False,
                "period": p_num,
                "periodType": "OT" if p_num == 4 else "REG",
                "periodLabel": f"P{p_num}" if p_num <= 3 else "OT",
                "timeInPeriod": t_str,
                "timeRemaining": t_rem,
                "teamId": team_id,
                "teamAbbr": team_abbr,
                "headline": f"{w_name} won faceoff vs {l_name}" if l_name else f"{w_name} won faceoff",
                "subtext": "",
                "playerName": w_name,
                "playerHeadshot": winner.get("playerImageURL"),
            })

    # Score shots with shared xG model
    if shots and xg_model is not None:
        try:
            df_features = pd.DataFrame(shots)
            features = ["distance", "angle", "is_rebound", "is_rush", "crossed_royal_road", "is_5v5", "shot_type"]
            X = df_features[features].copy()
            X["shot_type"] = (
                X["shot_type"]
                .fillna("unknown")
                .str.lower()
                .apply(lambda x: x if x in SHOT_TYPE_CATEGORIES else "unknown")
                .astype(pd.CategoricalDtype(categories=SHOT_TYPE_CATEGORIES, ordered=False))
            )
            probs = xg_model.predict_proba(X)[:, 1]
            for i, prob in enumerate(probs):
                shots[i]["xg"] = round(float(prob), 4)
        except Exception as e:
            print(f"[PWHL xG] fallback due to error: {e}")

    # Win probability estimate from score + xG differential (or standings for FUT)
    home_goals = _safe_int(home_stats.get("goals"))
    away_goals = _safe_int(away_stats.get("goals"))
    if game_state == "FINAL":
        home_prob = 100.0 if home_goals > away_goals else (0.0 if away_goals > home_goals else 50.0)
    elif game_state == "FUT":
        wp_est = _estimate_pwhl_win_prob("FUT", home_abbr, away_abbr, 0, 0)
        home_prob = wp_est["homeProb"]
    else:
        home_xg = sum(s["xg"] for s in shots if s.get("team_id") == home_id)
        away_xg = sum(s["xg"] for s in shots if s.get("team_id") == away_id)
        score_diff = (home_goals - away_goals) * 0.9 + (home_xg - away_xg) * 0.35
        home_prob = round(min(99.5, max(0.5, 100.0 / (1.0 + math.exp(-(0.14 + score_diff))))), 1)

    # Active penalty box & power play simulation (with PWHL Jailbreak rule!)
    period_len = 300 if (pdesc.get("periodType") == "OT" and pdesc.get("number") == 4) else 1200
    curr_p = pdesc.get("number", 1)
    curr_time_sec = period_len if in_intermission else max(0, period_len - sec_rem)
    curr_abs_sec = max(0, (max(1, curr_p) - 1) * 1200 + curr_time_sec)

    tracked_pens: List[Dict[str, Any]] = []
    misconducts_list: List[Dict[str, Any]] = []
    if game_state in ("LIVE", "FINAL"):
        for idx, ev in enumerate(pbp_raw):
            ev_type = str(ev.get("event") or "").lower()
            d = ev.get("details") or {}
            p_obj = d.get("period") or {}
            p_num = _safe_int(p_obj.get("id") or p_obj.get("shortName"), 1)
            t_str = str(d.get("time") or "0:00")
            p_abs = max(0, (max(1, p_num) - 1) * 1200 + _parse_time_to_seconds(t_str))

            if ev_type == "penalty":
                taken = d.get("takenBy") or {}
                t_info = d.get("againstTeam") or {}
                team_id = _safe_int(t_info.get("id"))
                team_abbr = str(t_info.get("abbreviation") or (home_abbr if team_id == home_id else away_abbr)).upper()
                pname = f"{taken.get('firstName', '')} {taken.get('lastName', '')}".strip() or "Bench"
                mins = _safe_int(d.get("minutes"), 2)
                desc = str(d.get("description") or "Penalty")
                desc_l = desc.lower()
                if mins == 0 or "penalty shot" in desc_l:
                    continue
                is_ejection = "game misconduct" in desc_l or "match" in desc_l
                if is_ejection:
                    misconducts_list.append({
                        "eventId": f"pwhl-{gid}-{idx}",
                        "playerId": _safe_int(taken.get("id")),
                        "playerName": pname,
                        "sweaterNumber": _safe_int(taken.get("jerseyNumber"), 0) or None,
                        "positionCode": _normalize_pos_code(taken.get("position") or ""),
                        "headshot": taken.get("playerImageURL") or "",
                        "teamId": team_id,
                        "teamAbbr": team_abbr,
                        "infraction": desc,
                        "durationMinutes": mins or 10,
                        "category": "ejection",
                        "isEjection": True,
                        "period": p_num,
                        "timeInPeriod": t_str,
                    })
                    continue
                if game_state != "LIVE":
                    continue
                if mins >= 10 or "misconduct" in desc_l:
                    rem_m = max(0, mins * 60 - max(0, curr_abs_sec - p_abs))
                    if rem_m > 0:
                        misconducts_list.append({
                            "eventId": f"pwhl-{gid}-{idx}",
                            "playerId": _safe_int(taken.get("id")),
                            "playerName": pname,
                            "sweaterNumber": _safe_int(taken.get("jerseyNumber"), 0) or None,
                            "positionCode": _normalize_pos_code(taken.get("position") or ""),
                            "headshot": taken.get("playerImageURL") or "",
                            "teamId": team_id,
                            "teamAbbr": team_abbr,
                            "infraction": desc,
                            "durationMinutes": mins,
                            "category": "misconduct",
                            "isEjection": False,
                            "timeRemaining": f"{rem_m // 60:02d}:{rem_m % 60:02d}",
                            "secondsRemaining": rem_m,
                            "period": p_num,
                            "timeInPeriod": t_str,
                        })
                    continue
                is_major = mins == 5
                tracked_pens.append({
                    "eventId": f"pwhl-{gid}-{idx}",
                    "playerId": _safe_int(taken.get("id")),
                    "playerName": pname,
                    "sweaterNumber": _safe_int(taken.get("jerseyNumber"), 0) or None,
                    "positionCode": _normalize_pos_code(taken.get("position") or ""),
                    "headshot": taken.get("playerImageURL") or "",
                    "teamId": team_id,
                    "teamAbbr": team_abbr,
                    "infraction": desc,
                    "durationMinutes": mins,
                    "effectiveDurationSec": mins * 60,
                    "startAbsSec": p_abs,
                    "isMajor": is_major,
                    "isCoincidental": False,
                    "category": "major" if is_major else ("double-minor" if mins == 4 else "minor"),
                    "terminated": False,
                })
            elif ev_type == "goal" and game_state == "LIVE":
                scoring_team = _safe_int((d.get("team") or {}).get("id"))
                props = d.get("properties") or {}
                is_ppg = str(props.get("isPowerPlay")) == "1"
                is_shg = str(props.get("isShortHanded")) == "1"
                if is_ppg or is_shg:
                    # PPG cancels oldest minor on defending team; SHG (PWHL Jailbreak!) cancels oldest minor on scoring team!
                    target_team_match = (lambda tid: tid != scoring_team) if is_ppg else (lambda tid: tid == scoring_team)
                    for pen in tracked_pens:
                        if pen["terminated"] or pen["isMajor"] or not target_team_match(pen["teamId"]):
                            continue
                        elapsed_g = p_abs - pen["startAbsSec"]
                        if 0 <= elapsed_g < pen["effectiveDurationSec"]:
                            pen["terminated"] = True
                            break

    active_penalties: List[Dict[str, Any]] = []
    if game_state == "LIVE":
        for pen in tracked_pens:
            if pen["terminated"]:
                continue
            rem_s = max(0, pen["effectiveDurationSec"] - max(0, curr_abs_sec - pen["startAbsSec"]))
            if rem_s <= 0:
                continue
            active_penalties.append({
                "eventId": pen["eventId"],
                "playerId": pen["playerId"],
                "playerName": pen["playerName"],
                "sweaterNumber": pen["sweaterNumber"],
                "positionCode": pen["positionCode"],
                "headshot": pen["headshot"],
                "teamId": pen["teamId"],
                "teamAbbr": pen["teamAbbr"],
                "infraction": pen["infraction"],
                "durationMinutes": pen["durationMinutes"],
                "timeRemaining": f"{rem_s // 60:02d}:{rem_s % 60:02d}",
                "secondsRemaining": rem_s,
                "isMajor": pen["isMajor"],
                "isCoincidental": pen["isCoincidental"],
                "category": pen["category"],
            })
        active_penalties.sort(key=lambda x: x["secondsRemaining"])

    home_pen_count = sum(1 for p in active_penalties if p["teamId"] == home_id)
    away_pen_count = sum(1 for p in active_penalties if p["teamId"] == away_id)
    home_skaters = max(3, 5 - home_pen_count)
    away_skaters = max(3, 5 - away_pen_count)
    has_pp = home_skaters != away_skaters
    pp_abbr = home_abbr if home_skaters > away_skaters else (away_abbr if away_skaters > home_skaters else "")
    sh_abbr = away_abbr if home_skaters > away_skaters else (home_abbr if away_skaters > home_skaters else "")
    pp_id = home_id if home_skaters > away_skaters else (away_id if away_skaters > home_skaters else None)
    sh_id = away_id if home_skaters > away_skaters else (home_id if away_skaters > home_skaters else None)
    advantage = (
        f"{max(home_skaters, away_skaters)}-on-{min(home_skaters, away_skaters)}"
        if has_pp
        else ("4-on-4" if home_skaters == 4 else "5-on-5")
    )
    power_play_data = {
        "hasPowerPlay": has_pp,
        "ppTeamAbbr": pp_abbr,
        "ppTeamId": pp_id,
        "advantage": advantage,
        "shortHandedTeamAbbr": sh_abbr,
        "shortHandedTeamId": sh_id,
        "awaySkaters": away_skaters,
        "homeSkaters": home_skaters,
        "isFourOnFour": (home_skaters == 4 and away_skaters == 4),
        "clockRunning": game_state == "LIVE" and not in_intermission,
        "inIntermission": in_intermission,
        "penalty": active_penalties[0] if active_penalties else None,
        "penalties": active_penalties,
        "misconducts": misconducts_list,
    }

    # Parse Shootout attempts if present in gameSummary
    shootout_data = None
    so_raw = gs.get("shootoutDetails") or gs.get("shootout")
    if has_so or isinstance(so_raw, dict):
        so_away_att: List[Dict[str, Any]] = []
        so_home_att: List[Dict[str, Any]] = []
        so_away_g = 0
        so_home_g = 0
        if isinstance(so_raw, dict):
            for side_key, target_list, is_home_side in (
                ("visitingTeamShots", so_away_att, False),
                ("homeTeamShots", so_home_att, True),
            ):
                for r_idx, att in enumerate(so_raw.get(side_key) or []):
                    shooter = att.get("shooter") or {}
                    scored = bool(att.get("isGoal") or str(att.get("goal")) == "1")
                    if scored:
                        if is_home_side:
                            so_home_g += 1
                        else:
                            so_away_g += 1
                    target_list.append({
                        "eventId": f"pwhl-so-{gid}-{side_key}-{r_idx}",
                        "playerId": _safe_int(shooter.get("id")),
                        "playerName": f"{shooter.get('firstName', '')} {shooter.get('lastName', '')}".strip() or "Shooter",
                        "sweaterNumber": _safe_int(shooter.get("jerseyNumber"), 0) or None,
                        "headshot": shooter.get("playerImageURL") or "",
                        "result": "goal" if scored else "miss",
                        "round": r_idx + 1,
                    })
        shootout_data = {
            "isShootout": bool(has_so or so_away_att or so_home_att),
            "awayGoals": so_away_g,
            "homeGoals": so_home_g,
            "awayAttempts": so_away_att,
            "homeAttempts": so_home_att,
        }

    def _map_skaters(raw_list: List[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        fwds, defs = [], []
        for s in raw_list or []:
            info = s.get("info") or {}
            st = s.get("stats") or {}
            pos = _normalize_pos_code(info.get("position") or "F")
            entry = {
                "playerId": _safe_int(info.get("id")),
                "sweaterNumber": _safe_int(info.get("jerseyNumber")),
                "name": {"default": f"{info.get('firstName', '')} {info.get('lastName', '')}".strip()},
                "position": pos,
                "goals": _safe_int(st.get("goals")),
                "assists": _safe_int(st.get("assists")),
                "points": _safe_int(st.get("points")),
                "plusMinus": _safe_int(st.get("plusMinus")),
                "pim": _safe_int(st.get("penaltyMinutes")),
                "hits": _safe_int(st.get("hits")),
                "sog": _safe_int(st.get("shots")),
                "blockedShots": _safe_int(st.get("blockedShots")),
                "toi": st.get("toi") or "00:00",
                "headshot": info.get("playerImageURL"),
            }
            if pos == "D":
                defs.append(entry)
            else:
                fwds.append(entry)
        return fwds, defs

    def _map_goalies(raw_list: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        out = []
        for g_item in raw_list or []:
            info = g_item.get("info") or {}
            st = g_item.get("stats") or {}
            sa = _safe_int(st.get("shotsAgainst"))
            saves = _safe_int(st.get("saves"))
            ga = _safe_int(st.get("goalsAgainst"))
            out.append({
                "playerId": _safe_int(info.get("id")),
                "sweaterNumber": _safe_int(info.get("jerseyNumber")),
                "name": {"default": f"{info.get('firstName', '')} {info.get('lastName', '')}".strip()},
                "position": "G",
                "toi": st.get("timeOnIce") or "00:00",
                "saveShotsAgainst": f"{saves}/{sa}",
                "saves": saves,
                "shotsAgainst": sa,
                "goalsAgainst": ga,
                "savePctg": round(saves / sa, 3) if sa > 0 else 0.0,
                "starter": bool(g_item.get("starting")),
                "headshot": info.get("playerImageURL"),
            })
        return out

    h_fwds, h_defs = _map_skaters(home_raw.get("skaters"))
    a_fwds, a_defs = _map_skaters(away_raw.get("skaters"))

    boxscore = {
        "id": _safe_int(gid),
        "gameState": game_state,
        "homeTeam": {
            "id": home_id,
            "abbrev": home_abbr,
            "name": {"default": home_info.get("name") or home_abbr},
            "score": home_goals,
            "sog": _safe_int(home_stats.get("shots")),
            "logo": home_info.get("logo") or "",
        },
        "awayTeam": {
            "id": away_id,
            "abbrev": away_abbr,
            "name": {"default": away_info.get("name") or away_abbr},
            "score": away_goals,
            "sog": _safe_int(away_stats.get("shots")),
            "logo": away_info.get("logo") or "",
        },
        "clock": {
            "timeRemaining": time_rem,
            "secondsRemaining": sec_rem,
            "running": game_state == "LIVE" and not in_intermission,
            "inIntermission": in_intermission,
        },
        "periodDescriptor": pdesc,
        "playerByGameStats": {
            "homeTeam": {
                "forwards": h_fwds,
                "defense": h_defs,
                "goalies": _map_goalies(home_raw.get("goalies")),
            },
            "awayTeam": {
                "forwards": a_fwds,
                "defense": a_defs,
                "goalies": _map_goalies(away_raw.get("goalies")),
            },
        },
    }

    return {
        "shots": shots,
        "playByPlay": list(reversed(play_by_play)),
        "winProbability": {
            "homeProb": round(home_prob, 1),
            "awayProb": round(100.0 - home_prob, 1),
        },
        "gameState": game_state,
        "clock": boxscore["clock"],
        "periodDescriptor": pdesc,
        "timeouts": {"homeRemaining": 1, "awayRemaining": 1},
        "powerPlay": power_play_data,
        "shootout": shootout_data,
        "boxscore": boxscore,
    }


def _extract_coach_name(team_obj: Dict[str, Any]) -> Optional[str]:
    coaches = team_obj.get("coaches") or []
    if isinstance(coaches, list):
        for c in coaches:
            if not isinstance(c, dict):
                continue
            role = str(c.get("role") or c.get("position") or "").lower()
            name = f"{c.get('firstName', '')} {c.get('lastName', '')}".strip() or c.get("name")
            if name and ("head" in role or not role):
                return name
        for c in coaches:
            if isinstance(c, dict):
                name = f"{c.get('firstName', '')} {c.get('lastName', '')}".strip() or c.get("name")
                if name:
                    return name
    return None


async def get_pwhl_game_insights(client: httpx.AsyncClient, game_id: str) -> Dict[str, Any]:
    """
    Normalizes HockeyTech gameSummary + season schedule into the exact GameInsights DTO:
    linescore, teamStats, goalies, seasonSeries, threeStars, scoringSummary, coaches.
    """
    gid = str(game_id)

    async def _fetch():
        gs = await _ht_get(client, {
            "feed": "statviewfeed",
            "view": "gameSummary",
            "game_id": gid,
            "site_id": "0",
        })
        tmap = await get_pwhl_teams_map(client)
        raw_sched = await _get_season_schedule_raw(client)

        home_raw = gs.get("homeTeam") or {}
        away_raw = gs.get("visitingTeam") or {}
        home_info = home_raw.get("info") or {}
        away_info = away_raw.get("info") or {}
        home_stats = home_raw.get("stats") or {}
        away_stats = away_raw.get("stats") or {}

        home_abbr = str(home_info.get("abbreviation") or "HOME").upper()
        away_abbr = str(away_info.get("abbreviation") or "AWAY").upper()
        home_id = _safe_int(home_info.get("id"))
        away_id = _safe_int(away_info.get("id"))

        # 1. Linescore & Scoring Summary
        periods_raw = gs.get("periods") or []
        by_period = []
        scoring_summary = []
        running_away = 0
        running_home = 0

        for idx, per in enumerate(periods_raw):
            p_info = per.get("info") or {}
            p_stats = per.get("stats") or {}
            p_num = _safe_int(p_info.get("id") or (idx + 1), idx + 1)
            short_n = str(p_info.get("shortName") or "").upper()
            p_type = "SO" if "SO" in short_n else ("OT" if ("OT" in short_n or p_num >= 4) else "REG")

            a_g = _safe_int(p_stats.get("visitingGoals"))
            h_g = _safe_int(p_stats.get("homeGoals"))
            a_s = _safe_int(p_stats.get("visitingShots"))
            h_s = _safe_int(p_stats.get("homeShots"))

            by_period.append({
                "period": p_num,
                "periodType": p_type,
                "awayGoals": a_g,
                "homeGoals": h_g,
                "awaySog": a_s,
                "homeSog": h_s,
            })

            goals_list = []
            for g in per.get("goals") or []:
                scorer_obj = g.get("scoredBy") or {}
                team_obj = g.get("team") or {}
                g_abbr = str(team_obj.get("abbreviation") or "").upper()
                g_tid = _safe_int(team_obj.get("id"))
                if not g_abbr:
                    g_abbr = home_abbr if g_tid == home_id else away_abbr
                if g_abbr == home_abbr:
                    running_home += 1
                else:
                    running_away += 1

                props = g.get("properties") or {}
                strength = "ev"
                if str(props.get("isPowerPlay")) == "1":
                    strength = "pp"
                elif str(props.get("isShortHanded")) == "1":
                    strength = "sh"
                elif str(props.get("isEmptyNet")) == "1":
                    strength = "en"

                assists = [
                    f"{a.get('firstName', '')} {a.get('lastName', '')}".strip()
                    for a in (g.get("assists") or [])
                    if isinstance(a, dict)
                ]
                goals_list.append({
                    "playerId": _safe_int(scorer_obj.get("id")),
                    "scorer": f"{scorer_obj.get('firstName', '')} {scorer_obj.get('lastName', '')}".strip() or "Goal",
                    "headshot": scorer_obj.get("playerImageURL"),
                    "teamAbbr": g_abbr,
                    "timeInPeriod": g.get("time") or "",
                    "strength": strength,
                    "goalsToDate": None,
                    "assists": [a for a in assists if a],
                    "awayScore": running_away,
                    "homeScore": running_home,
                })
            scoring_summary.append({
                "period": p_num,
                "periodType": p_type,
                "goals": goals_list,
            })

        linescore = {
            "byPeriod": by_period,
            "totals": {
                "awayGoals": _safe_int(away_stats.get("goals")),
                "homeGoals": _safe_int(home_stats.get("goals")),
                "awaySog": _safe_int(away_stats.get("shots")),
                "homeSog": _safe_int(home_stats.get("shots")),
            },
        }

        # 2. Team comparison stats
        def _pp_str(st: Dict[str, Any]) -> str:
            ppg = _safe_int(st.get("powerPlayGoals"))
            ppo = _safe_int(st.get("powerPlayOpportunities"))
            return f"{ppg}/{ppo}"

        a_hits = sum(_safe_int((s.get("stats") or {}).get("hits")) for s in (away_raw.get("skaters") or []))
        h_hits = sum(_safe_int((s.get("stats") or {}).get("hits")) for s in (home_raw.get("skaters") or []))
        a_blk = sum(_safe_int((s.get("stats") or {}).get("blockedShots")) for s in (away_raw.get("skaters") or []))
        h_blk = sum(_safe_int((s.get("stats") or {}).get("blockedShots")) for s in (home_raw.get("skaters") or []))
        a_fow = sum(_safe_int((s.get("stats") or {}).get("faceoffWins")) for s in (away_raw.get("skaters") or []))
        h_fow = sum(_safe_int((s.get("stats") or {}).get("faceoffWins")) for s in (home_raw.get("skaters") or []))
        fo_total = a_fow + h_fow

        team_stats: Dict[str, Any] = {
            "sog": {"away": _safe_int(away_stats.get("shots")), "home": _safe_int(home_stats.get("shots"))},
            "powerPlay": {"away": _pp_str(away_stats), "home": _pp_str(home_stats)},
            "pim": {"away": _safe_int(away_stats.get("penaltyMinutes")), "home": _safe_int(home_stats.get("penaltyMinutes"))},
        }
        if fo_total > 0:
            team_stats["faceoffWinningPctg"] = {
                "away": round(a_fow / fo_total, 4),
                "home": round(h_fow / fo_total, 4),
            }
        if a_hits > 0 or h_hits > 0:
            team_stats["hits"] = {"away": a_hits, "home": h_hits}
        if a_blk > 0 or h_blk > 0:
            team_stats["blockedShots"] = {"away": a_blk, "home": h_blk}

        # 3. Goalies
        def _extract_goalies(raw_list: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
            out = []
            for g_item in raw_list or []:
                info = g_item.get("info") or {}
                st = g_item.get("stats") or {}
                sa = _safe_int(st.get("shotsAgainst"))
                saves = _safe_int(st.get("saves"))
                ga = _safe_int(st.get("goalsAgainst"))
                toi = st.get("timeOnIce") or "00:00"
                out.append({
                    "playerId": _safe_int(info.get("id")),
                    "name": f"{info.get('firstName', '')} {info.get('lastName', '')}".strip() or "Goalie",
                    "sweaterNumber": _safe_int(info.get("jerseyNumber"), 0) or None,
                    "headshot": info.get("playerImageURL") or "",
                    "toi": toi,
                    "saves": saves,
                    "shotsAgainst": sa,
                    "goalsAgainst": ga,
                    "savePctg": round(saves / sa, 3) if sa > 0 else None,
                    "starter": bool(g_item.get("starting")),
                    "decision": st.get("decision") or None,
                })
            played = [g for g in out if g["toi"] != "00:00" or g["starter"] or g["shotsAgainst"] > 0]
            return played or out[:1]

        goalies = {
            "away": _extract_goalies(away_raw.get("goalies") or []),
            "home": _extract_goalies(home_raw.get("goalies") or []),
        }

        # 4. Season series from season schedule
        ss_games = []
        away_wins = 0
        home_wins = 0
        for sg in raw_sched:
            sg_hid = str(sg.get("home_team") or "")
            sg_aid = str(sg.get("visiting_team") or "")
            sg_h = (sg.get("home_team_code") or tmap["by_id"].get(sg_hid, {}).get("teamAbbrev") or "").upper()
            sg_a = (sg.get("visiting_team_code") or tmap["by_id"].get(sg_aid, {}).get("teamAbbrev") or "").upper()
            if {sg_h, sg_a} != {home_abbr, away_abbr}:
                continue
            st_code = _map_game_status(sg.get("status"), sg.get("started"), sg.get("final"), sg.get("game_status") or "")
            hs = _safe_int(sg.get("home_goal_count"))
            as_ = _safe_int(sg.get("visiting_goal_count"))
            if st_code == "FINAL":
                winner = sg_h if hs > as_ else (sg_a if as_ > hs else "")
                if winner == home_abbr:
                    home_wins += 1
                elif winner == away_abbr:
                    away_wins += 1
            ss_games.append({
                "id": _safe_int(sg.get("game_id") or sg.get("id")),
                "date": sg.get("date_played"),
                "gameState": st_code,
                "awayAbbr": sg_a,
                "homeAbbr": sg_h,
                "awayScore": as_ if st_code != "FUT" else None,
                "homeScore": hs if st_code != "FUT" else None,
            })

        season_series = {
            "awayWins": away_wins,
            "homeWins": home_wins,
            "games": ss_games,
        }

        # 5. Three Stars
        stars_raw = gs.get("mostValuablePlayers") or gs.get("threeStars") or gs.get("stars") or []
        three_stars = []
        for idx, st_item in enumerate(stars_raw[:3]):
            if not isinstance(st_item, dict):
                continue
            pinfo = st_item.get("player") or st_item.get("info") or st_item
            tinfo = st_item.get("team") or {}
            pstats = st_item.get("stats") or st_item
            tid = _safe_int(tinfo.get("id") or st_item.get("teamId"))
            t_ab = str(tinfo.get("abbreviation") or (home_abbr if tid == home_id else away_abbr)).upper()
            pos = _normalize_pos_code(pinfo.get("position") or "")
            sa = _safe_int(pstats.get("shotsAgainst"))
            sv = _safe_int(pstats.get("saves"))
            three_stars.append({
                "star": idx + 1,
                "playerId": _safe_int(pinfo.get("id")),
                "name": f"{pinfo.get('firstName', '')} {pinfo.get('lastName', '')}".strip() or pinfo.get("name") or "",
                "teamAbbr": t_ab,
                "position": pos,
                "sweaterNo": _safe_int(pinfo.get("jerseyNumber"), 0) or None,
                "headshot": pinfo.get("playerImageURL"),
                "goals": _safe_int(pstats.get("goals")) if pos != "G" else None,
                "assists": _safe_int(pstats.get("assists")) if pos != "G" else None,
                "points": _safe_int(pstats.get("points")) if pos != "G" else None,
                "savePctg": round(sv / sa, 3) if (pos == "G" and sa > 0) else None,
                "goalsAgainstAverage": None,
            })

        return {
            "gameId": gid,
            "linescore": linescore,
            "teamStats": team_stats,
            "goalies": goalies,
            "seasonSeries": season_series,
            "threeStars": three_stars,
            "scoringSummary": scoring_summary,
            "coaches": {
                "away": _extract_coach_name(away_raw),
                "home": _extract_coach_name(home_raw),
            },
        }

    return await cache.get_or_set(f"pwhl:insights:{gid}", _fetch, ttl=20)


async def get_pwhl_team_rankings(client: httpx.AsyncClient) -> Dict[str, Any]:
    """
    Computes PWHL league-wide team stats & 1-N rankings (PP%, PK%, GF/GP, GA/GP, FO%)
    from HockeyTech standings/team-stats rows.
    """
    async def _fetch():
        st_data = await get_pwhl_standings(client)
        st_items = st_data.get("standings", [])
        season_id = st_data.get("seasonId")

        entries = []
        for s in st_items:
            abbr = (s.get("teamAbbrev") or {}).get("default")
            if not abbr:
                continue
            row = s.get("_rawRow") or {}
            gp = max(1, _safe_int(s.get("gamesPlayed"), 0))
            gf = _safe_int(s.get("goalFor"), 0)
            ga = _safe_int(s.get("goalAgainst"), 0)

            pp_pct = _safe_float(row.get("power_play_percentage"), -1.0)
            if pp_pct < 0:
                ppg = _safe_int(row.get("power_play_goals"), 0)
                ppo = _safe_int(row.get("power_play_opportunities"), 0)
                pp_pct = (ppg / ppo * 100.0) if ppo > 0 else 0.0

            pk_pct = _safe_float(row.get("penalty_kill_percentage"), -1.0)
            if pk_pct < 0:
                shga = _safe_int(row.get("short_handed_goals_against"), 0)
                tsh = _safe_int(row.get("times_short_handed"), 0)
                pk_pct = ((1.0 - shga / tsh) * 100.0) if tsh > 0 else 0.0

            fo_pct = _safe_float(row.get("faceoff_percentage"), 50.0)

            entries.append({
                "abbr": abbr,
                "ppPct": round(pp_pct, 1),
                "pkPct": round(pk_pct, 1),
                "gfPerGame": round(gf / gp, 2) if s.get("gamesPlayed", 0) > 0 else 0.0,
                "gaPerGame": round(ga / gp, 2) if s.get("gamesPlayed", 0) > 0 else 0.0,
                "foPct": round(fo_pct, 1),
                "shotsForPerGame": round(_safe_float(row.get("shots_for_per_game"), 0.0), 1),
                "shotsAgainstPerGame": round(_safe_float(row.get("shots_against_per_game"), 0.0), 1),
            })

        def _assign_ranks(field: str, rank_field: str, higher_is_better: bool = True):
            ordered = sorted(entries, key=lambda x: x[field], reverse=higher_is_better)
            for idx, item in enumerate(ordered):
                item[rank_field] = idx + 1

        _assign_ranks("ppPct", "ppRank", True)
        _assign_ranks("pkPct", "pkRank", True)
        _assign_ranks("gfPerGame", "gfRank", True)
        _assign_ranks("gaPerGame", "gaRank", False)
        _assign_ranks("foPct", "foRank", True)

        by_abbr = {(s.get("teamAbbrev") or {}).get("default"): s for s in st_items}
        rankings_map: Dict[str, Any] = {}
        for e in entries:
            ab = e["abbr"]
            st = by_abbr.get(ab, {})
            rankings_map[ab] = {
                **e,
                "gamesPlayed": st.get("gamesPlayed", 0),
                "wins": st.get("wins", 0),
                "losses": st.get("losses", 0),
                "otLosses": st.get("otLosses", 0),
                "points": st.get("points", 0),
                "pointPctg": st.get("pointPctg", 0),
                "divisionRank": st.get("divisionSequence"),
                "leagueRank": st.get("leagueSequence"),
                "streakCode": st.get("streakCode"),
                "streakCount": st.get("streakCount"),
            }

        return {"seasonId": season_id, "rankings": rankings_map}

    return await cache.get_or_set("pwhl:team_rankings", _fetch, ttl=600)


async def get_pwhl_standings_history(client: httpx.AsyncClient, weeks: int = 12) -> Dict[str, Any]:
    """
    Reconstructs weekly PWHL standings snapshots directly from completed games in the season schedule
    using the official 3-2-1-0 points system (3 RW, 2 OTW/SOW, 1 OTL/SOL, 0 L).
    """
    weeks = max(2, min(int(weeks or 12), 26))
    today = datetime.utcnow().date()

    async def _fetch():
        tmap = await get_pwhl_teams_map(client)
        raw_games = await _get_season_schedule_raw(client)
        season_id = tmap["season_id"]

        # Collect completed regular-season games sorted by date
        completed = []
        for g in raw_games:
            if str(g.get("final")) != "1":
                continue
            gtype = str(g.get("game_type") or "").lower()
            if "pre" in gtype or "playoff" in gtype:
                continue
            d_str = str(g.get("date_played") or "")
            if not d_str:
                continue
            hid = str(g.get("home_team") or "")
            aid = str(g.get("visiting_team") or "")
            h_code = (g.get("home_team_code") or tmap["by_id"].get(hid, {}).get("teamAbbrev") or "").upper()
            a_code = (g.get("visiting_team_code") or tmap["by_id"].get(aid, {}).get("teamAbbrev") or "").upper()
            if not h_code or not a_code:
                continue
            completed.append({
                "date": d_str,
                "home": h_code,
                "away": a_code,
                "hg": _safe_int(g.get("home_goal_count")),
                "ag": _safe_int(g.get("visiting_goal_count")),
                "extra": str(g.get("overtime")) == "1" or str(g.get("shootout")) == "1",
            })

        if not completed:
            return {"seasonId": _safe_int(season_id), "dates": [], "teams": {}}

        completed.sort(key=lambda x: x["date"])
        first_game_date = datetime.strptime(completed[0]["date"], "%Y-%m-%d").date()
        last_game_date = max(today, datetime.strptime(completed[-1]["date"], "%Y-%m-%d").date())
        anchor_end = min(today, last_game_date) if last_game_date >= today else last_game_date

        # Build weekly snapshot dates going back up to `weeks`, keeping only dates on/after first_game_date
        snap_dates = []
        for i in range(weeks - 1, -1, -1):
            d_obj = anchor_end - timedelta(days=7 * i)
            if d_obj >= first_game_date:
                snap_dates.append(d_obj.isoformat())
        if not snap_dates:
            snap_dates = [anchor_end.isoformat()]
        elif snap_dates[-1] != anchor_end.isoformat():
            snap_dates.append(anchor_end.isoformat())

        all_codes = [t["teamAbbrev"] for t in tmap["teams"]]
        conf_by_code = {}
        for t in tmap["teams"]:
            cn = t.get("conference") or "PWHL"
            conf_by_code[t["teamAbbrev"]] = "Eastern" if "east" in cn.lower() else ("Western" if "west" in cn.lower() else cn)

        teams_series: Dict[str, List[Optional[Dict[str, Any]]]] = {c: [None] * len(snap_dates) for c in all_codes}

        for s_idx, snap_d in enumerate(snap_dates):
            stats: Dict[str, Dict[str, int]] = {
                c: {"gp": 0, "pts": 0, "rw": 0, "gf": 0, "ga": 0} for c in all_codes
            }
            for g in completed:
                if g["date"] > snap_d:
                    break
                h, a, hg, ag, extra = g["home"], g["away"], g["hg"], g["ag"], g["extra"]
                if h not in stats:
                    stats[h] = {"gp": 0, "pts": 0, "rw": 0, "gf": 0, "ga": 0}
                if a not in stats:
                    stats[a] = {"gp": 0, "pts": 0, "rw": 0, "gf": 0, "ga": 0}
                stats[h]["gp"] += 1
                stats[a]["gp"] += 1
                stats[h]["gf"] += hg
                stats[h]["ga"] += ag
                stats[a]["gf"] += ag
                stats[a]["ga"] += hg
                if hg > ag:
                    stats[h]["pts"] += 2 if extra else 3
                    if not extra:
                        stats[h]["rw"] += 1
                    else:
                        stats[a]["pts"] += 1
                elif ag > hg:
                    stats[a]["pts"] += 2 if extra else 3
                    if not extra:
                        stats[a]["rw"] += 1
                    else:
                        stats[h]["pts"] += 1

            # Rank overall & by conference
            ranked_all = sorted(
                stats.items(),
                key=lambda kv: (-kv[1]["pts"], -kv[1]["rw"], -(kv[1]["gf"] - kv[1]["ga"])),
            )
            lg_rank = {c: i + 1 for i, (c, _) in enumerate(ranked_all)}
            conf_rank: Dict[str, int] = {}
            conf_counts: Dict[str, int] = {}
            for c, _ in ranked_all:
                cn = conf_by_code.get(c, "PWHL")
                conf_counts[cn] = conf_counts.get(cn, 0) + 1
                conf_rank[c] = conf_counts[cn]

            for c, st in stats.items():
                gp = st["gp"]
                pct = round(st["pts"] / (gp * 3.0), 4) if gp > 0 else 0.0
                teams_series.setdefault(c, [None] * len(snap_dates))[s_idx] = {
                    "pts": st["pts"],
                    "gp": gp,
                    "pct": pct,
                    "div": conf_rank.get(c, 99),
                    "conf": conf_rank.get(c, 99),
                    "lg": lg_rank.get(c, 99),
                    "gd": st["gf"] - st["ga"],
                }

        return {
            "seasonId": _safe_int(season_id),
            "dates": snap_dates,
            "teams": teams_series,
        }

    return await cache.get_or_set(f"pwhl:standings_history:{weeks}:{today.isoformat()}", _fetch, ttl=600)


async def get_pwhl_team_coach(client: httpx.AsyncClient, team_abbr: str) -> Dict[str, Any]:
    """
    Returns head coach (from most recent gameSummary if available) + current PWHL season record splits.
    """
    abbr = team_abbr.upper().strip()

    async def _fetch():
        st_data = await get_pwhl_standings(client)
        st_items = st_data.get("standings", [])
        st = next((s for s in st_items if (s.get("teamAbbrev") or {}).get("default") == abbr), {})

        coach_name = None
        last_game_date = None
        try:
            tmap = await get_pwhl_teams_map(client)
            raw_sched = await _get_season_schedule_raw(client)
            played = []
            for g in raw_sched:
                if str(g.get("final")) != "1" and str(g.get("started")) != "1":
                    continue
                hid = str(g.get("home_team") or "")
                aid = str(g.get("visiting_team") or "")
                hc = (g.get("home_team_code") or tmap["by_id"].get(hid, {}).get("teamAbbrev") or "").upper()
                ac = (g.get("visiting_team_code") or tmap["by_id"].get(aid, {}).get("teamAbbrev") or "").upper()
                if abbr in (hc, ac):
                    played.append((str(g.get("date_played") or ""), g, hc == abbr))
            if played:
                played.sort(key=lambda x: x[0])
                last_game_date, latest_g, is_home = played[-1]
                gid = str(latest_g.get("game_id") or latest_g.get("id") or "")
                if gid:
                    gs = await _ht_get(client, {
                        "feed": "statviewfeed",
                        "view": "gameSummary",
                        "game_id": gid,
                        "site_id": "0",
                    })
                    side = "homeTeam" if is_home else "visitingTeam"
                    coach_name = _extract_coach_name(gs.get(side) or {})
        except Exception as e:
            print(f"[PWHL Coach] lookup failed for {abbr}: {e}")

        return {
            "teamAbbr": abbr,
            "headCoach": coach_name,
            "lastUpdatedGameDate": last_game_date,
            "seasonRecord": {
                "gamesPlayed": st.get("gamesPlayed", 0),
                "wins": st.get("wins", 0),
                "losses": st.get("losses", 0),
                "otLosses": st.get("otLosses", 0),
                "points": st.get("points", 0),
                "pointPctg": st.get("pointPctg", 0),
                "homeRecord": f"{st.get('homeWins', 0)}-{st.get('homeLosses', 0)}-{st.get('homeOtLosses', 0)}",
                "roadRecord": f"{st.get('roadWins', 0)}-{st.get('roadLosses', 0)}-{st.get('roadOtLosses', 0)}",
                "l10Record": f"{st.get('l10Wins', 0)}-{st.get('l10Losses', 0)}-{st.get('l10OtLosses', 0)}",
            },
        }

    return await cache.get_or_set(f"pwhl:team_coach:{abbr}", _fetch, ttl=3600)


async def get_pwhl_lifetime_matchup(client: httpx.AsyncClient, team_a: str, team_b: str) -> Dict[str, Any]:
    """
    Aggregates all-time PWHL head-to-head record across all career PWHL seasons.
    """
    a = team_a.upper().strip()
    b = team_b.upper().strip()
    sorted_pair = sorted([a, b])
    t1, t2 = sorted_pair[0], sorted_pair[1]
    pair_key = f"PWHL:{t1}-{t2}"

    async def _fetch():
        seasons_data = await _ht_get(client, {"feed": "modulekit", "view": "seasons"})
        all_seasons = seasons_data.get("SiteKit", {}).get("Seasons", []) or []
        career_seasons = [s for s in all_seasons if str(s.get("career")) == "1"]
        if not career_seasons:
            career_seasons = all_seasons[:6]

        t1_wins = t2_wins = t1_otl = t2_otl = t1_gf = t2_gf = playoff_games = 0
        recent_meetings: List[Dict[str, Any]] = []
        years_seen: List[int] = []

        for s in career_seasons[:10]:
            sid = str(s.get("season_id") or "")
            if not sid:
                continue
            is_playoff_season = str(s.get("playoff")) == "1"
            sname = str(s.get("season_name") or "")
            ym = re.search(r"(20\d{2})", sname)
            if ym:
                years_seen.append(int(ym.group(1)))

            async def _fetch_s_sched(season_id: str = sid):
                d = await _ht_get(client, {
                    "feed": "modulekit",
                    "view": "schedule",
                    "season_id": season_id,
                })
                return d.get("SiteKit", {}).get("Schedule", []) or []

            try:
                games = await cache.get_or_set(f"pwhl:sched_season:{sid}", _fetch_s_sched, ttl=3600)
            except Exception:
                continue

            for g in games:
                if str(g.get("final")) != "1":
                    continue
                gtype_str = str(g.get("game_type") or "").lower()
                if "pre" in gtype_str:
                    continue
                hc = str(g.get("home_team_code") or "").upper()
                ac = str(g.get("visiting_team_code") or "").upper()
                if {hc, ac} != {t1, t2}:
                    continue
                hs = _safe_int(g.get("home_goal_count"))
                as_ = _safe_int(g.get("visiting_goal_count"))
                is_po = is_playoff_season or "playoff" in gtype_str
                if is_po:
                    playoff_games += 1
                t1_s = as_ if ac == t1 else hs
                t2_s = hs if ac == t1 else as_
                t1_gf += t1_s
                t2_gf += t2_s
                is_so = str(g.get("shootout")) == "1"
                is_ot = str(g.get("overtime")) == "1"
                last_per = "SO" if is_so else ("OT" if is_ot else "REG")
                is_extra = is_so or is_ot
                if t1_s > t2_s:
                    t1_wins += 1
                    if is_extra:
                        t2_otl += 1
                elif t2_s > t1_s:
                    t2_wins += 1
                    if is_extra:
                        t1_otl += 1
                recent_meetings.append({
                    "id": _safe_int(g.get("game_id") or g.get("id")),
                    "date": g.get("date_played") or "",
                    "gameType": 3 if is_po else 2,
                    "awayAbbr": ac,
                    "homeAbbr": hc,
                    "awayScore": as_,
                    "homeScore": hs,
                    "lastPeriodType": last_per,
                })

        recent_meetings.sort(key=lambda x: x.get("date") or "", reverse=True)
        span = f"{min(years_seen)}–{max(years_seen) + 1}" if years_seen else "All-Time PWHL"
        return {
            "pairKey": pair_key,
            "seasonsSpan": span,
            "totalGames": t1_wins + t2_wins,
            "playoffGames": playoff_games,
            "teams": {
                t1: {"wins": t1_wins, "losses": t2_wins - t1_otl, "otLosses": t1_otl, "goalsFor": t1_gf},
                t2: {"wins": t2_wins, "losses": t1_wins - t2_otl, "otLosses": t2_otl, "goalsFor": t2_gf},
            },
            "recentMeetings": recent_meetings[:5],
        }

    return await cache.get_or_set(f"pwhl:lifetime:{t1}:{t2}", _fetch, ttl=3600)
