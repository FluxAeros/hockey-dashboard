import os
import asyncio
import traceback
from collections import defaultdict
from datetime import datetime, timedelta
from pathlib import Path
from typing import List, Optional, Dict, Any, Set
from contextlib import asynccontextmanager

import httpx
import numpy as np
import pandas as pd
import joblib
from fastapi import FastAPI, HTTPException, Depends, Header, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from db import (
    get_user_by_username_or_email,
    get_user_by_id,
    create_user,
    verify_password,
    create_access_token,
    decode_token,
    get_user_favorites,
    set_user_favorites,
    toggle_user_favorite,
    get_cached_game,
    save_cached_game,
    set_user_admin,
    get_all_users_admin,
    log_page_view,
    create_feedback,
    get_feedback_list,
    update_feedback_status,
    get_admin_analytics_summary
)
from cache import cache
from providers import pwhl as pwhl_provider

# Double encoding fix for special NHL characters
def fix_double_encoding(data):
    if isinstance(data, str):
        try:
            return data.encode('latin-1').decode('utf-8')
        except (UnicodeEncodeError, UnicodeDecodeError):
            return data
    elif isinstance(data, dict):
        return {k: fix_double_encoding(v) for k, v in data.items()}
    elif isinstance(data, list):
        return [fix_double_encoding(x) for x in data]
    return data


_http_client: Optional[httpx.AsyncClient] = None

def get_http_client(force_new: bool = False) -> httpx.AsyncClient:
    global _http_client
    if force_new and _http_client is not None and not _http_client.is_closed:
        try:
            asyncio.create_task(_http_client.aclose())
        except Exception:
            pass
        _http_client = None

    if _http_client is None or _http_client.is_closed:
        limits = httpx.Limits(
            max_keepalive_connections=20,
            max_connections=50,
            keepalive_expiry=15.0
        )
        timeout = httpx.Timeout(10.0, connect=5.0)
        _http_client = httpx.AsyncClient(
            limits=limits,
            timeout=timeout,
            headers={'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'},
            follow_redirects=True
        )
    return _http_client


async def nhl_get(url: str, retries: int = 3) -> httpx.Response:
    """Perform GET request to NHL API with automatic retry on stale keep-alive sockets or transient 5xx/429 errors."""
    last_exc: Optional[Exception] = None
    for attempt in range(retries):
        client = get_http_client(force_new=(attempt > 0 and last_exc is not None))
        try:
            res = await client.get(url)
            if res.status_code in (429, 500, 502, 503, 504) and attempt < retries - 1:
                last_exc = None
                await asyncio.sleep(0.4 * (attempt + 1))
                continue
            return res
        except Exception as exc:
            last_exc = exc
            if attempt < retries - 1:
                await asyncio.sleep(0.35 * (attempt + 1))
            else:
                raise
    raise last_exc or RuntimeError(f"Failed to fetch {url}")


_cached_standings_pctg: Dict[str, float] = {}

async def prime_standings_cache():
    try:
        await get_standings_now()
    except Exception:
        pass


class LiveSyncManager:
    """
    Coordinates real-time game and schedule subscriptions across connected clients.
    Supports single-game and multi-game ("RedZone") subscriptions over one WebSocket.
    Broadcasts live updates so all concurrent users see score changes and play-by-play simultaneously.
    """
    def __init__(self):
        self.active_connections: Set[WebSocket] = set()
        self.game_subscribers: Dict[str, Set[WebSocket]] = defaultdict(set)
        self.date_subscribers: Dict[str, Set[WebSocket]] = defaultdict(set)
        self.client_subscriptions: Dict[WebSocket, Dict[str, Any]] = {}
        self.send_locks: Dict[WebSocket, asyncio.Lock] = defaultdict(asyncio.Lock)
        self._last_game_fingerprints: Dict[str, tuple] = {}
        self._final_games: Set[str] = set()
        self._sync_semaphore = asyncio.Semaphore(6)

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.active_connections.add(websocket)
        self.client_subscriptions[websocket] = {"game_ids": set(), "date": None, "league": "nhl"}
        self.send_locks[websocket] = asyncio.Lock()

    def disconnect(self, websocket: WebSocket):
        self.active_connections.discard(websocket)
        self.send_locks.pop(websocket, None)
        sub = self.client_subscriptions.pop(websocket, None)
        if sub:
            for gkey in sub.get("game_ids", set()):
                if gkey in self.game_subscribers:
                    self.game_subscribers[gkey].discard(websocket)
                    if not self.game_subscribers[gkey]:
                        del self.game_subscribers[gkey]
            dkey = sub.get("date")
            if dkey and dkey in self.date_subscribers:
                self.date_subscribers[dkey].discard(websocket)
                if not self.date_subscribers[dkey]:
                    del self.date_subscribers[dkey]

    async def _safe_send(self, websocket: WebSocket, message: dict):
        if websocket not in self.active_connections:
            return
        lock = self.send_locks.get(websocket)
        if not lock:
            return
        try:
            async with lock:
                if websocket in self.active_connections:
                    await websocket.send_json(message)
        except Exception:
            self.disconnect(websocket)
            try:
                await websocket.close()
            except Exception:
                pass

    async def handle_client_message(self, websocket: WebSocket, data: dict):
        try:
            msg_type = data.get("type")
            if msg_type == "subscribe":
                league = "pwhl" if str(data.get("league") or "nhl").lower() == "pwhl" else "nhl"
                raw_gids: Set[str] = set()
                if isinstance(data.get("gameIds"), list):
                    for g in data["gameIds"]:
                        if g is not None and str(g).strip():
                            raw_gids.add(str(g))
                if data.get("gameId") is not None and str(data.get("gameId")).strip():
                    raw_gids.add(str(data.get("gameId")))

                new_gkeys: Set[str] = {f"{league}:{gid}" for gid in raw_gids}
                raw_date = str(data.get("date")) if data.get("date") else None
                new_dkey = f"{league}:{raw_date}" if raw_date else None

                sub = self.client_subscriptions.get(websocket, {})
                old_gkeys: Set[str] = set(sub.get("game_ids", set()))
                old_dkey = sub.get("date")

                for removed_gkey in old_gkeys - new_gkeys:
                    if removed_gkey in self.game_subscribers:
                        self.game_subscribers[removed_gkey].discard(websocket)
                        if not self.game_subscribers[removed_gkey]:
                            del self.game_subscribers[removed_gkey]

                if old_dkey and old_dkey != new_dkey:
                    self.date_subscribers[old_dkey].discard(websocket)
                    if not self.date_subscribers[old_dkey]:
                        del self.date_subscribers[old_dkey]

                for gkey in new_gkeys:
                    self.game_subscribers[gkey].add(websocket)
                if new_dkey:
                    self.date_subscribers[new_dkey].add(websocket)

                self.client_subscriptions[websocket] = {"game_ids": new_gkeys, "date": new_dkey, "league": league}
                print(f"[LiveSync] subscribe: league={league} date={raw_date}, games={sorted(raw_gids)}")

                # Immediate response with current cached schedule data if available, otherwise sync in background
                if new_dkey and raw_date:
                    if league == "pwhl":
                        asyncio.create_task(self._sync_single_date(raw_date, league="pwhl"))
                    else:
                        cached_schedule = cache.get(f"schedule_{raw_date}")
                        if cached_schedule and "games" in cached_schedule:
                            await self._safe_send(websocket, {
                                "type": "schedule_update",
                                "league": league,
                                "date": raw_date,
                                "games": cached_schedule.get("games", [])
                            })
                        else:
                            asyncio.create_task(self._sync_single_date(raw_date, league="nhl"))

                # For newly subscribed games, immediately push cached data if available, then trigger fresh sync
                added_gkeys = new_gkeys - old_gkeys if old_gkeys else new_gkeys
                for gkey in added_gkeys:
                    lg, gid = gkey.split(":", 1)
                    if lg == "pwhl":
                        cached_pwhl = cache.get(f"pwhl:game:{gid}")
                        if cached_pwhl:
                            await self._safe_send(websocket, {
                                "type": "game_update",
                                "league": "pwhl",
                                "gameId": gid,
                                "data": cached_pwhl,
                            })
                        if gkey not in self._final_games or not cached_pwhl:
                            asyncio.create_task(self._sync_single_game(gid, league="pwhl", force_broadcast=True))
                        continue

                    cached_game = cache.get(f"xg_{gid}") or get_cached_game(f"xg_{gid}")
                    cached_box = cache.get(f"box_{gid}") or get_cached_game(f"box_{gid}")
                    active_clock = (cached_box.get("clock") if cached_box else None) or (cached_game.get("clock") if cached_game else None)
                    active_pdesc = (cached_box.get("periodDescriptor") if cached_box else None) or (cached_game.get("periodDescriptor") if cached_game else None)
                    has_cached_pbp = bool(cached_game and isinstance(cached_game.get("playByPlay"), list))
                    if has_cached_pbp:
                        await self._safe_send(websocket, {
                            "type": "game_update",
                            "league": "nhl",
                            "gameId": gid,
                            "data": {
                                "shots": cached_game.get("shots", []),
                                "playByPlay": cached_game.get("playByPlay", []),
                                "winProbability": cached_game.get("winProbability"),
                                "gameState": cached_game.get("gameState") or (cached_box.get("gameState") if cached_box else "FUT"),
                                "clock": active_clock,
                                "periodDescriptor": active_pdesc,
                                "timeouts": cached_game.get("timeouts"),
                                "powerPlay": cached_game.get("powerPlay"),
                                "boxscore": cached_box or {}
                            }
                        })
                    if gkey not in self._final_games or not has_cached_pbp:
                        asyncio.create_task(self._sync_single_game(gid, league="nhl", force_broadcast=True))
            elif msg_type == "ping":
                await self._safe_send(websocket, {"type": "pong"})
        except Exception as e:
            print(f"Error in handle_client_message: {e}")

    async def _sync_single_date(self, date: str, league: str = "nhl"):
        try:
            if league == "pwhl":
                sched = await pwhl_provider.get_pwhl_schedule_for_date(get_http_client(), str(date))
            else:
                sched = await fetch_schedule_with_scores(str(date), force_fresh=False)
            if sched and "games" in sched:
                await self.broadcast_to_date(str(date), {
                    "type": "schedule_update",
                    "league": league,
                    "date": str(date),
                    "games": sched.get("games", [])
                }, league=league)
        except Exception:
            pass

    def _compute_fingerprint(self, payload: Dict[str, Any]) -> tuple:
        pbp = payload.get("playByPlay") or []
        top_play_id = pbp[0].get("id") if pbp else None
        clock = payload.get("clock") or {}
        box = payload.get("boxscore") or {}
        home_t = box.get("homeTeam") or {}
        away_t = box.get("awayTeam") or {}
        return (
            payload.get("gameState"),
            top_play_id,
            len(pbp),
            len(payload.get("shots") or []),
            clock.get("timeRemaining"),
            clock.get("running"),
            clock.get("inIntermission"),
            home_t.get("score"),
            away_t.get("score"),
            home_t.get("sog"),
            away_t.get("sog"),
        )

    async def _sync_single_game(self, game_id: str, league: str = "nhl", force_broadcast: bool = False, light_mode: bool = False):
        gid = str(game_id)
        gkey = f"{league}:{gid}"
        async with self._sync_semaphore:
            try:
                if league == "pwhl":
                    payload = await pwhl_provider.get_pwhl_game_payload(get_http_client(), gid, xg_model=model)
                    if payload:
                        ttl = 3600 if payload.get("gameState") == "FINAL" else 15
                        cache.set(f"pwhl:game:{gid}", payload, ttl=ttl)
                else:
                    payload = await fetch_game_live_payload(gid, force_fresh=True, light_mode=light_mode)
                if not payload:
                    return
                state = (payload.get("gameState") or "").upper()
                if state in ["FINAL", "OFF", "OVER"]:
                    self._final_games.add(gkey)

                fp = self._compute_fingerprint(payload)
                prev_fp = self._last_game_fingerprints.get(gkey)
                if force_broadcast or fp != prev_fp:
                    self._last_game_fingerprints[gkey] = fp
                    pbp_count = len(payload.get("playByPlay") or [])
                    print(f"[LiveSync] broadcast league={league} game={gid} state={state} plays={pbp_count} subs={len(self.game_subscribers.get(gkey, []))}")
                    await self.broadcast_to_game(gid, {
                        "type": "game_update",
                        "league": league,
                        "gameId": gid,
                        "data": payload
                    }, league=league)
            except Exception as exc:
                print(f"[LiveSync] Error syncing {league} game {gid}: {exc}")
                traceback.print_exc()

    async def broadcast_to_game(self, game_id: str, message: dict, league: str = "nhl"):
        gkey = f"{league}:{game_id}"
        subscribers = list(self.game_subscribers.get(gkey, []))
        if not subscribers:
            return
        tasks = [self._safe_send(ws, message) for ws in subscribers]
        await asyncio.gather(*tasks, return_exceptions=True)

    async def broadcast_to_date(self, date: str, message: dict, league: str = "nhl"):
        dkey = f"{league}:{date}"
        subscribers = list(self.date_subscribers.get(dkey, []))
        if not subscribers:
            return
        tasks = [self._safe_send(ws, message) for ws in subscribers]
        await asyncio.gather(*tasks, return_exceptions=True)

    async def start_sync_loop(self):
        tick = 0
        while True:
            try:
                await asyncio.sleep(3)
                if not self.active_connections:
                    continue
                tick += 1

                # 1. Sync watched live games every 3 seconds in parallel (skip finalized games)
                games_to_sync = [
                    gkey for gkey, subs in list(self.game_subscribers.items())
                    if subs and gkey not in self._final_games
                ]
                if games_to_sync:
                    use_light = (tick % 10 != 0)
                    tasks = []
                    for gkey in games_to_sync:
                        lg, gid = gkey.split(":", 1)
                        # Sync PWHL live games every 3rd tick (~9s) to be gentle on HockeyTech API
                        if lg == "pwhl" and tick % 3 != 0:
                            continue
                        tasks.append(self._sync_single_game(gid, league=lg, light_mode=use_light))
                    if tasks:
                        await asyncio.gather(*tasks, return_exceptions=True)

                # 2. Sync schedule / game cards every 12 seconds (every 4th tick)
                if tick % 4 == 0:
                    dates_to_sync = [dkey for dkey, subs in list(self.date_subscribers.items()) if subs]
                    for dkey in dates_to_sync:
                        lg, dt = dkey.split(":", 1)
                        try:
                            if lg == "pwhl":
                                sched = await pwhl_provider.get_pwhl_schedule_for_date(get_http_client(), dt)
                            else:
                                sched = await fetch_schedule_with_scores(dt, force_fresh=True)
                            if sched and "games" in sched:
                                await self.broadcast_to_date(dt, {
                                    "type": "schedule_update",
                                    "league": lg,
                                    "date": dt,
                                    "games": sched.get("games", [])
                                }, league=lg)
                        except Exception:
                            pass
            except asyncio.CancelledError:
                break
            except Exception:
                await asyncio.sleep(2)


live_sync_manager = LiveSyncManager()


@asynccontextmanager
async def lifespan(app: FastAPI):
    sync_task = asyncio.create_task(live_sync_manager.start_sync_loop())
    push_watcher_task = asyncio.create_task(start_push_watcher_loop())
    asyncio.create_task(prime_standings_cache())
    asyncio.create_task(_refresh_injuries_if_stale())
    asyncio.create_task(_refresh_news_if_stale())
    asyncio.create_task(_refresh_pwhl_news_if_stale())
    yield
    sync_task.cancel()
    push_watcher_task.cancel()
    for task in (sync_task, push_watcher_task):
        try:
            await task
        except asyncio.CancelledError:
            pass
    global _http_client
    if _http_client and not _http_client.is_closed:
        await _http_client.aclose()


app = FastAPI(title="NHL Live Expected Goals & Analytics Service", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_origin_regex=r"https?://.*",
    allow_methods=["*"],
    allow_headers=["*"],
)

SHOT_TYPE_CATEGORIES = ['backhand', 'deflected', 'slap', 'snap', 'tip-in', 'wrap-around', 'wrist', 'unknown']

BASE_DIR = Path(__file__).resolve().parent
MODEL_PATH = BASE_DIR / "xg_model_gb.pkl"
WIN_PROB_MODEL_PATH = BASE_DIR / "win_prob_model.pkl"

try:
    model = joblib.load(MODEL_PATH)
    print(f"Loaded xG model from: {MODEL_PATH}")
except Exception as e:
    print(f"Notice: xG model not loaded: {e}")
    model = None

try:
    win_prob_model = joblib.load(WIN_PROB_MODEL_PATH)
    print(f"Loaded Win Probability model from: {WIN_PROB_MODEL_PATH}")
except Exception as e:
    print(f"Notice: Win probability model not loaded: {e}")
    win_prob_model = None


# Helper functions
def time_to_seconds(time_str: Optional[str]) -> int:
    if not time_str:
        return 0
    parts = time_str.split(':')
    return int(parts[0]) * 60 + int(parts[1]) if len(parts) == 2 else 0


def process_game_plays(plays: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Processes raw play-by-play data into feature sets for xG modeling."""
    shot_events = []
    last_event_time = -999
    last_event_period = -1
    last_event_team = None
    last_event_type = None
    last_event_x = 0
    last_event_y = 0 
    
    for play in plays:
        event_type = play.get('typeDescKey')
        period = play.get('periodDescriptor', {}).get('number')
        time_str = play.get('timeInPeriod')
        current_time_sec = time_to_seconds(time_str)
        details = play.get('details', {})
        current_team = details.get('eventOwnerTeamId')
        
        time_since_last_event = 999
        if period == last_event_period:
            time_since_last_event = current_time_sec - last_event_time

        if event_type in ['shot-on-goal', 'goal']:
            current_x = details.get('xCoord')
            current_y = details.get('yCoord')
            
            if current_x is not None and current_y is not None:
                is_rebound = 1 if (
                    time_since_last_event <= 3 and 
                    current_team == last_event_team and
                    last_event_type in ['shot-on-goal', 'missed-shot']
                ) else 0
                
                is_rush = 1 if (time_since_last_event <= 5 and is_rebound == 0) else 0

                crossed_royal_road = 0
                if last_event_y != 0 and current_y != 0:
                    if (last_event_y * current_y) < 0 and time_since_last_event <= 3:
                        if abs(current_x) > 25 and abs(last_event_x) > 25:
                            crossed_royal_road = 1

                # Calculate geometric properties
                dx = 89 - abs(current_x)
                distance = np.sqrt(dx**2 + current_y**2)
                angle = np.arctan(abs(current_y) / (dx + 1e-5)) * (180 / np.pi)
                
                situation = play.get('situationCode', '1551')
                is_5v5 = 1 if str(situation)[1:3] == '55' else 0
                shot_type = details.get('shotType', 'unknown')

                shot_events.append({
                    'event_id': play.get('eventId'),
                    'period': period,
                    'time_in_period': play.get('timeInPeriod', ''),
                    'raw_x': current_x,
                    'raw_y': current_y,
                    'distance': float(distance),
                    'angle': float(angle),
                    'is_rebound': is_rebound,
                    'is_rush': is_rush,
                    'crossed_royal_road': crossed_royal_road,
                    'is_5v5': is_5v5,
                    'shot_type': shot_type,
                    'is_goal': 1 if event_type == 'goal' else 0,
                    'is_sog': 1 if event_type in ['shot-on-goal', 'goal'] else 0,
                    'event_type': event_type,
                    'team_id': current_team,
                    'team_desc': play.get('details', {}).get('typeDescKey', '')
                })

        last_event_time = current_time_sec
        last_event_period = period
        last_event_team = current_team
        last_event_type = event_type
        if details.get('yCoord') is not None and details.get('xCoord') is not None:
            last_event_x = details.get('xCoord')
            last_event_y = details.get('yCoord')
            
    return shot_events


ADMIN_EMAILS = [e.strip().lower() for e in os.environ.get("ADMIN_EMAILS", "").split(",") if e.strip()]

# ==========================================
# Auth & Telemetry Schemas & Dependencies
# ==========================================

class RegisterRequest(BaseModel):
    username: str
    email: str
    password: str

class LoginRequest(BaseModel):
    username_or_email: str
    password: str

class FavoritesRequest(BaseModel):
    team_abbrevs: List[str]

class ToggleFavoriteRequest(BaseModel):
    team_abbrev: str

class PageViewRequest(BaseModel):
    path: str
    referrer: Optional[str] = None
    session_id: Optional[str] = None
    device_type: Optional[str] = "desktop"

class FeedbackRequest(BaseModel):
    category: Optional[str] = "general"
    rating: Optional[int] = None
    message: str
    username: Optional[str] = None
    email: Optional[str] = None

class UpdateFeedbackStatusRequest(BaseModel):
    status: str

class ToggleAdminRequest(BaseModel):
    is_admin: bool


async def get_current_user_optional(authorization: Optional[str] = Header(None)) -> Optional[Dict[str, Any]]:
    if not authorization:
        return None
    try:
        parts = authorization.split()
        if len(parts) == 2 and parts[0].lower() == "bearer":
            token = parts[1]
        else:
            token = authorization
        payload = decode_token(token)
        if not payload:
            return None
        user_id = int(payload.get("sub"))
        user = get_user_by_id(user_id)
        if user:
            return user.to_dict()
    except Exception:
        pass
    return None


async def get_current_user(authorization: Optional[str] = Header(None)) -> Dict[str, Any]:
    user = await get_current_user_optional(authorization)
    if not user:
        raise HTTPException(status_code=401, detail="Invalid or expired authentication token.")
    return user


async def require_admin(user: Dict[str, Any] = Depends(get_current_user)) -> Dict[str, Any]:
    if not user.get("is_admin"):
        raise HTTPException(status_code=403, detail="Admin authorization required.")
    return user


# ==========================================
# Auth Endpoints
# ==========================================

@app.post("/auth/register")
def register(req: RegisterRequest):
    if len(req.username.strip()) < 3:
        raise HTTPException(status_code=400, detail="Username must be at least 3 characters.")
    if len(req.password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters.")
    if "@" not in req.email:
        raise HTTPException(status_code=400, detail="Invalid email address.")

    existing = get_user_by_username_or_email(req.username) or get_user_by_username_or_email(req.email)
    if existing:
        raise HTTPException(status_code=409, detail="A user with that username or email already exists.")

    is_initial_admin = req.email.strip().lower() in ADMIN_EMAILS
    user = create_user(req.username, req.email, req.password, is_admin=is_initial_admin)
    token = create_access_token(user.id, user.username)
    return {
        "token": token,
        "user": user.to_dict()
    }


@app.post("/auth/login")
def login(req: LoginRequest):
    user = get_user_by_username_or_email(req.username_or_email)
    if not user or not verify_password(req.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid username/email or password.")

    if (user.email.lower() in ADMIN_EMAILS or user.username.lower() in ADMIN_EMAILS) and not user.is_admin:
        user = set_user_admin(user.id, True) or user

    token = create_access_token(user.id, user.username)
    return {
        "token": token,
        "user": user.to_dict()
    }


@app.get("/auth/me")
def get_me(user: Dict[str, Any] = Depends(get_current_user)):
    return {"user": user}


# ==========================================
# Telemetry & Feedback Endpoints (Public)
# ==========================================

@app.post("/telemetry/pageview")
async def record_page_view(
    req: PageViewRequest,
    current_user: Optional[Dict[str, Any]] = Depends(get_current_user_optional)
):
    user_id = current_user["id"] if current_user else None
    log_page_view(
        path=req.path,
        referrer=req.referrer,
        user_id=user_id,
        session_id=req.session_id,
        device_type=req.device_type or "desktop"
    )
    return {"status": "ok"}


@app.post("/feedback")
async def submit_feedback(
    req: FeedbackRequest,
    current_user: Optional[Dict[str, Any]] = Depends(get_current_user_optional)
):
    if not req.message or not req.message.strip():
        raise HTTPException(status_code=400, detail="Feedback message cannot be empty.")

    user_id = current_user["id"] if current_user else None
    username = current_user["username"] if current_user else req.username
    email = current_user["email"] if current_user else req.email

    fb = create_feedback(
        message=req.message,
        category=req.category or "general",
        rating=req.rating,
        user_id=user_id,
        username=username,
        email=email
    )
    return {"status": "ok", "feedback": fb}


# ==========================================
# Admin Endpoints (Protected)
# ==========================================

@app.get("/admin/overview")
def get_admin_overview(admin: Dict[str, Any] = Depends(require_admin)):
    summary = get_admin_analytics_summary()
    return summary


@app.get("/admin/users")
def get_admin_users(
    search: str = "",
    limit: int = 100,
    admin: Dict[str, Any] = Depends(require_admin)
):
    users = get_all_users_admin(search=search, limit=limit)
    return {"users": users}


@app.post("/admin/users/{user_id}/toggle-admin")
def toggle_user_admin_privilege(
    user_id: int,
    req: ToggleAdminRequest,
    admin: Dict[str, Any] = Depends(require_admin)
):
    if admin["id"] == user_id and not req.is_admin:
        raise HTTPException(status_code=400, detail="You cannot revoke your own admin permissions.")

    user = set_user_admin(user_id, req.is_admin)
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")
    return {"user": user.to_dict()}


@app.get("/admin/feedback")
def get_admin_feedback(
    status: Optional[str] = None,
    category: Optional[str] = None,
    admin: Dict[str, Any] = Depends(require_admin)
):
    feedback_list = get_feedback_list(status=status, category=category)
    return {"feedback": feedback_list}


@app.patch("/admin/feedback/{feedback_id}")
def update_feedback_status_endpoint(
    feedback_id: int,
    req: UpdateFeedbackStatusRequest,
    admin: Dict[str, Any] = Depends(require_admin)
):
    updated = update_feedback_status(feedback_id, req.status)
    if not updated:
        raise HTTPException(status_code=404, detail="Feedback not found.")
    return {"feedback": updated}


@app.get("/user/favorites")
def get_favorites(user: Dict[str, Any] = Depends(get_current_user)):
    favs = get_user_favorites(user["id"])
    return {"favorites": favs}


@app.post("/user/favorites")
def set_favorites(req: FavoritesRequest, user: Dict[str, Any] = Depends(get_current_user)):
    favs = set_user_favorites(user["id"], req.team_abbrevs)
    return {"favorites": favs}


@app.post("/user/favorites/toggle")
def toggle_favorite(req: ToggleFavoriteRequest, user: Dict[str, Any] = Depends(get_current_user)):
    favs = toggle_user_favorite(user["id"], req.team_abbrev)
    return {"favorites": favs}


@app.get("/user/tailored-feed")
async def get_tailored_feed(league: str = "nhl", user: Dict[str, Any] = Depends(get_current_user)):
    all_favs = get_user_favorites(user["id"])
    lg = "pwhl" if str(league).lower() == "pwhl" else "nhl"
    if lg == "pwhl":
        favs = [f[5:].upper() for f in all_favs if f.upper().startswith("PWHL:")]
    else:
        favs = [f.upper() for f in all_favs if not f.upper().startswith("PWHL:")]

    if not favs:
        return {"favorites": [], "upcomingGames": [], "recentGames": [], "standings": []}

    fav_set = set(favs)
    past_week_date = (datetime.now() - timedelta(days=7)).strftime("%Y-%m-%d")
    today_str = datetime.now().strftime("%Y-%m-%d")

    if lg == "pwhl":
        client = get_http_client()
        standings_data, cur_sched, past_sched = await asyncio.gather(
            pwhl_provider.get_pwhl_standings(client),
            pwhl_provider.get_pwhl_schedule_for_date(client, today_str),
            pwhl_provider.get_pwhl_schedule_for_date(client, past_week_date),
        )
        fav_standings = [
            s for s in standings_data.get("standings", [])
            if (s.get("teamAbbrev") or {}).get("default") in fav_set
        ]
        combined_days = list(past_sched.get("gameWeek", [])) + list(cur_sched.get("gameWeek", []))
    else:
        standings_data = await get_standings_now()
        fav_standings = [
            s for s in standings_data.get("standings", [])
            if s.get("teamAbbrev", {}).get("default") in fav_set
        ]

        async def fetch_past_week():
            url = f"https://api-web.nhle.com/v1/schedule/{past_week_date}"
            res = await nhl_get(url)
            if res.status_code != 200:
                return {"gameWeek": []}
            return fix_double_encoding(res.json())

        schedule_data, past_schedule_data = await asyncio.gather(
            get_schedule_week(),
            cache.get_or_set(f"schedule_week_{past_week_date}", fetch_past_week, ttl=300),
        )
        combined_days = list(past_schedule_data.get("gameWeek", [])) + list(schedule_data.get("gameWeek", []))
    seen_ids = set()
    upcoming_games = []
    recent_games = []

    for day in combined_days:
        day_date = day.get("date")
        for game in day.get("games", []):
            gid = game.get("id")
            if gid in seen_ids:
                continue
            seen_ids.add(gid)

            away_abbr = game.get("awayTeam", {}).get("abbrev")
            home_abbr = game.get("homeTeam", {}).get("abbrev")

            if away_abbr in fav_set or home_abbr in fav_set:
                state = (game.get("gameState") or "").upper()
                if state in ["FINAL", "OFF", "OVER"]:
                    recent_games.append({**game, "gameDate": day_date})
                else:
                    upcoming_games.append({**game, "gameDate": day_date})

    recent_games.sort(key=lambda g: (g.get("gameDate") or "", g.get("startTimeUTC") or ""), reverse=True)
    upcoming_games.sort(key=lambda g: (g.get("gameDate") or "", g.get("startTimeUTC") or ""))

    return fix_double_encoding({
        "league": lg,
        "favorites": favs,
        "upcomingGames": upcoming_games[:6],
        "recentGames": recent_games[:6],
        "standings": fav_standings
    })


# ==========================================
# Core Analytics & NHL Endpoints (Cached)
# ==========================================

@app.get("/")
def root():
    return {"status": "ok", "message": "NHL Live Expected Goals & Analytics Service is running", "cached": True}


@app.get("/health")
def health():
    return {"status": "healthy"}


def compute_win_probability(
    processed_shots: List[Dict[str, Any]],
    plays: List[Dict[str, Any]],
    home_team_id: Optional[int],
    away_team_id: Optional[int],
    home_abbrev: str,
    away_abbrev: str,
    game_state: str
) -> Optional[Dict[str, float]]:
    try:
        home_goals = sum(1 for s in processed_shots if s.get('is_goal') == 1 and s.get('team_id') == home_team_id)
        away_goals = sum(1 for s in processed_shots if s.get('is_goal') == 1 and s.get('team_id') == away_team_id)
        home_xg = sum(s.get('xg', 0.0) for s in processed_shots if s.get('team_id') == home_team_id)
        away_xg = sum(s.get('xg', 0.0) for s in processed_shots if s.get('team_id') == away_team_id)
        home_shots = sum(1 for s in processed_shots if s.get('team_id') == home_team_id)
        away_shots = sum(1 for s in processed_shots if s.get('team_id') == away_team_id)

        if game_state in ["FINAL", "OFF"]:
            if home_goals > away_goals:
                home_prob = 100.0
            else:
                home_prob = 0.0
            away_prob = round(100.0 - home_prob, 1)
            return {"homeProb": home_prob, "awayProb": away_prob}

        if game_state in ["FUT", "PRE"] or not plays:
            home_pctg = _cached_standings_pctg.get(home_abbrev, 0.5)
            away_pctg = _cached_standings_pctg.get(away_abbrev, 0.5)
            logit = 0.14 + (home_pctg - away_pctg) * 3.5
            home_prob = (1.0 / (1.0 + np.exp(-logit))) * 100
            home_prob = min(99.5, max(0.5, round(home_prob, 1)))
            away_prob = round(100.0 - home_prob, 1)
            return {"homeProb": home_prob, "awayProb": away_prob}

        last_play = plays[-1] if plays else {}
        period = last_play.get('periodDescriptor', {}).get('number', 1)
        time_in_period = time_to_seconds(last_play.get('timeInPeriod', '00:00'))
        seconds_elapsed = min(3600, (period - 1) * 1200 + time_in_period)
        seconds_remaining = max(0, 3600 - seconds_elapsed)

        situation_code = str(last_play.get('situationCode', '1551'))
        away_skaters = int(situation_code[1]) if len(situation_code) == 4 else 5
        home_skaters = int(situation_code[2]) if len(situation_code) == 4 else 5
        manpower_diff = home_skaters - away_skaters

        score_diff = home_goals - away_goals
        xg_diff = home_xg - away_xg
        shots_diff = home_shots - away_shots

        if win_prob_model:
            features_df = pd.DataFrame([{
                'score_diff': score_diff,
                'seconds_remaining': seconds_remaining,
                'period': min(period, 3),
                'manpower_diff': manpower_diff,
                'xg_diff': xg_diff,
                'shots_diff': shots_diff
            }])
            home_prob = float(win_prob_model.predict_proba(features_df)[0][1]) * 100
        else:
            logit = 0.14 + (score_diff * 1.35) + (xg_diff * 0.55) + (shots_diff * 0.05)
            home_prob = (1.0 / (1.0 + np.exp(-logit))) * 100

        home_prob = min(99.5, max(0.5, round(home_prob, 1)))
        away_prob = round(100.0 - home_prob, 1)
        return {"homeProb": home_prob, "awayProb": away_prob}
    except Exception:
        return None


def estimate_game_win_prob(
    game: Dict[str, Any],
    home_abbrev: str,
    away_abbrev: str
) -> Optional[Dict[str, float]]:
    try:
        state = (game.get("gameState") or "").upper()
        home_score = (game.get("homeTeam", {}) or {}).get("score", 0)
        away_score = (game.get("awayTeam", {}) or {}).get("score", 0)
        if home_score is None:
            home_score = 0
        if away_score is None:
            away_score = 0

        if state in ["FINAL", "OFF", "OVER"]:
            if home_score > away_score:
                return {"homeProb": 100.0, "awayProb": 0.0}
            elif away_score > home_score:
                return {"homeProb": 0.0, "awayProb": 100.0}
            return {"homeProb": 50.0, "awayProb": 50.0}

        if state in ["FUT", "PRE"]:
            home_pctg = _cached_standings_pctg.get(home_abbrev, 0.5)
            away_pctg = _cached_standings_pctg.get(away_abbrev, 0.5)
            logit = 0.14 + (home_pctg - away_pctg) * 3.5
            home_prob = (1.0 / (1.0 + np.exp(-logit))) * 100
            home_prob = min(99.5, max(0.5, round(home_prob, 1)))
            return {"homeProb": home_prob, "awayProb": round(100.0 - home_prob, 1)}

        if state in ["LIVE", "CRIT"]:
            home_sog = (game.get("homeTeam", {}) or {}).get("sog")
            away_sog = (game.get("awayTeam", {}) or {}).get("sog")
            if home_sog is None:
                home_sog = home_score * 5
            if away_sog is None:
                away_sog = away_score * 5

            pdesc = game.get("periodDescriptor", {}) or {}
            period = pdesc.get("number", 1) or 1
            clock = game.get("clock", {}) or {}
            sec_rem = clock.get("secondsRemaining")
            if sec_rem is None:
                time_rem = clock.get("timeRemaining", "20:00")
                sec_rem = time_to_seconds(time_rem) if time_rem else 1200

            seconds_elapsed = min(3600, (period - 1) * 1200 + max(0, 1200 - sec_rem))
            seconds_remaining = max(0, 3600 - seconds_elapsed)

            score_diff = home_score - away_score
            shots_diff = home_sog - away_sog
            xg_diff = shots_diff * 0.075

            if win_prob_model:
                try:
                    features_df = pd.DataFrame([{
                        'score_diff': score_diff,
                        'seconds_remaining': seconds_remaining,
                        'period': min(period, 3),
                        'manpower_diff': 0,
                        'xg_diff': xg_diff,
                        'shots_diff': shots_diff
                    }])
                    home_prob = float(win_prob_model.predict_proba(features_df)[0][1]) * 100
                except Exception:
                    logit = 0.14 + (score_diff * 1.35) + (xg_diff * 0.55) + (shots_diff * 0.05)
                    home_prob = (1.0 / (1.0 + np.exp(-logit))) * 100
            else:
                logit = 0.14 + (score_diff * 1.35) + (xg_diff * 0.55) + (shots_diff * 0.05)
                home_prob = (1.0 / (1.0 + np.exp(-logit))) * 100

            home_prob = min(99.5, max(0.5, round(home_prob, 1)))
            return {"homeProb": home_prob, "awayProb": round(100.0 - home_prob, 1)}

        return None
    except Exception:
        return None


def _format_zone_label(zone_code: Optional[str]) -> str:
    if not zone_code:
        return ""
    z = str(zone_code).upper()
    if z == "O":
        return "Offensive Zone"
    if z == "D":
        return "Defensive Zone"
    if z == "N":
        return "Neutral Zone"
    return ""


def _format_period_label(period_num: int, period_type: str = "") -> str:
    pt = (period_type or "").upper()
    if pt == "SO" or period_num >= 5:
        return "SO"
    if pt == "OT" or period_num == 4:
        return "OT"
    return f"P{period_num}"


def _format_period_ordinal(period_num: int, period_type: str = "") -> str:
    pt = (period_type or "").upper()
    if pt == "SO" or period_num >= 5:
        return "Shootout"
    if pt == "OT" or period_num == 4:
        return "Overtime"
    if period_num == 1:
        return "1st Period"
    if period_num == 2:
        return "2nd Period"
    if period_num == 3:
        return "3rd Period"
    return f"Period {period_num}"


def _clean_reason(raw: Optional[str]) -> str:
    if not raw:
        return ""
    return str(raw).replace("-", " ").strip().title()


def build_play_feed(
    plays: List[Dict[str, Any]],
    roster_map: Dict[int, Dict[str, Any]],
    home_id: Optional[int],
    home_abbr: str,
    away_id: Optional[int],
    away_abbr: str,
) -> List[Dict[str, Any]]:
    """
    Convert raw NHL play-by-play events into an Apple Sports-style feed,
    sorted with the most recent action at index 0.
    """
    feed: List[Dict[str, Any]] = []

    def player_name(pid: Optional[int], fallback: str = "Player") -> str:
        if not pid:
            return fallback
        info = roster_map.get(pid)
        return info.get("name") or fallback if info else fallback

    def player_headshot(pid: Optional[int]) -> Optional[str]:
        if not pid:
            return None
        info = roster_map.get(pid)
        return info.get("headshot") if info else f"https://assets.nhle.com/mugs/nhl/latest/{pid}.png"

    for idx, play in enumerate(plays):
        event_type = play.get("typeDescKey") or ""
        if not event_type:
            continue

        details = play.get("details") or {}
        pdesc = play.get("periodDescriptor") or {}
        period_num = int(pdesc.get("number") or 1)
        period_type = str(pdesc.get("periodType") or "REG")
        period_label = _format_period_label(period_num, period_type)
        period_ordinal = _format_period_ordinal(period_num, period_type)

        time_in_period = play.get("timeInPeriod") or ""
        time_remaining = play.get("timeRemaining") or ""
        event_id = play.get("eventId") if play.get("eventId") is not None else idx
        sort_order = play.get("sortOrder") if play.get("sortOrder") is not None else idx

        owner_id = details.get("eventOwnerTeamId")
        team_abbr = ""
        if owner_id is not None:
            if owner_id == home_id:
                team_abbr = home_abbr
            elif owner_id == away_id:
                team_abbr = away_abbr

        zone_label = _format_zone_label(details.get("zoneCode"))
        shot_type = _clean_reason(details.get("shotType"))
        headline = ""
        subtext = ""
        category = "other"
        is_key = False
        primary_pid: Optional[int] = None

        if event_type == "goal":
            category = "goal"
            is_key = True
            scorer_id = details.get("scoringPlayerId")
            primary_pid = scorer_id
            scorer = player_name(scorer_id, "Goal")
            a1 = details.get("assist1PlayerId")
            a2 = details.get("assist2PlayerId")
            assists = [player_name(a) for a in (a1, a2) if a]
            shot_str = f" ({shot_type.lower()} shot)" if shot_type else ""
            headline = f"GOAL — {scorer} scores{shot_str}"
            parts = []
            if assists:
                parts.append(f"Assists: {', '.join(assists)}")
            else:
                parts.append("Unassisted")
            a_sc = details.get("awayScore")
            h_sc = details.get("homeScore")
            if a_sc is not None and h_sc is not None and away_abbr and home_abbr:
                parts.append(f"{away_abbr} {a_sc} – {h_sc} {home_abbr}")
            subtext = " · ".join(parts)

        elif event_type == "faceoff":
            category = "faceoff"
            winner_id = details.get("winningPlayerId")
            loser_id = details.get("losingPlayerId")
            primary_pid = winner_id
            winner = player_name(winner_id)
            if loser_id:
                loser = player_name(loser_id)
                headline = f"{winner} won faceoff vs {loser}"
            else:
                headline = f"{winner} won faceoff"
            subtext = zone_label

        elif event_type == "shot-on-goal":
            category = "shot"
            shooter_id = details.get("shootingPlayerId")
            goalie_id = details.get("goalieInNetId")
            primary_pid = shooter_id
            shooter = player_name(shooter_id)
            shot_lbl = f"{shot_type.lower()} shot" if shot_type else "shot"
            if goalie_id:
                goalie = player_name(goalie_id)
                headline = f"{shooter} {shot_lbl} saved by {goalie}"
            else:
                headline = f"{shooter} {shot_lbl} on goal"
            subtext = zone_label

        elif event_type == "missed-shot":
            category = "shot"
            shooter_id = details.get("shootingPlayerId")
            primary_pid = shooter_id
            shooter = player_name(shooter_id)
            reason = _clean_reason(details.get("reason")).lower()
            shot_lbl = f"{shot_type.lower()} shot" if shot_type else "shot"
            headline = f"{shooter} missed {shot_lbl}" + (f" ({reason})" if reason else "")
            subtext = zone_label

        elif event_type == "blocked-shot":
            category = "shot"
            blocker_id = details.get("blockingPlayerId")
            shooter_id = details.get("shootingPlayerId")
            primary_pid = blocker_id or shooter_id
            blocker = player_name(blocker_id)
            shooter = player_name(shooter_id)
            if blocker_id and shooter_id:
                headline = f"{blocker} blocked shot by {shooter}"
            elif blocker_id:
                headline = f"{blocker} blocked shot"
            else:
                headline = f"{shooter} shot blocked"
            subtext = zone_label

        elif event_type == "hit":
            category = "hit"
            hitter_id = details.get("hittingPlayerId")
            hittee_id = details.get("hitteePlayerId")
            primary_pid = hitter_id
            hitter = player_name(hitter_id)
            if hittee_id:
                headline = f"{hitter} hit {player_name(hittee_id)}"
            else:
                headline = f"{hitter} delivered a hit"
            subtext = zone_label

        elif event_type == "penalty":
            category = "penalty"
            is_key = True
            comm_id = details.get("committedByPlayerId") or details.get("servedByPlayerId")
            drawn_id = details.get("drawnByPlayerId")
            primary_pid = comm_id
            infraction = _clean_reason(details.get("descKey") or "penalty")
            duration = details.get("duration") or 2
            if comm_id:
                headline = f"{player_name(comm_id)} — {duration} min {infraction}"
            else:
                headline = f"{team_abbr or 'Team'} bench penalty — {duration} min {infraction}"
            parts = []
            if drawn_id:
                parts.append(f"Drawn by {player_name(drawn_id)}")
            if zone_label:
                parts.append(zone_label)
            subtext = " · ".join(parts)

        elif event_type == "takeaway":
            category = "turnover"
            pid = details.get("playerId")
            primary_pid = pid
            headline = f"{player_name(pid)} takeaway"
            subtext = zone_label

        elif event_type == "giveaway":
            category = "turnover"
            pid = details.get("playerId")
            primary_pid = pid
            headline = f"{player_name(pid)} giveaway"
            subtext = zone_label

        elif event_type == "stoppage":
            category = "stoppage"
            r1 = _clean_reason(details.get("reason"))
            r2 = _clean_reason(details.get("secondaryReason"))
            reason_text = f"{r1} ({r2})" if (r1 and r2 and r1.lower() != r2.lower()) else (r1 or r2 or "Whistle")
            headline = f"Play stopped — {reason_text}"

        elif event_type == "delayed-penalty":
            category = "penalty"
            is_key = True
            headline = f"Delayed penalty on {team_abbr or 'team'}"

        elif event_type == "period-start":
            category = "period"
            is_key = True
            headline = f"Start of {period_ordinal}"

        elif event_type == "period-end":
            category = "period"
            is_key = True
            headline = f"End of {period_ordinal}"

        elif event_type == "game-end":
            category = "period"
            is_key = True
            headline = "End of Game"

        elif event_type == "shootout-complete":
            category = "period"
            is_key = True
            headline = "Shootout Complete"

        else:
            headline = _clean_reason(event_type)
            subtext = zone_label

        feed.append({
            "id": event_id,
            "sortOrder": sort_order,
            "type": event_type,
            "category": category,
            "isKeyEvent": is_key,
            "period": period_num,
            "periodType": period_type,
            "periodLabel": period_label,
            "timeInPeriod": time_in_period,
            "timeRemaining": time_remaining,
            "teamId": owner_id,
            "teamAbbr": team_abbr,
            "headline": headline,
            "subtext": subtext,
            "playerName": player_name(primary_pid, "") if primary_pid else "",
            "playerHeadshot": player_headshot(primary_pid),
            "zoneCode": details.get("zoneCode"),
        })

    # Most recent action at the top
    feed.sort(key=lambda item: (item["sortOrder"], item["id"]), reverse=True)
    return feed


async def fetch_game_live_payload(gid: str, force_fresh: bool = False, light_mode: bool = False) -> Dict[str, Any]:
    pbp_key = f"xg_{gid}"
    box_key = f"box_{gid}"

    if not force_fresh:
        # Check SQLite for finished game (only use if it already includes playByPlay)
        persistent_pbp = get_cached_game(pbp_key)
        persistent_box = get_cached_game(box_key)
        if persistent_pbp and len(persistent_pbp.get("shots", [])) > 0 and "playByPlay" in persistent_pbp:
            return {
                "shots": persistent_pbp.get("shots", []),
                "playByPlay": persistent_pbp.get("playByPlay", []),
                "winProbability": persistent_pbp.get("winProbability"),
                "gameState": persistent_pbp.get("gameState", "FINAL"),
                "clock": persistent_box.get("clock") if persistent_box else persistent_pbp.get("clock"),
                "periodDescriptor": persistent_box.get("periodDescriptor") if persistent_box else persistent_pbp.get("periodDescriptor"),
                "timeouts": persistent_pbp.get("timeouts", {"homeRemaining": 1, "awayRemaining": 1}),
                "powerPlay": persistent_pbp.get("powerPlay") or {"hasPowerPlay": False, "advantage": "5-on-5", "ppTeamAbbr": "", "shortHandedTeamAbbr": ""},
                "boxscore": persistent_box or {}
            }

        cached_pbp = cache.get(pbp_key)
        cached_box = cache.get(box_key)
        if cached_pbp and cached_box and "playByPlay" in cached_pbp:
            return {
                "shots": cached_pbp.get("shots", []),
                "playByPlay": cached_pbp.get("playByPlay", []),
                "winProbability": cached_pbp.get("winProbability"),
                "gameState": cached_pbp.get("gameState", "FUT"),
                "clock": cached_box.get("clock") or cached_pbp.get("clock"),
                "periodDescriptor": cached_box.get("periodDescriptor") or cached_pbp.get("periodDescriptor"),
                "timeouts": cached_pbp.get("timeouts", {"homeRemaining": 1, "awayRemaining": 1}),
                "powerPlay": cached_pbp.get("powerPlay") or {"hasPowerPlay": False, "advantage": "5-on-5", "ppTeamAbbr": "", "shortHandedTeamAbbr": ""},
                "boxscore": cached_box
            }

    pbp_url = f"https://api-web.nhle.com/v1/gamecenter/{gid}/play-by-play"
    box_url = f"https://api-web.nhle.com/v1/gamecenter/{gid}/boxscore"

    cached_box_existing = cache.get(box_key) or get_cached_game(box_key)
    fetch_box = (not light_mode) or (cached_box_existing is None)

    if fetch_box:
        pbp_res, box_res = await asyncio.gather(
            nhl_get(pbp_url),
            nhl_get(box_url),
            return_exceptions=True
        )
    else:
        try:
            pbp_res = await nhl_get(pbp_url)
        except Exception as exc:
            pbp_res = exc
        box_res = None

    # If the NHL play-by-play request transiently failed, fall back to cached data
    # instead of returning empty shots/playByPlay and wiping out clients.
    pbp_ok = (not isinstance(pbp_res, Exception)) and (pbp_res.status_code == 200)
    if not pbp_ok:
        fallback_pbp = cache.get(pbp_key) or get_cached_game(pbp_key)
        fallback_box = cache.get(box_key) or get_cached_game(box_key) or {}
        if fallback_pbp:
            return {
                "shots": fallback_pbp.get("shots", []),
                "playByPlay": fallback_pbp.get("playByPlay", []),
                "winProbability": fallback_pbp.get("winProbability"),
                "gameState": fallback_pbp.get("gameState", fallback_box.get("gameState", "FUT")),
                "clock": fallback_box.get("clock") or fallback_pbp.get("clock"),
                "periodDescriptor": fallback_box.get("periodDescriptor") or fallback_pbp.get("periodDescriptor"),
                "timeouts": fallback_pbp.get("timeouts", {"homeRemaining": 1, "awayRemaining": 1}),
                "powerPlay": fallback_pbp.get("powerPlay") or {"hasPowerPlay": False, "advantage": "5-on-5", "ppTeamAbbr": "", "shortHandedTeamAbbr": ""},
                "boxscore": fallback_box,
            }
        if force_fresh:
            return {}

    box_data = dict(cached_box_existing) if isinstance(cached_box_existing, dict) else {}
    game_state = box_data.get("gameState", "FUT")
    if box_res is not None and not isinstance(box_res, Exception) and box_res.status_code == 200:
        box_data = fix_double_encoding(box_res.json())
        game_state = box_data.get("gameState", "FUT")
        ttl = 5 if game_state in ["LIVE", "CRIT"] else 60
        cache.set(box_key, box_data, ttl=ttl)
        if game_state in ["FINAL", "OFF"] and (box_data.get("boxscore") or box_data.get("playerByGameStats")):
            save_cached_game(box_key, game_state, box_data)

    processed_shots = []
    play_feed = []
    win_prob = None
    timeouts_data = {"homeRemaining": 1, "awayRemaining": 1}
    power_play_data = {"hasPowerPlay": False, "advantage": "5-on-5", "ppTeamAbbr": "", "shortHandedTeamAbbr": ""}

    if not isinstance(pbp_res, Exception) and pbp_res.status_code == 200:
        pbp_data = fix_double_encoding(pbp_res.json())
        game_state = pbp_data.get("gameState", game_state)
        plays = pbp_data.get('plays', [])

        # Keep box_data score, SOG, clock & gameState fresh directly from play-by-play in light_mode
        if isinstance(pbp_data.get("homeTeam"), dict):
            if not isinstance(box_data.get("homeTeam"), dict):
                box_data["homeTeam"] = {}
            box_data["homeTeam"].update({
                k: v for k, v in pbp_data["homeTeam"].items()
                if k in ("id", "abbrev", "name", "placeName", "commonName", "score", "sog")
            })
        if isinstance(pbp_data.get("awayTeam"), dict):
            if not isinstance(box_data.get("awayTeam"), dict):
                box_data["awayTeam"] = {}
            box_data["awayTeam"].update({
                k: v for k, v in pbp_data["awayTeam"].items()
                if k in ("id", "abbrev", "name", "placeName", "commonName", "score", "sog")
            })
        if pbp_data.get("clock"):
            box_data["clock"] = pbp_data["clock"]
        if pbp_data.get("periodDescriptor"):
            box_data["periodDescriptor"] = pbp_data["periodDescriptor"]
        box_data["gameState"] = game_state

        processed_shots = process_game_plays(plays)

        if processed_shots and model:
            df_features = pd.DataFrame(processed_shots)
            features = ['distance', 'angle', 'is_rebound', 'is_rush', 'crossed_royal_road', 'is_5v5', 'shot_type']
            X = df_features[features].copy()
            X['shot_type'] = (
                X['shot_type']
                .fillna('unknown')
                .str.lower()
                .apply(lambda x: x if x in SHOT_TYPE_CATEGORIES else 'unknown')
                .astype(pd.CategoricalDtype(categories=SHOT_TYPE_CATEGORIES, ordered=False))
            )
            probabilities = model.predict_proba(X)[:, 1]
            for idx, prob in enumerate(probabilities):
                processed_shots[idx]['xg'] = float(prob)

        home_id = pbp_data.get("homeTeam", {}).get("id") or box_data.get("homeTeam", {}).get("id")
        away_id = pbp_data.get("awayTeam", {}).get("id") or box_data.get("awayTeam", {}).get("id")
        home_abbr = pbp_data.get("homeTeam", {}).get("abbrev", "") or box_data.get("homeTeam", {}).get("abbrev", "")
        away_abbr = pbp_data.get("awayTeam", {}).get("abbrev", "") or box_data.get("awayTeam", {}).get("abbrev", "")

        win_prob = compute_win_probability(
            processed_shots=processed_shots,
            plays=plays,
            home_team_id=home_id,
            away_team_id=away_id,
            home_abbrev=home_abbr,
            away_abbrev=away_abbr,
            game_state=game_state
        )

        pbp_clock = pbp_data.get("clock")
        pbp_period = pbp_data.get("periodDescriptor")
        clock = pbp_clock or box_data.get("clock")
        period_descriptor = pbp_period or box_data.get("periodDescriptor")

        # Parse timeouts
        home_timeout_used = False
        away_timeout_used = False
        for p in plays:
            if p.get("typeDescKey") == "stoppage":
                det = p.get("details", {})
                r1 = str(det.get("reason", "")).lower()
                r2 = str(det.get("secondaryReason", "")).lower()
                if "home-timeout" in r1 or "home-timeout" in r2:
                    home_timeout_used = True
                elif "visitor-timeout" in r1 or "visitor-timeout" in r2 or "away-timeout" in r1:
                    away_timeout_used = True

        timeouts_data = {
            "homeRemaining": 0 if home_timeout_used else 1,
            "awayRemaining": 0 if away_timeout_used else 1
        }

        # Parse roster map for player details & headshots
        roster_map = {}
        for r in pbp_data.get("rosterSpots", []):
            pid = r.get("playerId")
            if pid:
                fn = r.get("firstName", {}).get("default", "") if isinstance(r.get("firstName"), dict) else str(r.get("firstName", ""))
                ln = r.get("lastName", {}).get("default", "") if isinstance(r.get("lastName"), dict) else str(r.get("lastName", ""))
                name = f"{fn} {ln}".strip()
                headshot = r.get("headshot") or f"https://assets.nhle.com/mugs/nhl/latest/{pid}.png"
                roster_map[pid] = {
                    "name": name,
                    "sweaterNumber": r.get("sweaterNumber"),
                    "positionCode": r.get("positionCode"),
                    "headshot": headshot
                }

        # Build Apple Sports-style live play-by-play feed (most recent at top)
        play_feed = build_play_feed(
            plays=plays,
            roster_map=roster_map,
            home_id=home_id,
            home_abbr=home_abbr,
            away_id=away_id,
            away_abbr=away_abbr,
        )

        # Parse manpower & active penalties / misconducts / ejections
        # Scan backwards for the most recent play with a valid 4-digit situationCode
        sit_code = "1551"
        for p in reversed(plays):
            sc = str(p.get("situationCode", ""))
            if len(sc) == 4 and sc.isdigit():
                sit_code = sc
                break

        away_skaters = int(sit_code[1])
        home_skaters = int(sit_code[2])

        has_pp = False
        pp_abbr = ""
        pp_id = None
        sh_abbr = ""
        sh_id = None
        advantage = f"{home_skaters}-on-{away_skaters}"
        is_four_on_four = (away_skaters == 4 and home_skaters == 4)

        if home_skaters > away_skaters:
            has_pp = True
            pp_abbr = home_abbr
            pp_id = home_id
            sh_abbr = away_abbr
            sh_id = away_id
            advantage = f"{home_skaters}-on-{away_skaters}"
        elif away_skaters > home_skaters:
            has_pp = True
            pp_abbr = away_abbr
            pp_id = away_id
            sh_abbr = home_abbr
            sh_id = home_id
            advantage = f"{away_skaters}-on-{home_skaters}"
        elif is_four_on_four:
            advantage = "4-on-4"
        elif away_skaters == 3 and home_skaters == 3:
            advantage = "3-on-3"
        else:
            advantage = "5-on-5"

        clock_running = bool(clock.get("running", False)) if clock else False
        in_intermission = bool(clock.get("inIntermission", False)) if clock else False

        def _abs_game_seconds(p_num: int, time_in_period_sec: int) -> int:
            return max(0, (max(1, p_num) - 1) * 1200 + max(0, time_in_period_sec))

        # Compute current absolute game elapsed time (freeze at end of period during intermission!)
        curr_period = period_descriptor.get("number", 1) if period_descriptor else 1
        curr_period_type = period_descriptor.get("periodType", "REG") if period_descriptor else "REG"
        period_len = 300 if (curr_period_type == "OT" and curr_period == 4) else 1200

        if in_intermission:
            # During intermission, NHL clock.secondsRemaining is the 18-minute intermission timer,
            # NOT the period game clock. The completed period's elapsed time is exactly period_len.
            curr_time_sec = period_len
        elif clock and (clock.get("secondsRemaining") is not None or clock.get("timeRemaining")):
            rem_sec = clock.get("secondsRemaining")
            if rem_sec is None:
                rem_sec = time_to_seconds(clock.get("timeRemaining", "20:00"))
            curr_time_sec = max(0, period_len - int(rem_sec))
        elif plays:
            last_p = plays[-1]
            curr_period = last_p.get("periodDescriptor", {}).get("number", curr_period)
            curr_time_sec = time_to_seconds(last_p.get("timeInPeriod", "00:00"))
        else:
            curr_time_sec = 0

        curr_abs_sec = _abs_game_seconds(curr_period, curr_time_sec)

        active_penalties: List[Dict[str, Any]] = []
        misconducts_list: List[Dict[str, Any]] = []

        if game_state in ["LIVE", "CRIT", "FINAL", "OFF", "OVER"]:
            # First pass: identify coincidental penalties (same timestamp & duration on opposite teams)
            pen_timestamp_teams: Dict[tuple, Set[int]] = defaultdict(set)
            for p in plays:
                if p.get("typeDescKey") == "penalty":
                    det = p.get("details", {})
                    dur = int(det.get("duration", 0) or 0)
                    t_code = str(det.get("typeCode", "")).upper()
                    if dur in (2, 4, 5) and t_code not in ("MIS", "GAM", "MAT", "PS"):
                        key = (p.get("periodDescriptor", {}).get("number", 1), p.get("timeInPeriod", ""), dur)
                        tid = det.get("eventOwnerTeamId")
                        if tid:
                            pen_timestamp_teams[key].add(tid)

            # Second pass: chronologically simulate penalties & power-play goals
            tracked_box_pens: List[Dict[str, Any]] = []

            for p in plays:
                p_type = p.get("typeDescKey")
                p_num = p.get("periodDescriptor", {}).get("number", 1)
                p_time_str = p.get("timeInPeriod", "00:00")
                p_time_sec = time_to_seconds(p_time_str)
                p_abs = _abs_game_seconds(p_num, p_time_sec)

                if p_type == "penalty":
                    det = p.get("details", {})
                    t_code = str(det.get("typeCode", "")).upper()
                    desc_k = str(det.get("descKey", "minor-penalty"))
                    desc_lower = desc_k.lower()
                    infraction = desc_k.replace("-", " ").title()
                    duration = int(det.get("duration", 2) or 0)
                    event_team = det.get("eventOwnerTeamId")
                    team_abbr = home_abbr if event_team == home_id else (away_abbr if event_team == away_id else "")

                    pid = det.get("committedByPlayerId") or det.get("servedByPlayerId")
                    player_info = roster_map.get(pid, {}) if pid else {}
                    p_name = player_info.get("name") or ("Bench Minor" if t_code == "BEN" else "Penalized Player")
                    p_headshot = player_info.get("headshot") or (f"https://assets.nhle.com/mugs/nhl/latest/{pid}.png" if pid else "")

                    # Penalty shots don't send anyone to the box
                    if t_code == "PS" or duration == 0:
                        continue

                    # Ejections (Game Misconduct / Match Penalty) stay visible for the game
                    is_ejection = (
                        t_code in ("GAM", "MAT")
                        or "game-misconduct" in desc_lower
                        or "match" in desc_lower
                    )
                    if is_ejection:
                        misconducts_list.append({
                            "eventId": p.get("eventId"),
                            "playerId": pid or 0,
                            "playerName": p_name,
                            "sweaterNumber": player_info.get("sweaterNumber"),
                            "positionCode": player_info.get("positionCode"),
                            "headshot": p_headshot,
                            "teamId": event_team,
                            "teamAbbr": team_abbr,
                            "infraction": infraction,
                            "durationMinutes": duration or 10,
                            "category": "ejection",
                            "isEjection": True,
                            "period": p_num,
                            "timeInPeriod": p_time_str,
                        })
                        continue

                    # 10-minute personal misconduct (doesn't put team shorthanded)
                    is_misconduct = (
                        t_code == "MIS"
                        or duration >= 10
                        or "misconduct" in desc_lower
                    )
                    if is_misconduct:
                        elapsed_mis = max(0, curr_abs_sec - p_abs)
                        rem_mis = max(0, duration * 60 - elapsed_mis)
                        if game_state in ["LIVE", "CRIT"] and rem_mis > 0:
                            misconducts_list.append({
                                "eventId": p.get("eventId"),
                                "playerId": pid or 0,
                                "playerName": p_name,
                                "sweaterNumber": player_info.get("sweaterNumber"),
                                "positionCode": player_info.get("positionCode"),
                                "headshot": p_headshot,
                                "teamId": event_team,
                                "teamAbbr": team_abbr,
                                "infraction": infraction,
                                "durationMinutes": duration,
                                "category": "misconduct",
                                "isEjection": False,
                                "timeRemaining": f"{rem_mis // 60:02d}:{rem_mis % 60:02d}",
                                "secondsRemaining": rem_mis,
                                "period": p_num,
                                "timeInPeriod": p_time_str,
                            })
                        continue

                    # Standard box penalties (2m minor, 4m double minor, 5m major)
                    if game_state not in ["LIVE", "CRIT"]:
                        continue

                    ts_key = (p_num, p_time_str, duration)
                    is_coincidental = len(pen_timestamp_teams.get(ts_key, set())) >= 2
                    is_major = (t_code == "MAJ" or duration == 5)

                    tracked_box_pens.append({
                        "eventId": p.get("eventId"),
                        "playerId": pid or 0,
                        "playerName": p_name,
                        "sweaterNumber": player_info.get("sweaterNumber"),
                        "positionCode": player_info.get("positionCode"),
                        "headshot": p_headshot,
                        "teamId": event_team,
                        "teamAbbr": team_abbr,
                        "infraction": infraction,
                        "durationMinutes": duration,
                        "effectiveDurationSec": duration * 60,
                        "startAbsSec": p_abs,
                        "isMajor": is_major,
                        "isCoincidental": is_coincidental,
                        "category": "major" if is_major else ("double-minor" if duration == 4 else "minor"),
                        "terminated": False,
                    })

                elif p_type == "goal" and game_state in ["LIVE", "CRIT"]:
                    det = p.get("details", {})
                    scoring_team = det.get("eventOwnerTeamId")
                    g_sit = str(p.get("situationCode", ""))
                    is_ppg = False
                    if len(g_sit) == 4 and g_sit.isdigit():
                        g_away = int(g_sit[1])
                        g_home = int(g_sit[2])
                        if scoring_team == home_id and g_home > g_away:
                            is_ppg = True
                        elif scoring_team == away_id and g_away > g_home:
                            is_ppg = True

                    if is_ppg:
                        # Terminate oldest active non-major, non-coincidental minor for the defending team
                        for pen in tracked_box_pens:
                            if pen["terminated"] or pen["teamId"] == scoring_team:
                                continue
                            if pen["isMajor"] or pen["isCoincidental"]:
                                continue
                            elapsed_at_goal = p_abs - pen["startAbsSec"]
                            if elapsed_at_goal < 0 or elapsed_at_goal >= pen["effectiveDurationSec"]:
                                continue
                            if pen["durationMinutes"] == 4 and pen["effectiveDurationSec"] == 240:
                                # Double minor: PPG in first 2 min cancels first 2-min segment;
                                # PPG in second 2 min cancels the rest.
                                if elapsed_at_goal < 120:
                                    pen["effectiveDurationSec"] = 120
                                    pen["durationMinutes"] = 2
                                    pen["startAbsSec"] = p_abs
                                else:
                                    pen["terminated"] = True
                            else:
                                pen["terminated"] = True
                            break

            # Collect currently unexpired box penalties
            for pen in tracked_box_pens:
                if pen["terminated"]:
                    continue
                elapsed = max(0, curr_abs_sec - pen["startAbsSec"])
                rem_sec = max(0, pen["effectiveDurationSec"] - elapsed)
                if rem_sec <= 0:
                    continue
                m = rem_sec // 60
                s = rem_sec % 60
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
                    "timeRemaining": f"{m:02d}:{s:02d}",
                    "secondsRemaining": rem_sec,
                    "isMajor": pen["isMajor"],
                    "isCoincidental": pen["isCoincidental"],
                    "category": pen["category"],
                })

            # Sort soonest-to-expire first
            active_penalties.sort(key=lambda x: x["secondsRemaining"])

        # Reconcile hasPowerPlay with active non-coincidental shorthanded penalties
        sh_active = [p for p in active_penalties if p.get("teamId") == sh_id] if has_pp else []
        if has_pp and not sh_active:
            has_pp = False
            pp_abbr = ""
            pp_id = None
            sh_abbr = ""
            sh_id = None
            if not is_four_on_four:
                advantage = "5-on-5"

        active_penalty = (sh_active[0] if sh_active else (active_penalties[0] if active_penalties else None))

        power_play_data = {
            "hasPowerPlay": has_pp and len(sh_active) > 0,
            "ppTeamAbbr": pp_abbr if has_pp else "",
            "ppTeamId": pp_id if has_pp else None,
            "advantage": advantage,
            "shortHandedTeamAbbr": sh_abbr if has_pp else "",
            "shortHandedTeamId": sh_id if has_pp else None,
            "awaySkaters": away_skaters,
            "homeSkaters": home_skaters,
            "isFourOnFour": is_four_on_four,
            "clockRunning": clock_running,
            "inIntermission": in_intermission,
            "penalty": active_penalty,
            "penalties": active_penalties,
            "misconducts": misconducts_list,
        }

        # Parse shootout attempts (periodType == "SO")
        so_away_attempts: List[Dict[str, Any]] = []
        so_home_attempts: List[Dict[str, Any]] = []
        so_away_goals = 0
        so_home_goals = 0
        is_so_period = bool(
            (period_descriptor and str(period_descriptor.get("periodType", "")).upper() == "SO")
            or any(str(p.get("periodDescriptor", {}).get("periodType", "")).upper() == "SO" for p in plays)
        )
        for p in plays:
            if str(p.get("periodDescriptor", {}).get("periodType", "")).upper() != "SO":
                continue
            ptype = p.get("typeDescKey")
            if ptype not in ("goal", "shot-on-goal", "missed-shot"):
                continue
            det = p.get("details", {})
            ev_team = det.get("eventOwnerTeamId")
            pid = det.get("scoringPlayerId") or det.get("shootingPlayerId")
            pinfo = roster_map.get(pid, {}) if pid else {}
            is_so_goal = ptype == "goal"
            attempt = {
                "eventId": p.get("eventId"),
                "playerId": pid or 0,
                "playerName": pinfo.get("name", "Shooter"),
                "sweaterNumber": pinfo.get("sweaterNumber"),
                "headshot": pinfo.get("headshot") or (f"https://assets.nhle.com/mugs/nhl/latest/{pid}.png" if pid else ""),
                "result": "goal" if is_so_goal else "miss",
                "shotType": det.get("shotType", ""),
            }
            if ev_team == home_id:
                attempt["round"] = len(so_home_attempts) + 1
                so_home_attempts.append(attempt)
                if is_so_goal:
                    so_home_goals += 1
            elif ev_team == away_id:
                attempt["round"] = len(so_away_attempts) + 1
                so_away_attempts.append(attempt)
                if is_so_goal:
                    so_away_goals += 1

        shootout_data = {
            "isShootout": bool(is_so_period or so_away_attempts or so_home_attempts),
            "awayGoals": so_away_goals,
            "homeGoals": so_home_goals,
            "awayAttempts": so_away_attempts,
            "homeAttempts": so_home_attempts,
        }

        pbp_result = fix_double_encoding({
            "shots": processed_shots,
            "playByPlay": play_feed,
            "winProbability": win_prob,
            "gameState": game_state,
            "clock": clock,
            "periodDescriptor": period_descriptor,
            "timeouts": timeouts_data,
            "powerPlay": power_play_data,
            "shootout": shootout_data,
        })

        ttl = 3 if game_state in ["LIVE", "CRIT"] else 60
        cache.set(pbp_key, pbp_result, ttl=ttl)

        if game_state in ["FINAL", "OFF", "OVER"] and (len(processed_shots) > 0 or len(play_feed) > 0):
            save_cached_game(pbp_key, game_state, pbp_result)
    else:
        clock = box_data.get("clock")
        period_descriptor = box_data.get("periodDescriptor")

    if game_state in ["LIVE", "CRIT"]:
        b_away = box_data.get("awayTeam") or {}
        b_home = box_data.get("homeTeam") or {}
        b_away_abbr = b_away.get("abbrev") or ""
        b_home_abbr = b_home.get("abbrev") or ""
        if b_away_abbr and b_home_abbr and play_feed:
            asyncio.create_task(
                dispatch_feed_event_pushes(
                    gid,
                    b_away_abbr,
                    b_home_abbr,
                    int(b_away.get("score") or 0),
                    int(b_home.get("score") or 0),
                    play_feed,
                )
            )

    return {
        "shots": processed_shots,
        "playByPlay": play_feed,
        "winProbability": win_prob,
        "gameState": game_state,
        "clock": clock,
        "periodDescriptor": period_descriptor,
        "timeouts": timeouts_data,
        "powerPlay": power_play_data,
        "shootout": shootout_data if "shootout_data" in locals() else None,
        "boxscore": box_data
    }


async def _do_fetch_schedule_with_scores(date: str) -> Dict[str, Any]:
    cache_key = f"schedule_{date}"
    sched_url = f"https://api-web.nhle.com/v1/schedule/{date}"
    score_url = f"https://api-web.nhle.com/v1/score/{date}"

    sched_res, score_res = await asyncio.gather(
        nhl_get(sched_url),
        nhl_get(score_url),
        return_exceptions=True
    )

    sched_data = None
    if not isinstance(sched_res, Exception) and sched_res.status_code == 200:
        try:
            sched_data = sched_res.json()
        except Exception:
            sched_data = None

    # Fallback: if schedule/{date} failed, check if schedule_now cache already has this date
    if not sched_data:
        cached_week = cache.get("schedule_now")
        if cached_week and any(d.get("date") == date for d in cached_week.get("gameWeek", [])):
            sched_data = cached_week

    if not sched_data:
        raise HTTPException(status_code=503, detail="Could not load schedule from NHL API.")

    game_week = sched_data.get("gameWeek", [])
    day = next((d for d in game_week if d.get("date") == date), None)
    games = day.get("games", []) if day else []

    score_games = {}
    if not isinstance(score_res, Exception) and score_res.status_code == 200:
        try:
            for sg in score_res.json().get("games", []):
                score_games[sg.get("id")] = sg
        except Exception:
            pass

    any_active = False
    for g in games:
        gid = g.get("id")
        sg = score_games.get(gid)
        if sg:
            if sg.get("gameState"):
                g["gameState"] = sg["gameState"]
            if "awayTeam" in sg and "score" in sg["awayTeam"]:
                g.setdefault("awayTeam", {})["score"] = sg["awayTeam"]["score"]
            if "homeTeam" in sg and "score" in sg["homeTeam"]:
                g.setdefault("homeTeam", {})["score"] = sg["homeTeam"]["score"]
            if "awayTeam" in sg and "sog" in sg["awayTeam"]:
                g.setdefault("awayTeam", {})["sog"] = sg["awayTeam"]["sog"]
            if "homeTeam" in sg and "sog" in sg["homeTeam"]:
                g.setdefault("homeTeam", {})["sog"] = sg["homeTeam"]["sog"]
            if "clock" in sg:
                g["clock"] = sg["clock"]
            if "periodDescriptor" in sg:
                g["periodDescriptor"] = sg["periodDescriptor"]

        state = (g.get("gameState") or "").upper()
        if state in ["LIVE", "CRIT", "PRE"]:
            any_active = True

        pbp_key = f"xg_{gid}"
        cached_pbp = cache.get(pbp_key) or get_cached_game(pbp_key)
        if cached_pbp and cached_pbp.get("winProbability"):
            g["winProbability"] = cached_pbp["winProbability"]
        else:
            home_abbr = g.get("homeTeam", {}).get("abbrev", "")
            away_abbr = g.get("awayTeam", {}).get("abbrev", "")
            g["winProbability"] = estimate_game_win_prob(g, home_abbr, away_abbr)

    result = fix_double_encoding({
        "games": games,
        "gameWeek": game_week,
        "nextStartDate": sched_data.get("nextStartDate"),
        "previousStartDate": sched_data.get("previousStartDate")
    })

    ttl = 8 if any_active else 120
    cache.set(cache_key, result, ttl=ttl)
    return result


async def fetch_schedule_with_scores(date: str, force_fresh: bool = False) -> Dict[str, Any]:
    cache_key = f"schedule_{date}"
    if not force_fresh:
        cached = cache.get(cache_key)
        if cached:
            return cached
        key_lock = cache._get_lock(cache_key)
        async with key_lock:
            cached = cache.get(cache_key)
            if cached:
                return cached
            return await _do_fetch_schedule_with_scores(date)

    return await _do_fetch_schedule_with_scores(date)


@app.websocket("/ws/live")
async def websocket_live_endpoint(websocket: WebSocket):
    await live_sync_manager.connect(websocket)
    try:
        while True:
            data = await websocket.receive_json()
            await live_sync_manager.handle_client_message(websocket, data)
    except (WebSocketDisconnect, Exception):
        live_sync_manager.disconnect(websocket)


@app.get("/game/{game_id}")
async def get_live_game_xg(game_id: str):
    gid = str(game_id)
    persistent_cached = get_cached_game(f"xg_{gid}")
    if persistent_cached and len(persistent_cached.get("shots", [])) > 0 and "playByPlay" in persistent_cached:
        return persistent_cached

    cached = cache.get(f"xg_{gid}")
    if cached and "playByPlay" in cached:
        return cached

    payload = await fetch_game_live_payload(gid)
    res = {
        "shots": payload["shots"],
        "playByPlay": payload.get("playByPlay", []),
        "winProbability": payload["winProbability"],
        "gameState": payload["gameState"],
        "clock": payload.get("clock"),
        "periodDescriptor": payload.get("periodDescriptor"),
        "timeouts": payload.get("timeouts"),
        "powerPlay": payload.get("powerPlay"),
        "shootout": payload.get("shootout"),
    }
    await live_sync_manager.broadcast_to_game(gid, {
        "type": "game_update",
        "gameId": gid,
        "data": payload
    })
    return res


@app.get("/game/{game_id}/win-prob")
async def get_game_win_prob(game_id: str):
    gid = str(game_id)
    cached = cache.get(f"xg_{gid}")
    if cached and cached.get("winProbability") is not None:
        return cached["winProbability"]
    data = await get_live_game_xg(game_id)
    return data.get("winProbability", {})


@app.get("/game/{game_id}/insights")
async def get_game_insights(game_id: str):
    """
    Aggregates NHL right-rail, landing, and boxscore data for a game:
    - Period-by-period linescore (goals & SOG)
    - Team comparison stats (SOG, FO%, PP, Hits, Blocks, Giveaways, Takeaways, PIM)
    - Active / starting goalies (for live SV% & GSAx calculation)
    - Season series head-to-head
    - Three stars (post-game)
    - Head coaches (Behind the Bench)
    """
    gid = str(game_id)

    async def build_insights():
        rr_url = f"https://api-web.nhle.com/v1/gamecenter/{gid}/right-rail"
        land_url = f"https://api-web.nhle.com/v1/gamecenter/{gid}/landing"
        box_url = f"https://api-web.nhle.com/v1/gamecenter/{gid}/boxscore"

        rr_res, land_res, box_res = await asyncio.gather(
            nhl_get(rr_url),
            nhl_get(land_url),
            nhl_get(box_url),
            return_exceptions=True,
        )

        rr = fix_double_encoding(rr_res.json()) if not isinstance(rr_res, Exception) and rr_res.status_code == 200 else {}
        land = fix_double_encoding(land_res.json()) if not isinstance(land_res, Exception) and land_res.status_code == 200 else {}
        box = fix_double_encoding(box_res.json()) if not isinstance(box_res, Exception) and box_res.status_code == 200 else {}

        # 1. Linescore
        ls_raw = rr.get("linescore") or land.get("summary", {}).get("linescore") or {}
        by_period_raw = ls_raw.get("byPeriod") or []
        shots_by_period_raw = rr.get("shotsByPeriod") or []
        shots_map = {}
        for sp in shots_by_period_raw:
            pnum = sp.get("periodDescriptor", {}).get("number") or sp.get("period")
            if pnum is not None:
                shots_map[pnum] = {"away": sp.get("away", 0), "home": sp.get("home", 0)}

        by_period = []
        for bp in by_period_raw:
            pd_desc = bp.get("periodDescriptor") or {}
            pnum = pd_desc.get("number") or bp.get("period") or len(by_period) + 1
            ptype = pd_desc.get("periodType") or "REG"
            sp = shots_map.get(pnum, {})
            by_period.append({
                "period": pnum,
                "periodType": ptype,
                "awayGoals": bp.get("away", 0),
                "homeGoals": bp.get("home", 0),
                "awaySog": sp.get("away"),
                "homeSog": sp.get("home"),
            })

        ls_totals = ls_raw.get("totals") or {}
        away_team_box = box.get("awayTeam") or land.get("awayTeam") or {}
        home_team_box = box.get("homeTeam") or land.get("homeTeam") or {}

        linescore = {
            "byPeriod": by_period,
            "totals": {
                "awayGoals": ls_totals.get("away", away_team_box.get("score", 0)),
                "homeGoals": ls_totals.get("home", home_team_box.get("score", 0)),
                "awaySog": away_team_box.get("sog", 0),
                "homeSog": home_team_box.get("sog", 0),
            },
        }

        # 2. Team comparison stats
        team_stats_raw = rr.get("teamGameStats") or []
        team_stats: Dict[str, Any] = {}
        for item in team_stats_raw:
            cat = item.get("category")
            if cat:
                team_stats[cat] = {
                    "away": item.get("awayValue"),
                    "home": item.get("homeValue"),
                }

        # 3. Goalies (from boxscore playerByGameStats)
        def extract_goalies(side: str):
            pstats = (box.get("playerByGameStats") or {}).get(side) or {}
            glist = pstats.get("goalies") or []
            out = []
            for g in glist:
                toi = g.get("toi") or "00:00"
                sa_str = str(g.get("saveShotsAgainst") or "")
                saves, sa = 0, 0
                if "/" in sa_str:
                    parts = sa_str.split("/")
                    try:
                        saves = int(parts[0])
                        sa = int(parts[1])
                    except ValueError:
                        pass
                else:
                    saves = int(g.get("saves") or 0)
                    sa = int(g.get("shotsAgainst") or 0)
                ga = int(g.get("goalsAgainst") or max(0, sa - saves))
                sv_pct = g.get("savePctg")
                if sv_pct is None and sa > 0:
                    sv_pct = round(saves / sa, 3)
                pid = g.get("playerId")
                name_obj = g.get("name") or {}
                g_name = name_obj.get("default") if isinstance(name_obj, dict) else str(name_obj or "Goalie")
                out.append({
                    "playerId": pid,
                    "name": g_name,
                    "sweaterNumber": g.get("sweaterNumber"),
                    "headshot": f"https://assets.nhle.com/mugs/nhl/latest/{pid}.png" if pid else "",
                    "toi": toi,
                    "saves": saves,
                    "shotsAgainst": sa,
                    "goalsAgainst": ga,
                    "savePctg": float(sv_pct) if sv_pct is not None else None,
                    "starter": bool(g.get("starter")),
                    "decision": g.get("decision"),
                })
            # Prefer goalies who actually played (toi != 00:00) or are starter
            played = [g for g in out if g["toi"] != "00:00" or g["starter"]]
            return played or out[:1]

        goalies = {
            "away": extract_goalies("awayTeam"),
            "home": extract_goalies("homeTeam"),
        }

        # 4. Season series
        ss_wins = rr.get("seasonSeriesWins") or {}
        ss_games_raw = rr.get("seasonSeries") or []
        ss_games = []
        for sg in ss_games_raw:
            ss_games.append({
                "id": sg.get("id"),
                "date": sg.get("gameDate"),
                "gameState": sg.get("gameState"),
                "awayAbbr": (sg.get("awayTeam") or {}).get("abbrev"),
                "homeAbbr": (sg.get("homeTeam") or {}).get("abbrev"),
                "awayScore": (sg.get("awayTeam") or {}).get("score"),
                "homeScore": (sg.get("homeTeam") or {}).get("score"),
            })
        season_series = {
            "awayWins": ss_wins.get("awayTeamWins", 0),
            "homeWins": ss_wins.get("homeTeamWins", 0),
            "games": ss_games,
        }

        # 5. Three Stars (final games)
        stars_raw = (land.get("summary") or {}).get("threeStars") or []
        three_stars = []
        for st in stars_raw:
            name_obj = st.get("name") or {}
            s_name = name_obj.get("default") if isinstance(name_obj, dict) else str(name_obj or "")
            three_stars.append({
                "star": st.get("star"),
                "playerId": st.get("playerId"),
                "name": s_name,
                "teamAbbr": st.get("teamAbbrev"),
                "position": st.get("position"),
                "sweaterNo": st.get("sweaterNo"),
                "headshot": st.get("headshot"),
                "goals": st.get("goals"),
                "assists": st.get("assists"),
                "points": st.get("points"),
                "savePctg": st.get("savePctg"),
                "goalsAgainstAverage": st.get("goalsAgainstAverage"),
            })

        # 6. Head Coaches (Behind the Bench)
        gi = rr.get("gameInfo") or {}
        away_coach = ((gi.get("awayTeam") or {}).get("headCoach") or {}).get("default")
        home_coach = ((gi.get("homeTeam") or {}).get("headCoach") or {}).get("default")

        # 7. Scoring Summary (from landing)
        scoring_raw = (land.get("summary") or {}).get("scoring") or []
        scoring_summary = []
        for per in scoring_raw:
            pd_desc = per.get("periodDescriptor") or {}
            goals_list = []
            for g in per.get("goals") or []:
                first = (g.get("firstName") or {}).get("default", "")
                last = (g.get("lastName") or {}).get("default", "")
                assists = []
                for a in g.get("assists") or []:
                    a_name = (a.get("name") or {}).get("default") or f"{(a.get('firstName') or {}).get('default', '')} {(a.get('lastName') or {}).get('default', '')}".strip()
                    if a_name:
                        assists.append(a_name)
                goals_list.append({
                    "playerId": g.get("playerId"),
                    "scorer": f"{first} {last}".strip() or (g.get("name") or {}).get("default", "Goal"),
                    "headshot": g.get("headshot"),
                    "teamAbbr": (g.get("teamAbbrev") or {}).get("default", ""),
                    "timeInPeriod": g.get("timeInPeriod", ""),
                    "strength": g.get("strength", "ev"),
                    "goalsToDate": g.get("goalsToDate"),
                    "assists": assists,
                    "awayScore": g.get("awayScore"),
                    "homeScore": g.get("homeScore"),
                })
            scoring_summary.append({
                "period": pd_desc.get("number"),
                "periodType": pd_desc.get("periodType", "REG"),
                "goals": goals_list,
            })

        return {
            "gameId": gid,
            "linescore": linescore,
            "teamStats": team_stats,
            "goalies": goalies,
            "seasonSeries": season_series,
            "threeStars": three_stars,
            "scoringSummary": scoring_summary,
            "coaches": {"away": away_coach, "home": home_coach},
        }

    return await cache.get_or_set(f"insights_{gid}", build_insights, ttl=15)


@app.get("/team-rankings")
async def get_team_rankings():
    """
    Returns league-wide team stats & 1-32 rankings (PP%, PK%, GF/GP, GA/GP, FO%)
    from the official NHL Stats REST API for the current season.
    """
    async def fetch_rankings():
        standings_data = await get_standings_now()
        st_items = standings_data.get("standings", []) if isinstance(standings_data, dict) else []
        season_id = st_items[0].get("seasonId") if st_items else 20252026

        # Map teamId -> abbrev & fullName -> abbrev from standings
        name_to_abbr: Dict[str, str] = {}
        standings_by_abbr: Dict[str, Dict[str, Any]] = {}
        for s in st_items:
            abbr = (s.get("teamAbbrev") or {}).get("default")
            full_name = (s.get("teamName") or {}).get("default")
            if abbr:
                standings_by_abbr[abbr] = s
                if full_name:
                    name_to_abbr[full_name.lower()] = abbr

        url = f"https://api.nhle.com/stats/rest/en/team/summary?cayenneExp=seasonId={season_id}%20and%20gameTypeId=2&limit=50"
        res = await nhl_get(url)
        rows = fix_double_encoding(res.json()).get("data", []) if res.status_code == 200 else []

        entries = []
        for r in rows:
            tname = str(r.get("teamFullName") or "").lower()
            abbr = name_to_abbr.get(tname)
            if not abbr:
                # Fuzzy fallback by last word (mascot)
                mascot = tname.split()[-1] if tname else ""
                for k, v in name_to_abbr.items():
                    if mascot and k.endswith(mascot):
                        abbr = v
                        break
            if not abbr:
                continue
            entries.append({
                "abbr": abbr,
                "ppPct": round(float(r.get("powerPlayPct") or 0) * 100, 1),
                "pkPct": round(float(r.get("penaltyKillPct") or 0) * 100, 1),
                "gfPerGame": round(float(r.get("goalsForPerGame") or 0), 2),
                "gaPerGame": round(float(r.get("goalsAgainstPerGame") or 0), 2),
                "foPct": round(float(r.get("faceoffWinPct") or 0) * 100, 1),
                "shotsForPerGame": round(float(r.get("shotsForPerGame") or 0), 1),
                "shotsAgainstPerGame": round(float(r.get("shotsAgainstPerGame") or 0), 1),
            })

        def assign_ranks(field: str, rank_field: str, higher_is_better: bool = True):
            ordered = sorted(entries, key=lambda x: x[field], reverse=higher_is_better)
            for idx, item in enumerate(ordered):
                item[rank_field] = idx + 1

        assign_ranks("ppPct", "ppRank", True)
        assign_ranks("pkPct", "pkRank", True)
        assign_ranks("gfPerGame", "gfRank", True)
        assign_ranks("gaPerGame", "gaRank", False)
        assign_ranks("foPct", "foRank", True)

        rankings_map: Dict[str, Any] = {}
        for e in entries:
            abbr = e["abbr"]
            st = standings_by_abbr.get(abbr, {})
            rankings_map[abbr] = {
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

    return await cache.get_or_set("team_rankings_current", fetch_rankings, ttl=1800)


@app.get("/team/{team_abbr}/coach")
async def get_team_coach(team_abbr: str):
    """
    Dynamically resolves a team's current head coach from their most recent game's
    right-rail gameInfo, paired with their current season record from standings.
    """
    abbr = team_abbr.upper()

    async def fetch_coach():
        sched_url = f"https://api-web.nhle.com/v1/club-schedule-season/{abbr}/now"
        sched_res, standings_data = await asyncio.gather(
            nhl_get(sched_url),
            get_standings_now(),
            return_exceptions=True,
        )

        coach_name = None
        last_game_date = None

        if not isinstance(sched_res, Exception) and sched_res.status_code == 200:
            games = fix_double_encoding(sched_res.json()).get("games", [])
            # Find most recent played/live game
            played = [g for g in games if str(g.get("gameState", "")).upper() in ("FINAL", "OFF", "OVER", "LIVE", "CRIT")]
            if played:
                latest = played[-1]
                gid = latest.get("id")
                last_game_date = latest.get("gameDate")
                is_home = (latest.get("homeTeam") or {}).get("abbrev") == abbr
                if gid:
                    try:
                        rr_res = await asyncio.wait_for(
                            nhl_get(f"https://api-web.nhle.com/v1/gamecenter/{gid}/right-rail"),
                            timeout=6.0,
                        )
                        if rr_res.status_code == 200:
                            rr = fix_double_encoding(rr_res.json())
                            gi = rr.get("gameInfo") or {}
                            side = "homeTeam" if is_home else "awayTeam"
                            coach_name = ((gi.get(side) or {}).get("headCoach") or {}).get("default")
                    except Exception as e:
                        print(f"[Coach] right-rail lookup failed for {abbr}: {e}")

        st_items = standings_data.get("standings", []) if isinstance(standings_data, dict) else []
        st = next((s for s in st_items if (s.get("teamAbbrev") or {}).get("default") == abbr), {})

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

    return await cache.get_or_set(f"team_coach_{abbr}", fetch_coach, ttl=21600)


@app.get("/schedule/{date}")
async def get_schedule(date: str):
    return await fetch_schedule_with_scores(date)


@app.get("/schedule-week/now")
async def get_schedule_week():
    async def fetch_week():
        url = "https://api-web.nhle.com/v1/schedule/now"
        res = await nhl_get(url)
        if res.status_code != 200:
            raise HTTPException(status_code=res.status_code, detail="Schedule not found.")
        return fix_double_encoding(res.json())

    return await cache.get_or_set("schedule_now", fetch_week, ttl=120)


@app.get("/boxscore/{game_id}")
async def get_boxscore(game_id: str):
    gid = str(game_id)
    persistent_cached = get_cached_game(f"box_{gid}")
    if persistent_cached and (persistent_cached.get("boxscore") or persistent_cached.get("playerByGameStats")):
        return persistent_cached

    cached = cache.get(f"box_{gid}")
    if cached:
        return cached

    payload = await fetch_game_live_payload(gid)
    return payload.get("boxscore", {})


@app.get("/matchups/{game_id}")
async def get_matchups(game_id: str):
    gid = str(game_id)

    persistent_cached = get_cached_game(f"matchups_{gid}")
    if persistent_cached and persistent_cached.get("matchups") and len(persistent_cached["matchups"]) > 0:
        return persistent_cached

    async def compute_matchups():
        client = get_http_client()
        boxscore_url = f"https://api-web.nhle.com/v1/gamecenter/{gid}/boxscore"
        box_res = await client.get(boxscore_url)
        
        player_positions = {}
        game_state = "LIVE"
        if box_res.status_code == 200:
            box_data = box_res.json()
            game_state = box_data.get("gameState", "LIVE")
            stats = box_data.get('playerByGameStats', {})
            for team_key in ['awayTeam', 'homeTeam']:
                team_stats = stats.get(team_key, {})
                for f in team_stats.get('forwards', []):
                    if 'playerId' in f:
                        player_positions[f['playerId']] = 'F'
                for d in team_stats.get('defense', []):
                    if 'playerId' in d:
                        player_positions[d['playerId']] = 'D'

        shift_url = f"https://api.nhle.com/stats/rest/en/shiftcharts?cayenneExp=gameId={gid}"
        shift_res = await client.get(shift_url)
        if shift_res.status_code != 200:
            return {}

        data = shift_res.json().get('data', [])

        def to_absolute_seconds(period, time_str):
            if not time_str: return 0
            m, s = map(int, time_str.split(':'))
            return (period - 1) * 1200 + m * 60 + s

        shifts = []
        teams = set()

        for d in data:
            player_id = d.get('playerId')
            pos = player_positions.get(player_id)
            if not pos or not d.get('startTime') or not d.get('endTime'):
                continue
            start = to_absolute_seconds(d['period'], d['startTime'])
            end = to_absolute_seconds(d['period'], d['endTime'])
            if end <= start:
                continue

            teams.add(d['teamId'])
            shifts.append({
                'id': player_id,
                'name': f"{d['firstName']} {d['lastName']}",
                'team_id': d['teamId'],
                'pos': pos,
                'start': start,
                'end': end
            })

        if len(teams) != 2:
            return {}

        t1_id, t2_id = list(teams)
        t1_shifts = [s for s in shifts if s['team_id'] == t1_id]
        t2_shifts = [s for s in shifts if s['team_id'] == t2_id]

        overlaps = {}
        for s1 in t1_shifts:
            for s2 in t2_shifts:
                if s1['pos'] != s2['pos']:
                    continue
                overlap_start = max(s1['start'], s2['start'])
                overlap_end = min(s1['end'], s2['end'])
                duration = overlap_end - overlap_start
                if duration > 0:
                    key = (s1['id'], s1['name'], s2['id'], s2['name'])
                    overlaps[key] = overlaps.get(key, 0) + duration

        t1_matchups = {}
        t2_matchups = {}

        for (id1, n1, id2, n2), secs in overlaps.items():
            if secs < 60:
                continue
            if id1 not in t1_matchups:
                t1_matchups[id1] = {"name": n1, "opponents": []}
            t1_matchups[id1]["opponents"].append({"id": id2, "name": n2, "overlap_seconds": secs})

            if id2 not in t2_matchups:
                t2_matchups[id2] = {"name": n2, "opponents": []}
            t2_matchups[id2]["opponents"].append({"id": id1, "name": n1, "overlap_seconds": secs})

        player_positions_by_id = {s['id']: s['pos'] for s in shifts}

        def build_player_list(matchup_dict):
            players = []
            for p_id, p_data in matchup_dict.items():
                pos = player_positions_by_id.get(p_id, "F")
                p_data["opponents"].sort(key=lambda x: x['overlap_seconds'], reverse=True)
                limit = 3 if pos == 'F' else 2
                players.append({
                    "id": p_id,
                    "name": p_data["name"],
                    "position": pos,
                    "opponents": p_data["opponents"][:limit]
                })
            players.sort(key=lambda x: x['opponents'][0]['overlap_seconds'] if x['opponents'] else 0, reverse=True)
            return players

        matchup_result = fix_double_encoding({
            "team1": {"id": t1_id, "players": build_player_list(t1_matchups)},
            "team2": {"id": t2_id, "players": build_player_list(t2_matchups)}
        })

        if game_state in ["FINAL", "OFF"] and (len(matchup_result.get("team1", {}).get("players", [])) > 0 or len(matchup_result.get("team2", {}).get("players", [])) > 0):
            save_cached_game(f"matchups_{gid}", game_state, matchup_result)

        return matchup_result

    return await cache.get_or_set(f"matchups_{gid}", compute_matchups, ttl=30)


@app.get("/roster/{team_abbr}")
async def get_roster(team_abbr: str):
    abbr = team_abbr.upper()
    async def fetch_roster():
        url = f"https://api-web.nhle.com/v1/roster/{abbr}/current"
        res = await nhl_get(url)
        if res.status_code != 200:
            if res.status_code == 429:
                raise HTTPException(status_code=429, detail="NHL API rate limit exceeded.")
            raise HTTPException(status_code=404, detail="Roster not found.")
        return fix_double_encoding(res.json())

    return await cache.get_or_set(f"roster_{abbr}", fetch_roster, ttl=3600)


@app.get("/player/{player_id}")
async def get_player(player_id: str):
    pid = str(player_id)
    async def fetch_player():
        url = f"https://api-web.nhle.com/v1/player/{pid}/landing"
        res = await nhl_get(url)
        if res.status_code != 200:
            if res.status_code == 429:
                raise HTTPException(status_code=429, detail="NHL API rate limit exceeded.")
            raise HTTPException(status_code=404, detail="Player not found.")
        return fix_double_encoding(res.json())

    return await cache.get_or_set(f"player_{pid}", fetch_player, ttl=3600)


@app.get("/standings/now")
async def get_standings_now():
    async def fetch_standings():
        url = "https://api-web.nhle.com/v1/standings/now"
        res = await nhl_get(url)
        if res.status_code != 200:
            if res.status_code == 429:
                raise HTTPException(status_code=429, detail="NHL API rate limit exceeded.")
            raise HTTPException(status_code=404, detail="Standings not found.")
        data = fix_double_encoding(res.json())
        for s in data.get("standings", []):
            abbr = s.get("teamAbbrev", {}).get("default")
            if abbr:
                _cached_standings_pctg[abbr] = s.get("pointPctg", 0.5)
        return data

    return await cache.get_or_set("standings_now", fetch_standings, ttl=300)


@app.get("/standings/history")
async def get_standings_history(weeks: int = 10):
    """
    Weekly standings snapshots for the current season, used for trend charts and
    position-movement arrows. Returns one compact entry per team per snapshot date.
    NOTE: must be registered before /standings/{date} so "history" isn't parsed as a date.
    """
    weeks = max(2, min(int(weeks or 10), 26))
    today = datetime.now().date()

    async def build_history():
        current = await get_standings_now()
        cur_items = current.get("standings", []) if isinstance(current, dict) else []
        season_id = cur_items[0].get("seasonId") if cur_items else None

        past_dates = [(today - timedelta(days=7 * i)).isoformat() for i in range(weeks - 1, 0, -1)]
        sem = asyncio.Semaphore(4)

        async def fetch_snapshot(d: str):
            async with sem:
                try:
                    return d, await get_standings_date(d)
                except Exception:
                    return d, None

        results = await asyncio.gather(*(fetch_snapshot(d) for d in past_dates))

        snapshots: List[tuple] = []
        for d, data in results:
            items = data.get("standings", []) if isinstance(data, dict) else []
            if not items:
                continue
            # Skip snapshots from a previous season or before anyone has played
            if season_id and items[0].get("seasonId") != season_id:
                continue
            if all((s.get("gamesPlayed") or 0) == 0 for s in items):
                continue
            snapshots.append((d, items))
        if cur_items:
            snapshots.append((today.isoformat(), cur_items))

        teams: Dict[str, List[Optional[Dict[str, Any]]]] = {}
        for idx, (_d, items) in enumerate(snapshots):
            for s in items:
                abbr = (s.get("teamAbbrev") or {}).get("default")
                if not abbr:
                    continue
                series = teams.setdefault(abbr, [None] * len(snapshots))
                series[idx] = {
                    "pts": s.get("points", 0),
                    "gp": s.get("gamesPlayed", 0),
                    "pct": round(float(s.get("pointPctg") or 0), 4),
                    "div": s.get("divisionSequence"),
                    "conf": s.get("conferenceSequence"),
                    "lg": s.get("leagueSequence"),
                    "gd": s.get("goalDifferential", 0),
                }

        return {
            "seasonId": season_id,
            "dates": [d for d, _ in snapshots],
            "teams": teams,
        }

    return await cache.get_or_set(f"standings_history_{weeks}_{today.isoformat()}", build_history, ttl=900)


@app.get("/standings/{date}")
async def get_standings_date(date: str):
    async def fetch_standings_date():
        url = f"https://api-web.nhle.com/v1/standings/{date}"
        res = await nhl_get(url)
        if res.status_code != 200:
            if res.status_code == 429:
                raise HTTPException(status_code=429, detail="NHL API rate limit exceeded.")
            raise HTTPException(status_code=404, detail="Standings not found.")
        return fix_double_encoding(res.json())

    return await cache.get_or_set(f"standings_{date}", fetch_standings_date, ttl=86400)


# ==========================================
# Web Push Goal Notifications (iOS PWA & Desktop)
# ==========================================
import json as _push_json
from db import (
    upsert_push_subscription,
    delete_push_subscription,
    get_push_subscriptions_for_teams,
    get_push_subscription_by_endpoint,
    get_all_push_subscription_teams,
)

VAPID_PUBLIC_KEY = os.environ.get("VAPID_PUBLIC_KEY", "")
VAPID_PRIVATE_KEY = os.environ.get("VAPID_PRIVATE_KEY", "")
VAPID_CLAIMS_EMAIL = os.environ.get("VAPID_CLAIMS_EMAIL", "mailto:alerts@chelstatz.app")

_SEEN_PUSH_EVENT_IDS: Dict[str, Set[str]] = {}
_PUSH_EVENT_TYPES = {"goal", "period-start"}


class PushSubscribeRequest(BaseModel):
    subscription: Dict[str, Any]
    teams: List[str] = []


class PushEndpointRequest(BaseModel):
    endpoint: str


def _send_web_push(sub: Dict[str, Any], payload: Dict[str, Any]) -> bool:
    if not VAPID_PUBLIC_KEY or not VAPID_PRIVATE_KEY:
        return False
    try:
        from pywebpush import webpush, WebPushException
    except ImportError:
        return False

    try:
        webpush(
            subscription_info={
                "endpoint": sub["endpoint"],
                "keys": sub["keys"],
            },
            data=_push_json.dumps(payload),
            vapid_private_key=VAPID_PRIVATE_KEY,
            vapid_claims={"sub": VAPID_CLAIMS_EMAIL},
        )
        return True
    except WebPushException as exc:
        status = getattr(getattr(exc, "response", None), "status_code", None)
        if status in (404, 410):
            delete_push_subscription(sub["endpoint"])
        return False
    except Exception as exc:
        print(f"Web Push send error: {exc}")
        return False


async def dispatch_feed_event_pushes(
    game_id: str,
    away_abbr: str,
    home_abbr: str,
    away_score: int,
    home_score: int,
    play_feed: List[Dict[str, Any]],
) -> None:
    """
    Detect newly arrived goal and period-start entries in play_feed and push rich
    notifications containing the feed details to subscribers following either team.
    """
    gid = str(game_id)
    relevant_plays = [p for p in play_feed if p.get("type") in _PUSH_EVENT_TYPES]
    current_ids = {f"{p.get('type')}:{p.get('id')}" for p in relevant_plays}

    # First time seeing this game: seed seen IDs so we don't spam past plays
    if gid not in _SEEN_PUSH_EVENT_IDS:
        _SEEN_PUSH_EVENT_IDS[gid] = current_ids
        return

    seen = _SEEN_PUSH_EVENT_IDS[gid]
    new_plays = [
        p for p in reversed(relevant_plays)
        if f"{p.get('type')}:{p.get('id')}" not in seen
    ]
    seen.update(current_ids)

    if not new_plays:
        return

    subs = get_push_subscriptions_for_teams([away_abbr, home_abbr])
    if not subs:
        return

    for play in new_plays:
        ev_type = play.get("type")
        ev_id = play.get("id")
        headline = play.get("headline") or ""
        subtext = play.get("subtext") or ""
        period_lbl = play.get("periodLabel") or ""
        time_rem = play.get("timeRemaining") or ""
        clock_part = f"{period_lbl} {time_rem}".strip()

        if ev_type == "goal":
            title = headline or f"GOAL — {away_abbr} @ {home_abbr}"
            body_parts = []
            if subtext:
                body_parts.append(subtext)
            else:
                body_parts.append(f"{away_abbr} {away_score} – {home_score} {home_abbr}")
            if clock_part:
                body_parts.append(clock_part)
            body = " · ".join(body_parts)
        elif ev_type == "period-start":
            title = f"{away_abbr} @ {home_abbr} · {headline}"
            if int(play.get("period") or 1) == 1 and away_score == 0 and home_score == 0:
                body = "Puck drop! Game is underway."
            else:
                body = f"Score: {away_abbr} {away_score} – {home_score} {home_abbr}"
        else:
            continue

        payload = {
            "title": title,
            "body": body,
            "icon": "/pwa-192x192.png",
            "badge": "/favicon-32x32.png",
            "tag": f"chelstatz-event-{gid}-{ev_id}",
            "url": "/",
        }
        print(f"[Push] Dispatching {ev_type} alert for game={gid} to {len(subs)} subscriber(s): {title}")
        for sub in subs:
            await asyncio.to_thread(_send_web_push, sub, payload)


async def start_push_watcher_loop():
    """
    Background poller for Web Push subscribers so followed-team goal & period-start
    alerts fire even when no browser tab is actively viewing that game.
    """
    while True:
        try:
            await asyncio.sleep(15)
            if not (VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY):
                continue

            has_subs, watch_all, sub_teams = get_all_push_subscription_teams()
            if not has_subs:
                continue

            today = datetime.now().strftime("%Y-%m-%d")
            sched = await fetch_schedule_with_scores(today, force_fresh=False)
            games = (sched or {}).get("games") or []

            live_targets = []
            for g in games:
                state = (g.get("gameState") or "").upper()
                if state not in ("LIVE", "CRIT"):
                    continue
                gid = str(g.get("id"))
                # Skip games already polled every 3s by an active WebSocket subscriber
                if live_sync_manager.game_subscribers.get(gid):
                    continue
                away_abbr = (g.get("awayTeam") or {}).get("abbrev", "").upper()
                home_abbr = (g.get("homeTeam") or {}).get("abbrev", "").upper()
                if watch_all or (away_abbr in sub_teams) or (home_abbr in sub_teams):
                    live_targets.append(gid)

            if live_targets:
                await asyncio.gather(
                    *(fetch_game_live_payload(gid, force_fresh=True, light_mode=True) for gid in live_targets),
                    return_exceptions=True
                )
        except asyncio.CancelledError:
            break
        except Exception as exc:
            print(f"[PushWatcher] Error: {exc}")
            await asyncio.sleep(5)


@app.get("/push/vapid-public-key")
async def get_vapid_public_key():
    return {
        "publicKey": VAPID_PUBLIC_KEY or None,
        "configured": bool(VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY),
    }


@app.post("/push/subscribe")
async def subscribe_push(
    req: PushSubscribeRequest,
    authorization: Optional[str] = Header(default=None),
):
    endpoint = req.subscription.get("endpoint")
    keys = req.subscription.get("keys") or {}
    p256dh = keys.get("p256dh")
    auth = keys.get("auth")
    if not endpoint or not p256dh or not auth:
        raise HTTPException(status_code=400, detail="Invalid push subscription payload.")

    user_id = None
    if authorization and authorization.startswith("Bearer "):
        decoded = decode_token(authorization.split(" ", 1)[1])
        if decoded and decoded.get("sub"):
            try:
                user_id = int(decoded["sub"])
            except Exception:
                user_id = None

    saved = upsert_push_subscription(endpoint, p256dh, auth, req.teams, user_id=user_id)
    return {"status": "subscribed", "subscription": saved}


@app.post("/push/unsubscribe")
async def unsubscribe_push(req: PushEndpointRequest):
    removed = delete_push_subscription(req.endpoint)
    return {"status": "unsubscribed", "removed": removed}


@app.post("/push/test")
async def send_test_push(req: PushEndpointRequest):
    sub = get_push_subscription_by_endpoint(req.endpoint)
    if not sub:
        raise HTTPException(status_code=404, detail="Subscription not found.")
    sent = await asyncio.to_thread(
        _send_web_push,
        sub,
        {
            "title": "GOAL — Test Alert",
            "body": "Chel Statz goal notifications are working on your device!",
            "icon": "/pwa-192x192.png",
            "badge": "/favicon-32x32.png",
            "tag": "chelstatz-test",
            "url": "/",
        },
    )
    if not sent:
        raise HTTPException(
            status_code=503,
            detail="Server Web Push is not yet configured with VAPID keys (pywebpush).",
        )
    return {"status": "sent"}


# ==========================================
# Batch D: Injuries, News & Multi-Season H2H
# (SQLite-backed for Web App & Future Discord Bot)
# ==========================================
import re as _re
import xml.etree.ElementTree as _ET
from email.utils import parsedate_to_datetime as _parsedate_to_datetime
from db import (
    sync_injuries_db,
    query_injuries_db,
    upsert_news_articles_db,
    query_news_articles_db,
    get_lifetime_matchup_db,
    save_lifetime_matchup_db,
)

_NHL_TEAM_KEYWORDS: Dict[str, List[str]] = {
    "ANA": ["ducks", "anaheim"],
    "BOS": ["bruins", "boston"],
    "BUF": ["sabres", "buffalo"],
    "CGY": ["flames", "calgary"],
    "CAR": ["hurricanes", "carolina"],
    "CHI": ["blackhawks", "chicago"],
    "COL": ["avalanche", "colorado"],
    "CBJ": ["blue jackets", "columbus"],
    "DAL": ["stars", "dallas"],
    "DET": ["red wings", "detroit"],
    "EDM": ["oilers", "edmonton"],
    "FLA": ["panthers", "florida"],
    "LAK": ["kings", "los angeles"],
    "MIN": ["wild", "minnesota"],
    "MTL": ["canadiens", "montreal", "habs"],
    "NSH": ["predators", "nashville"],
    "NJD": ["devils", "new jersey"],
    "NYI": ["islanders"],
    "NYR": ["rangers"],
    "OTT": ["senators", "ottawa"],
    "PHI": ["flyers", "philadelphia"],
    "PIT": ["penguins", "pittsburgh"],
    "SJS": ["sharks", "san jose"],
    "SEA": ["kraken", "seattle"],
    "STL": ["blues", "st. louis", "st louis"],
    "TBL": ["lightning", "tampa bay", "tampa"],
    "TOR": ["maple leafs", "leafs", "toronto"],
    "UTA": ["utah", "mammoth"],
    "VAN": ["canucks", "vancouver"],
    "VGK": ["golden knights", "vegas"],
    "WSH": ["capitals", "washington"],
    "WPG": ["jets", "winnipeg"],
}

_ESPN_ABBR_FIX: Dict[str, str] = {
    "LA": "LAK",
    "SJ": "SJS",
    "TB": "TBL",
    "NJ": "NJD",
    "UTAH": "UTA",
    "MON": "MTL",
    "CLB": "CBJ",
    "WAS": "WSH",
    "VEG": "VGK",
    "NAS": "NSH",
}


def _resolve_nhl_abbr_from_espn(team_display: str, raw_abbr: str = "") -> Optional[str]:
    clean_abbr = (raw_abbr or "").upper().strip()
    if clean_abbr in _NHL_TEAM_KEYWORDS:
        return clean_abbr
    if clean_abbr in _ESPN_ABBR_FIX:
        return _ESPN_ABBR_FIX[clean_abbr]
    low = (team_display or "").lower()
    for abbr, kws in _NHL_TEAM_KEYWORDS.items():
        if any(kw in low for kw in kws):
            return abbr
    return None


def _tag_teams_in_text(text_str: str) -> List[str]:
    low = (text_str or "").lower()
    found = []
    for abbr, kws in _NHL_TEAM_KEYWORDS.items():
        if any(_re.search(r"\b" + _re.escape(kw) + r"\b", low) for kw in kws):
            found.append(abbr)
    return found


def _strip_html(raw: str) -> str:
    if not raw:
        return ""
    cleaned = _re.sub(r"<[^>]+>", " ", raw)
    cleaned = _re.sub(r"\s+", " ", cleaned).strip()
    return cleaned[:260]


_injuries_lock = asyncio.Lock()
_news_lock = asyncio.Lock()
_pwhl_news_lock = asyncio.Lock()

_PWHL_TEAM_KEYWORDS: Dict[str, List[str]] = {
    "BOS": ["boston fleet", "fleet", "boston"],
    "DET": ["detroit clutch", "clutch", "detroit"],
    "HAM": ["hamilton havoc", "havoc", "hamilton"],
    "MIN": ["minnesota frost", "frost", "minnesota"],
    "MTL": ["montreal victoire", "montréal victoire", "victoire", "montreal", "montréal"],
    "NY": ["new york sirens", "sirens", "new york"],
    "OTT": ["ottawa charge", "charge", "ottawa"],
    "SJ": ["san jose sea lions", "sea lions", "san jose"],
    "SEA": ["seattle torrent", "torrent", "seattle"],
    "TOR": ["toronto sceptres", "sceptres", "toronto"],
    "VAN": ["vancouver goldeneyes", "goldeneyes", "vancouver"],
    "VGS": ["vegas vanguards", "vanguards", "las vegas", "vegas"],
}


def _tag_pwhl_teams_in_text(text_str: str) -> List[str]:
    low = (text_str or "").lower()
    found = []
    for abbr, kws in _PWHL_TEAM_KEYWORDS.items():
        if any(_re.search(r"\b" + _re.escape(kw) + r"\b", low) for kw in kws):
            found.append(abbr)
    return found


def _parse_rss_or_atom_items(xml_text: str, source_name: str, is_pwhl: bool = False) -> List[Dict[str, Any]]:
    items_out: List[Dict[str, Any]] = []
    root = _ET.fromstring(xml_text)

    # Standard RSS <item>
    rss_items = root.findall(".//item")
    if rss_items:
        for item in rss_items[:35]:
            title = (item.findtext("title") or "").strip()
            link = (item.findtext("link") or "").strip()
            raw_guid = (item.findtext("guid") or link or title).strip()
            desc_raw = item.findtext("description") or ""
            pub_raw = item.findtext("pubDate") or ""
            if not title or not link:
                continue
            pub_dt = datetime.utcnow()
            if pub_raw:
                try:
                    parsed = _parsedate_to_datetime(pub_raw)
                    pub_dt = parsed.replace(tzinfo=None)
                except Exception:
                    pass
            summary = _strip_html(desc_raw)
            teams = _tag_pwhl_teams_in_text(f"{title} {summary}") if is_pwhl else _tag_teams_in_text(f"{title} {summary}")
            guid = f"pwhl:{raw_guid}" if is_pwhl else raw_guid
            items_out.append({
                "guid": guid,
                "title": title,
                "url": link,
                "source": source_name,
                "summary": summary,
                "publishedAt": pub_dt,
                "teams": teams,
            })
        return items_out

    # Atom <entry> fallback
    ns = {"atom": "http://www.w3.org/2005/Atom"}
    atom_entries = root.findall(".//atom:entry", ns) or root.findall(".//entry")
    for entry in atom_entries[:35]:
        title = (entry.findtext("atom:title", namespaces=ns) or entry.findtext("title") or "").strip()
        link_el = entry.find("atom:link", ns) or entry.find("link")
        link = (link_el.attrib.get("href") if link_el is not None else "") or ""
        raw_guid = (entry.findtext("atom:id", namespaces=ns) or entry.findtext("id") or link or title).strip()
        desc_raw = entry.findtext("atom:summary", namespaces=ns) or entry.findtext("summary") or ""
        pub_raw = entry.findtext("atom:published", namespaces=ns) or entry.findtext("atom:updated", namespaces=ns) or ""
        if not title or not link:
            continue
        pub_dt = datetime.utcnow()
        if pub_raw:
            try:
                pub_dt = datetime.fromisoformat(pub_raw.replace("Z", "+00:00")).replace(tzinfo=None)
            except Exception:
                pass
        summary = _strip_html(desc_raw)
        teams = _tag_pwhl_teams_in_text(f"{title} {summary}") if is_pwhl else _tag_teams_in_text(f"{title} {summary}")
        guid = f"pwhl:{raw_guid}" if is_pwhl else raw_guid
        items_out.append({
            "guid": guid,
            "title": title,
            "url": link,
            "source": source_name,
            "summary": summary,
            "publishedAt": pub_dt,
            "teams": teams,
        })
    return items_out


async def _refresh_injuries_if_stale(wait_if_locked: bool = False):
    if cache.get("injuries_refresh_gate"):
        return
    if not wait_if_locked and _injuries_lock.locked():
        return
    async with _injuries_lock:
        if cache.get("injuries_refresh_gate"):
            return
        url = "https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/injuries"
        try:
            res = await asyncio.wait_for(nhl_get(url), timeout=8.0)
            if res.status_code != 200:
                return
            data = res.json()
            records: List[Dict[str, Any]] = []
            for team_block in data.get("injuries") or []:
                t_display = team_block.get("displayName") or ""
                t_abbr = _resolve_nhl_abbr_from_espn(t_display, team_block.get("abbreviation") or "")
                if not t_abbr:
                    continue
                for inj in team_block.get("injuries") or []:
                    athlete = inj.get("athlete") or {}
                    p_name = athlete.get("displayName") or "Player"
                    p_id = athlete.get("id") or p_name.lower().replace(" ", "_")
                    pos = (athlete.get("position") or {}).get("abbreviation")
                    headshot = (athlete.get("headshot") or {}).get("href")
                    status = inj.get("status") or "Out"
                    short_c = inj.get("shortComment") or ""
                    long_c = inj.get("longComment") or ""
                    details = inj.get("details") or {}
                    ret_date = details.get("returnDate")
                    if not short_c and details.get("type"):
                        short_c = str(details.get("type"))
                    records.append({
                        "sourceKey": f"espn:{t_abbr}:{p_id}",
                        "teamAbbr": t_abbr,
                        "playerName": p_name,
                        "position": pos,
                        "status": status,
                        "shortComment": short_c,
                        "longComment": long_c,
                        "returnDate": ret_date,
                        "headshot": headshot,
                    })
            if records:
                await asyncio.to_thread(sync_injuries_db, records)
                cache.set("injuries_refresh_gate", True, ttl=900)
        except Exception as e:
            print(f"[Injuries] refresh failed: {e}")


@app.get("/injuries")
async def get_injuries(
    team: Optional[str] = None,
    since: Optional[str] = None,
    include_inactive: bool = False,
):
    """
    Returns persisted NHL injury reports (refreshed every 15 min from ESPN).
    Serves immediately from SQLite when populated and refreshes in the background when stale.
    """
    items = await asyncio.to_thread(query_injuries_db, team, since, include_inactive)
    if not cache.get("injuries_refresh_gate"):
        if items:
            asyncio.create_task(_refresh_injuries_if_stale(wait_if_locked=False))
        else:
            await _refresh_injuries_if_stale(wait_if_locked=True)
            items = await asyncio.to_thread(query_injuries_db, team, since, include_inactive)
    return {"count": len(items), "injuries": items}


async def _refresh_news_if_stale(wait_if_locked: bool = False):
    if cache.get("news_refresh_gate"):
        return
    if not wait_if_locked and _news_lock.locked():
        return
    async with _news_lock:
        if cache.get("news_refresh_gate"):
            return
        feeds = [
            ("ESPN", "https://www.espn.com/espn/rss/nhl/news"),
            ("Sportsnet", "https://www.sportsnet.ca/hockey/nhl/feed/"),
        ]
        all_items: List[Dict[str, Any]] = []
        for source_name, feed_url in feeds:
            try:
                res = await asyncio.wait_for(nhl_get(feed_url), timeout=8.0)
                if res.status_code != 200 or not res.text:
                    continue
                all_items.extend(_parse_rss_or_atom_items(res.text, source_name, is_pwhl=False))
            except Exception as e:
                print(f"[News] failed to fetch {source_name}: {e}")

        if all_items:
            await asyncio.to_thread(upsert_news_articles_db, all_items)
            cache.set("news_refresh_gate", True, ttl=600)


async def _refresh_pwhl_news_if_stale(wait_if_locked: bool = False):
    if cache.get("pwhl_news_refresh_gate"):
        return
    if not wait_if_locked and _pwhl_news_lock.locked():
        return
    async with _pwhl_news_lock:
        if cache.get("pwhl_news_refresh_gate"):
            return
        feeds = [
            ("The Ice Garden", "https://www.theicegarden.com/rss/"),
            ("Google News PWHL", "https://news.google.com/rss/search?q=PWHL&hl=en-US&gl=US&ceid=US:en"),
        ]
        all_items: List[Dict[str, Any]] = []
        for source_name, feed_url in feeds:
            try:
                res = await asyncio.wait_for(nhl_get(feed_url), timeout=8.0)
                if res.status_code != 200 or not res.text:
                    continue
                parsed = _parse_rss_or_atom_items(res.text, source_name, is_pwhl=True)
                for art in parsed:
                    blob = f"{art.get('title', '')} {art.get('summary', '')}".lower()
                    # Drop generic NHL articles that don't actually mention PWHL or a PWHL team
                    if "nhl" in blob and "pwhl" not in blob and not art.get("teams"):
                        continue
                    all_items.append(art)
            except Exception as e:
                print(f"[PWHL News] failed to fetch {source_name}: {e}")

        if all_items:
            await asyncio.to_thread(upsert_news_articles_db, all_items)
            cache.set("pwhl_news_refresh_gate", True, ttl=600)


@app.get("/news")
async def get_news(
    team: Optional[str] = None,
    teams: Optional[str] = None,
    limit: int = 15,
    since: Optional[str] = None,
):
    """
    Returns deduplicated, team-tagged NHL news articles from public RSS feeds.
    Serves immediately from SQLite when populated and refreshes in the background when stale.
    """
    team_list: Optional[List[str]] = None
    if team:
        team_list = [team.upper()]
    elif teams:
        team_list = [t.strip().upper() for t in teams.split(",") if t.strip()]
    items = await asyncio.to_thread(query_news_articles_db, team_list, limit, since, "nhl")
    if not cache.get("news_refresh_gate"):
        if items:
            asyncio.create_task(_refresh_news_if_stale(wait_if_locked=False))
        else:
            await _refresh_news_if_stale(wait_if_locked=True)
            items = await asyncio.to_thread(query_news_articles_db, team_list, limit, since, "nhl")
    return {"league": "nhl", "count": len(items), "articles": items}


@app.get("/matchup/lifetime/{team_a}/{team_b}")
async def get_lifetime_matchup(team_a: str, team_b: str):
    """
    Computes & caches multi-season (last 10 NHL seasons) head-to-head record
    between two teams in SQLite, ready for both the web UI and Discord slash commands.
    """
    a = team_a.upper().strip()
    b = team_b.upper().strip()
    if a == b:
        raise HTTPException(status_code=400, detail="Teams must be different.")

    sorted_pair = sorted([a, b])
    pair_key = f"{sorted_pair[0]}-{sorted_pair[1]}"

    cached = get_lifetime_matchup_db(pair_key, max_age_hours=24)
    if cached:
        return cached

    standings_data = await get_standings_now()
    st_items = standings_data.get("standings", []) if isinstance(standings_data, dict) else []
    cur_season_id = int(st_items[0].get("seasonId") or 20252026) if st_items else 20252026
    cur_start_year = cur_season_id // 10000

    # Last 10 NHL seasons
    season_ids = [int(f"{y}{y + 1}") for y in range(cur_start_year - 9, cur_start_year + 1)]
    sem = asyncio.Semaphore(4)

    async def fetch_season_sched(sid: int):
        async with sem:
            try:
                res = await nhl_get(f"https://api-web.nhle.com/v1/club-schedule-season/{sorted_pair[0]}/{sid}")
                if res.status_code != 200:
                    return []
                return fix_double_encoding(res.json()).get("games") or []
            except Exception:
                return []

    season_results = await asyncio.gather(*(fetch_season_sched(sid) for sid in season_ids))

    t1, t2 = sorted_pair[0], sorted_pair[1]
    t1_wins = 0
    t2_wins = 0
    t1_otl = 0
    t2_otl = 0
    t1_gf = 0
    t2_gf = 0
    playoff_games = 0
    recent_meetings: List[Dict[str, Any]] = []

    for games in season_results:
        for g in games:
            gtype = g.get("gameType")
            if gtype not in (2, 3):
                continue
            gstate = str(g.get("gameState") or "").upper()
            if gstate not in ("FINAL", "OFF", "OVER"):
                continue
            away_t = g.get("awayTeam") or {}
            home_t = g.get("homeTeam") or {}
            away_ab = away_t.get("abbrev")
            home_ab = home_t.get("abbrev")
            if {away_ab, home_ab} != {t1, t2}:
                continue
            a_score = away_t.get("score")
            h_score = home_t.get("score")
            if a_score is None or h_score is None:
                continue

            if gtype == 3:
                playoff_games += 1

            t1_score = a_score if away_ab == t1 else h_score
            t2_score = h_score if away_ab == t1 else a_score
            t1_gf += int(t1_score)
            t2_gf += int(t2_score)

            last_period = str((g.get("gameOutcome") or {}).get("lastPeriodType") or "REG").upper()
            is_extra = last_period in ("OT", "SO")

            if t1_score > t2_score:
                t1_wins += 1
                if is_extra:
                    t2_otl += 1
            elif t2_score > t1_score:
                t2_wins += 1
                if is_extra:
                    t1_otl += 1

            recent_meetings.append({
                "id": g.get("id"),
                "date": g.get("gameDate"),
                "gameType": gtype,
                "awayAbbr": away_ab,
                "homeAbbr": home_ab,
                "awayScore": a_score,
                "homeScore": h_score,
                "lastPeriodType": last_period,
            })

    recent_meetings.sort(key=lambda x: x.get("date") or "", reverse=True)

    payload = {
        "pairKey": pair_key,
        "seasonsSpan": f"{cur_start_year - 9}–{cur_start_year + 1}",
        "totalGames": t1_wins + t2_wins,
        "playoffGames": playoff_games,
        "teams": {
            t1: {"wins": t1_wins, "losses": t2_wins - t1_otl, "otLosses": t1_otl, "goalsFor": t1_gf},
            t2: {"wins": t2_wins, "losses": t1_wins - t2_otl, "otLosses": t2_otl, "goalsFor": t2_gf},
        },
        "recentMeetings": recent_meetings[:5],
    }

    save_lifetime_matchup_db(pair_key, payload)
    return payload



@app.get("/team/{team_abbr}/overview")
async def get_team_overview(team_abbr: str):
    """
    Combined team detail endpoint (roster + coach + injuries + latest news) in one HTTP response,
    avoiding parallel-stream contention over Tailscale Funnel / reverse proxies.
    """
    abbr = team_abbr.upper().strip()
    roster_res, coach_res, injuries_res, news_res = await asyncio.gather(
        get_roster(abbr),
        get_team_coach(abbr),
        get_injuries(team=abbr),
        get_news(team=abbr, limit=5),
        return_exceptions=True,
    )
    return {
        "teamAbbr": abbr,
        "roster": roster_res if not isinstance(roster_res, Exception) else {"forwards": [], "defensemen": [], "goalies": []},
        "coach": coach_res if not isinstance(coach_res, Exception) else None,
        "injuries": injuries_res.get("injuries", []) if isinstance(injuries_res, dict) else [],
        "news": news_res.get("articles", []) if isinstance(news_res, dict) else [],
    }


# ============================================================================
# PWHL Endpoints (HockeyTech / LeagueStat provider, normalized to Chel Statz DTOs)
# ============================================================================

@app.get("/pwhl/teams")
async def pwhl_get_teams():
    try:
        tmap = await pwhl_provider.get_pwhl_teams_map(get_http_client())
        return {
            "seasonId": tmap["season_id"],
            "seasonName": tmap["season_name"],
            "teams": tmap["teams"],
        }
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"PWHL teams error: {e}")


@app.get("/pwhl/schedule/{date}")
async def pwhl_get_schedule(date: str):
    try:
        return await pwhl_provider.get_pwhl_schedule_for_date(get_http_client(), date)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"PWHL schedule error: {e}")


@app.get("/pwhl/standings/now")
async def pwhl_get_standings_now():
    try:
        data = await pwhl_provider.get_pwhl_standings(get_http_client())
        # Strip internal _rawRow helper before returning JSON
        cleaned = [{k: v for k, v in s.items() if k != "_rawRow"} for s in data.get("standings", [])]
        return {"standings": cleaned, "seasonId": data.get("seasonId")}
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"PWHL standings error: {e}")


@app.get("/pwhl/standings/history")
async def pwhl_get_standings_history(weeks: int = 12):
    try:
        return await pwhl_provider.get_pwhl_standings_history(get_http_client(), weeks=weeks)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"PWHL standings history error: {e}")


@app.get("/pwhl/team-rankings")
async def pwhl_get_team_rankings():
    try:
        return await pwhl_provider.get_pwhl_team_rankings(get_http_client())
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"PWHL team rankings error: {e}")


@app.get("/pwhl/news")
async def pwhl_get_news(
    team: Optional[str] = None,
    teams: Optional[str] = None,
    limit: int = 15,
    since: Optional[str] = None,
):
    team_list: Optional[List[str]] = None
    if team:
        team_list = [team.upper()]
    elif teams:
        team_list = [t.strip().upper() for t in teams.split(",") if t.strip()]
    items = await asyncio.to_thread(query_news_articles_db, team_list, limit, since, "pwhl")
    if not cache.get("pwhl_news_refresh_gate"):
        if items:
            asyncio.create_task(_refresh_pwhl_news_if_stale(wait_if_locked=False))
        else:
            await _refresh_pwhl_news_if_stale(wait_if_locked=True)
            items = await asyncio.to_thread(query_news_articles_db, team_list, limit, since, "pwhl")
    return {"league": "pwhl", "count": len(items), "articles": items}


@app.get("/pwhl/roster/{team_abbr}")
async def pwhl_get_roster(team_abbr: str):
    try:
        return await pwhl_provider.get_pwhl_roster(get_http_client(), team_abbr)
    except KeyError:
        raise HTTPException(status_code=404, detail="PWHL team not found.")
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"PWHL roster error: {e}")


@app.get("/pwhl/team/{team_abbr}/coach")
async def pwhl_get_team_coach(team_abbr: str):
    try:
        return await pwhl_provider.get_pwhl_team_coach(get_http_client(), team_abbr)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"PWHL coach error: {e}")


@app.get("/pwhl/team/{team_abbr}/overview")
async def pwhl_get_team_overview(team_abbr: str):
    abbr = team_abbr.upper().strip()
    roster_res, coach_res, news_res = await asyncio.gather(
        pwhl_provider.get_pwhl_roster(get_http_client(), abbr),
        pwhl_provider.get_pwhl_team_coach(get_http_client(), abbr),
        pwhl_get_news(team=abbr, limit=5),
        return_exceptions=True,
    )
    if isinstance(roster_res, KeyError):
        raise HTTPException(status_code=404, detail="PWHL team not found.")
    return {
        "teamAbbr": abbr,
        "roster": roster_res if not isinstance(roster_res, Exception) else {"forwards": [], "defensemen": [], "goalies": []},
        "coach": coach_res if not isinstance(coach_res, Exception) else None,
        "injuries": [],
        "news": news_res.get("articles", []) if isinstance(news_res, dict) else [],
    }


@app.get("/pwhl/player/{player_id}")
async def pwhl_get_player(player_id: str):
    try:
        return await pwhl_provider.get_pwhl_player(get_http_client(), player_id)
    except KeyError:
        raise HTTPException(status_code=404, detail="PWHL player not found.")
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"PWHL player error: {e}")


@app.get("/pwhl/game/{game_id}")
async def pwhl_get_game(game_id: str):
    gid = str(game_id)
    cache_key = f"pwhl:game:{gid}"
    cached = cache.get(cache_key)
    if cached:
        return cached
    try:
        payload = await pwhl_provider.get_pwhl_game_payload(get_http_client(), gid, xg_model=model)
        ttl = 3600 if payload.get("gameState") == "FINAL" else 15
        cache.set(cache_key, payload, ttl=ttl)
        return payload
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"PWHL game error: {e}")


@app.get("/pwhl/game/{game_id}/insights")
async def pwhl_get_game_insights(game_id: str):
    try:
        return await pwhl_provider.get_pwhl_game_insights(get_http_client(), str(game_id))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"PWHL insights error: {e}")


@app.get("/pwhl/matchup/lifetime/{team_a}/{team_b}")
async def pwhl_get_lifetime_matchup(team_a: str, team_b: str):
    a = team_a.upper().strip()
    b = team_b.upper().strip()
    if a == b:
        raise HTTPException(status_code=400, detail="Teams must be different.")
    sorted_pair = sorted([a, b])
    pair_key = f"PWHL:{sorted_pair[0]}-{sorted_pair[1]}"
    cached = get_lifetime_matchup_db(pair_key, max_age_hours=24)
    if cached:
        return cached
    try:
        payload = await pwhl_provider.get_pwhl_lifetime_matchup(get_http_client(), a, b)
        if payload and payload.get("totalGames", 0) > 0:
            save_lifetime_matchup_db(pair_key, payload)
        return payload
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"PWHL lifetime matchup error: {e}")


@app.get("/pwhl/boxscore/{game_id}")
async def pwhl_get_boxscore(game_id: str):
    data = await pwhl_get_game(game_id)
    return data.get("boxscore", {})


@app.get("/pwhl/game/{game_id}/win-prob")
async def pwhl_get_win_prob(game_id: str):
    data = await pwhl_get_game(game_id)
    return data.get("winProbability", {"homeProb": 50.0, "awayProb": 50.0})


if __name__ == "__main__":
    import uvicorn
    port = int(os.environ.get("PORT", 8000))
    uvicorn.run(app, host="0.0.0.0", port=port, timeout_keep_alive=75)
