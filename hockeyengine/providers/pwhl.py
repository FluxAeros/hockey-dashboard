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

    return {
        "id": gid,
        "gameType": game_type,
        "gameState": game_state,
        "startTimeUTC": start_iso,
        "venue": {"default": g.get("venue_name") or ""},
        "tvBroadcasts": broadcasts,
        "awayTeam": {
            "id": _safe_int(away_id_str),
            "abbrev": (g.get("visiting_team_code") or away_meta.get("teamAbbrev") or "AWAY").upper(),
            "score": away_score,
            "name": {"default": g.get("visiting_team_name") or away_meta.get("teamName") or "Away"},
            "logo": away_meta.get("teamLogo") or sb.get("VisitorLogo") or "",
        },
        "homeTeam": {
            "id": _safe_int(home_id_str),
            "abbrev": (g.get("home_team_code") or home_meta.get("teamAbbrev") or "HOME").upper(),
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

                streak_raw = str(row.get("streak_wl") or "").strip()
                streak_match = re.match(r"(\d+)\s*([A-Za-z]+)", streak_raw)
                streak_count = int(streak_match.group(1)) if streak_match else 0
                streak_code = streak_match.group(2).upper() if streak_match else ""

                conf_name = meta.get("conference") or "PWHL"
                conf_short = "Eastern" if "east" in conf_name.lower() else ("Western" if "west" in conf_name.lower() else conf_name)

                standings.append({
                    "seasonId": _safe_int(season_id),
                    "teamAbbrev": {"default": code},
                    "teamName": {"default": row.get("name") or meta.get("teamName") or code},
                    "teamCommonName": {"default": meta.get("nickname") or row.get("name") or code},
                    "teamLogo": meta.get("teamLogo") or f"https://assets.leaguestat.com/pwhl/logos/{tid}.png",
                    "conferenceName": conf_short,
                    "divisionName": conf_short,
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
                    "conferenceSequence": _safe_int(row.get("rank"), 99),
                    "divisionSequence": _safe_int(row.get("rank"), 99),
                    "leagueSequence": _safe_int(row.get("overall_rank"), 99),
                    "wildcardSequence": 0,
                    "clinchIndicator": row.get("clinched") or "",
                })

        standings.sort(key=lambda x: (-x["points"], -x["regulationWins"], -x["goalDifferential"]))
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

    # Simple win probability estimate from score + xG differential
    home_goals = _safe_int(home_stats.get("goals"))
    away_goals = _safe_int(away_stats.get("goals"))
    if game_state == "FINAL":
        home_prob = 100.0 if home_goals > away_goals else (0.0 if away_goals > home_goals else 50.0)
    else:
        home_xg = sum(s["xg"] for s in shots if s.get("team_id") == home_id)
        away_xg = sum(s["xg"] for s in shots if s.get("team_id") == away_id)
        score_diff = (home_goals - away_goals) * 0.9 + (home_xg - away_xg) * 0.35
        home_prob = round(100.0 / (1.0 + math.exp(-score_diff)), 1)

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
        "powerPlay": None,
        "shootout": None,
        "boxscore": boxscore,
    }
