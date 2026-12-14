import os
import json
import time
import datetime
from pathlib import Path
from typing import Optional, List, Dict, Any

import bcrypt
import jwt
from sqlalchemy import (
    create_engine, Column, Integer, String, Text, DateTime, Boolean, ForeignKey, UniqueConstraint, Index, func, desc, text
)
from sqlalchemy.orm import declarative_base, sessionmaker, relationship, scoped_session, joinedload

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = BASE_DIR / "hockey.db"
DATABASE_URL = f"sqlite:///{DB_PATH}"

SECRET_KEY = os.environ.get("JWT_SECRET", "hockey-dashboard-jwt-secret-key-2026")
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_DAYS = 30

engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})
SessionLocal = scoped_session(sessionmaker(autocommit=False, autoflush=False, expire_on_commit=False, bind=engine))
Base = declarative_base()


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    username = Column(String(50), unique=True, index=True, nullable=False)
    email = Column(String(120), unique=True, index=True, nullable=False)
    password_hash = Column(String(255), nullable=False)
    is_admin = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime, default=datetime.datetime.utcnow)

    favorites = relationship("UserFavoriteTeam", back_populates="user", cascade="all, delete-orphan", lazy="joined")

    def to_dict(self):
        favs = []
        try:
            if self.favorites:
                favs = [f.team_abbrev for f in self.favorites]
        except Exception:
            pass
        return {
            "id": self.id,
            "username": self.username,
            "email": self.email,
            "is_admin": bool(self.is_admin),
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "favorites": favs
        }


class UserFavoriteTeam(Base):
    __tablename__ = "user_favorite_teams"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    team_abbrev = Column(String(10), nullable=False, index=True)
    created_at = Column(DateTime, default=datetime.datetime.utcnow)

    user = relationship("User", back_populates="favorites")

    __table_args__ = (
        UniqueConstraint("user_id", "team_abbrev", name="uq_user_team"),
    )


class UserPageView(Base):
    __tablename__ = "user_page_views"

    id = Column(Integer, primary_key=True, index=True)
    path = Column(String(255), nullable=False, index=True)
    referrer = Column(String(255), nullable=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    session_id = Column(String(100), nullable=True, index=True)
    device_type = Column(String(20), default="desktop")
    created_at = Column(DateTime, default=datetime.datetime.utcnow, index=True)

    def to_dict(self):
        return {
            "id": self.id,
            "path": self.path,
            "referrer": self.referrer,
            "user_id": self.user_id,
            "session_id": self.session_id,
            "device_type": self.device_type,
            "created_at": self.created_at.isoformat() if self.created_at else None
        }


class UserFeedback(Base):
    __tablename__ = "user_feedback"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    username = Column(String(50), nullable=True)
    email = Column(String(120), nullable=True)
    category = Column(String(30), default="general")  # feature, bug, general, data
    rating = Column(Integer, nullable=True)           # 1-5
    message = Column(Text, nullable=False)
    status = Column(String(20), default="new")        # new, in_review, resolved, archived
    created_at = Column(DateTime, default=datetime.datetime.utcnow, index=True)

    def to_dict(self):
        return {
            "id": self.id,
            "user_id": self.user_id,
            "username": self.username,
            "email": self.email,
            "category": self.category,
            "rating": self.rating,
            "message": self.message,
            "status": self.status,
            "created_at": self.created_at.isoformat() if self.created_at else None
        }


class CompletedGameCache(Base):
    __tablename__ = "completed_games_cache"

    game_id = Column(String(30), primary_key=True, index=True)
    game_state = Column(String(20), nullable=False)
    data_json = Column(Text, nullable=False)
    updated_at = Column(DateTime, default=datetime.datetime.utcnow, onupdate=datetime.datetime.utcnow)


# Create all tables
Base.metadata.create_all(bind=engine)


# Safe SQLite auto-migrations
def run_db_migrations():
    """Ensure newly added columns exist in existing SQLite databases."""
    with engine.connect() as conn:
        try:
            columns_info = conn.execute(text("PRAGMA table_info(users)")).fetchall()
            col_names = [col[1] for col in columns_info]
            if "is_admin" not in col_names:
                conn.execute(text("ALTER TABLE users ADD COLUMN is_admin BOOLEAN DEFAULT 0 NOT NULL"))
                conn.commit()
                print("Database migration: added 'is_admin' column to users table.")
        except Exception as e:
            print(f"Migration notice: {e}")

run_db_migrations()


# Auth and Security Helpers
def hash_password(password: str) -> str:
    pwd_bytes = password.encode('utf-8')
    salt = bcrypt.gensalt()
    return bcrypt.hashpw(pwd_bytes, salt).decode('utf-8')


def verify_password(plain_password: str, hashed_password: str) -> bool:
    try:
        return bcrypt.checkpw(plain_password.encode('utf-8'), hashed_password.encode('utf-8'))
    except Exception:
        return False


def create_access_token(user_id: int, username: str) -> str:
    expire = datetime.datetime.utcnow() + datetime.timedelta(days=ACCESS_TOKEN_EXPIRE_DAYS)
    payload = {
        "sub": str(user_id),
        "username": username,
        "exp": expire
    }
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)


def decode_token(token: str) -> Optional[Dict[str, Any]]:
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        return payload
    except Exception:
        return None


# DB User Helper Functions
def get_user_by_username_or_email(identifier: str) -> Optional[User]:
    session = SessionLocal()
    try:
        user = session.query(User).options(joinedload(User.favorites)).filter(
            (User.username == identifier.strip()) | (User.email == identifier.strip().lower())
        ).first()
        return user
    finally:
        session.close()


def get_user_by_id(user_id: int) -> Optional[User]:
    session = SessionLocal()
    try:
        return session.query(User).options(joinedload(User.favorites)).filter(User.id == user_id).first()
    finally:
        session.close()


def create_user(username: str, email: str, password: str, is_admin: bool = False) -> User:
    session = SessionLocal()
    try:
        hashed = hash_password(password)
        new_user = User(
            username=username.strip(),
            email=email.strip().lower(),
            password_hash=hashed,
            is_admin=is_admin
        )
        session.add(new_user)
        session.commit()
        # Eager load
        user = session.query(User).options(joinedload(User.favorites)).filter(User.id == new_user.id).first()
        return user
    finally:
        session.close()


def set_user_admin(identifier: str | int, is_admin: bool = True) -> Optional[User]:
    """Promote or demote a user by user_id, username, or email."""
    session = SessionLocal()
    try:
        if isinstance(identifier, int) or (isinstance(identifier, str) and identifier.isdigit()):
            user = session.query(User).filter(User.id == int(identifier)).first()
        else:
            ident = str(identifier).strip()
            user = session.query(User).filter(
                (User.username == ident) | (User.email == ident.lower())
            ).first()

        if user:
            user.is_admin = is_admin
            session.commit()
            session.refresh(user)
            return user
        return None
    finally:
        session.close()


def get_all_users_admin(search: str = "", limit: int = 100) -> List[Dict[str, Any]]:
    session = SessionLocal()
    try:
        query = session.query(User).options(joinedload(User.favorites))
        if search:
            s = f"%{search.strip().lower()}%"
            query = query.filter(
                (func.lower(User.username).like(s)) | (func.lower(User.email).like(s))
            )
        users = query.order_by(desc(User.created_at)).limit(limit).all()
        return [u.to_dict() for u in users]
    finally:
        session.close()


def get_user_favorites(user_id: int) -> List[str]:
    session = SessionLocal()
    try:
        favs = session.query(UserFavoriteTeam).filter(UserFavoriteTeam.user_id == user_id).all()
        return [f.team_abbrev for f in favs]
    finally:
        session.close()


def set_user_favorites(user_id: int, team_abbrevs: List[str]) -> List[str]:
    session = SessionLocal()
    try:
        session.query(UserFavoriteTeam).filter(UserFavoriteTeam.user_id == user_id).delete()
        unique_abbrevs = list(dict.fromkeys([t.upper().strip() for t in team_abbrevs if t and t.strip()]))
        for abbr in unique_abbrevs:
            session.add(UserFavoriteTeam(user_id=user_id, team_abbrev=abbr))
        session.commit()
        return unique_abbrevs
    finally:
        session.close()


def toggle_user_favorite(user_id: int, team_abbrev: str) -> List[str]:
    session = SessionLocal()
    try:
        abbr = team_abbrev.upper().strip()
        existing = session.query(UserFavoriteTeam).filter(
            UserFavoriteTeam.user_id == user_id,
            UserFavoriteTeam.team_abbrev == abbr
        ).first()
        if existing:
            session.delete(existing)
        else:
            session.add(UserFavoriteTeam(user_id=user_id, team_abbrev=abbr))
        session.commit()
        favs = session.query(UserFavoriteTeam).filter(UserFavoriteTeam.user_id == user_id).all()
        return [f.team_abbrev for f in favs]
    finally:
        session.close()


# Telemetry and Page Views
def log_page_view(
    path: str,
    referrer: Optional[str] = None,
    user_id: Optional[int] = None,
    session_id: Optional[str] = None,
    device_type: str = "desktop"
) -> None:
    session = SessionLocal()
    try:
        # Keep path clean (max 255 chars)
        clean_path = (path or "/")[:255]
        clean_ref = (referrer or "")[:255] if referrer else None
        clean_dev = device_type if device_type in ("desktop", "mobile", "tablet") else "desktop"

        pv = UserPageView(
            path=clean_path,
            referrer=clean_ref,
            user_id=user_id,
            session_id=session_id[:100] if session_id else None,
            device_type=clean_dev,
            created_at=datetime.datetime.utcnow()
        )
        session.add(pv)
        session.commit()
    except Exception as e:
        session.rollback()
        print(f"Error logging page view: {e}")
    finally:
        session.close()


# User Feedback System
def create_feedback(
    message: str,
    category: str = "general",
    rating: Optional[int] = None,
    user_id: Optional[int] = None,
    username: Optional[str] = None,
    email: Optional[str] = None
) -> Dict[str, Any]:
    session = SessionLocal()
    try:
        fb = UserFeedback(
            user_id=user_id,
            username=username.strip() if username else None,
            email=email.strip().lower() if email else None,
            category=category.strip() if category else "general",
            rating=rating if rating and 1 <= rating <= 5 else None,
            message=message.strip(),
            status="new",
            created_at=datetime.datetime.utcnow()
        )
        session.add(fb)
        session.commit()
        session.refresh(fb)
        return fb.to_dict()
    finally:
        session.close()


def get_feedback_list(
    status: Optional[str] = None,
    category: Optional[str] = None,
    limit: int = 100
) -> List[Dict[str, Any]]:
    session = SessionLocal()
    try:
        query = session.query(UserFeedback)
        if status and status != "all":
            query = query.filter(UserFeedback.status == status)
        if category and category != "all":
            query = query.filter(UserFeedback.category == category)
        items = query.order_by(desc(UserFeedback.created_at)).limit(limit).all()
        return [item.to_dict() for item in items]
    finally:
        session.close()


def update_feedback_status(feedback_id: int, status: str) -> Optional[Dict[str, Any]]:
    session = SessionLocal()
    try:
        fb = session.query(UserFeedback).filter(UserFeedback.id == feedback_id).first()
        if fb:
            fb.status = status
            session.commit()
            session.refresh(fb)
            return fb.to_dict()
        return None
    finally:
        session.close()


# Admin Analytics Overview
def get_admin_analytics_summary() -> Dict[str, Any]:
    session = SessionLocal()
    try:
        now = datetime.datetime.utcnow()
        day_ago = now - datetime.timedelta(days=1)
        week_ago = now - datetime.timedelta(days=7)

        total_users = session.query(func.count(User.id)).scalar() or 0
        new_users_today = session.query(func.count(User.id)).filter(User.created_at >= day_ago).scalar() or 0
        new_users_7d = session.query(func.count(User.id)).filter(User.created_at >= week_ago).scalar() or 0

        # Unique active sessions/users
        active_users_today = session.query(func.count(func.distinct(UserPageView.session_id))).filter(
            UserPageView.created_at >= day_ago
        ).scalar() or 0
        active_users_7d = session.query(func.count(func.distinct(UserPageView.session_id))).filter(
            UserPageView.created_at >= week_ago
        ).scalar() or 0

        # Pageviews
        total_pageviews = session.query(func.count(UserPageView.id)).scalar() or 0
        pageviews_today = session.query(func.count(UserPageView.id)).filter(UserPageView.created_at >= day_ago).scalar() or 0
        pageviews_7d = session.query(func.count(UserPageView.id)).filter(UserPageView.created_at >= week_ago).scalar() or 0

        # Top pages
        top_pages_query = session.query(
            UserPageView.path,
            func.count(UserPageView.id).label("count")
        ).group_by(UserPageView.path).order_by(desc("count")).limit(8).all()
        top_pages = [{"path": row[0], "count": row[1]} for row in top_pages_query]

        # Device breakdown
        mobile_count = session.query(func.count(UserPageView.id)).filter(UserPageView.device_type == "mobile").scalar() or 0
        desktop_count = session.query(func.count(UserPageView.id)).filter(UserPageView.device_type == "desktop").scalar() or 0

        # Top Followed Teams
        top_teams_query = session.query(
            UserFavoriteTeam.team_abbrev,
            func.count(UserFavoriteTeam.id).label("count")
        ).group_by(UserFavoriteTeam.team_abbrev).order_by(desc("count")).limit(10).all()
        top_teams = [{"team_abbrev": row[0], "count": row[1]} for row in top_teams_query]

        # Feedback summary
        total_feedback = session.query(func.count(UserFeedback.id)).scalar() or 0
        new_feedback = session.query(func.count(UserFeedback.id)).filter(UserFeedback.status == "new").scalar() or 0
        resolved_feedback = session.query(func.count(UserFeedback.id)).filter(UserFeedback.status == "resolved").scalar() or 0
        recent_feedback = session.query(UserFeedback).order_by(desc(UserFeedback.created_at)).limit(5).all()

        return {
            "users": {
                "total": total_users,
                "new_today": new_users_today,
                "new_7d": new_users_7d,
                "active_today": active_users_today,
                "active_7d": active_users_7d
            },
            "pageviews": {
                "total": total_pageviews,
                "today": pageviews_today,
                "last_7d": pageviews_7d,
                "top_pages": top_pages,
                "device_breakdown": {
                    "desktop": desktop_count,
                    "mobile": mobile_count
                }
            },
            "top_teams": top_teams,
            "feedback": {
                "total": total_feedback,
                "new": new_feedback,
                "resolved": resolved_feedback,
                "recent": [f.to_dict() for f in recent_feedback]
            }
        }
    finally:
        session.close()


# Completed Game Caching
def get_cached_game(game_id: str) -> Optional[Dict[str, Any]]:
    session = SessionLocal()
    try:
        entry = session.query(CompletedGameCache).filter(CompletedGameCache.game_id == str(game_id)).first()
        if entry:
            return json.loads(entry.data_json)
        return None
    except Exception as e:
        print(f"Error reading game cache {game_id}: {e}")
        return None
    finally:
        session.close()


def save_cached_game(game_id: str, game_state: str, data: Dict[str, Any]) -> None:
    session = SessionLocal()
    try:
        gid = str(game_id)
        data_str = json.dumps(data)
        existing = session.query(CompletedGameCache).filter(CompletedGameCache.game_id == gid).first()
        if existing:
            existing.game_state = game_state
            existing.data_json = data_str
            existing.updated_at = datetime.datetime.utcnow()
        else:
            new_entry = CompletedGameCache(
                game_id=gid,
                game_state=game_state,
                data_json=data_str
            )
            session.add(new_entry)
        session.commit()
    except Exception as e:
        session.rollback()
        print(f"Error saving game cache {game_id}: {e}")
    finally:
        session.close()



class PushSubscription(Base):
    __tablename__ = "push_subscriptions"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    endpoint = Column(Text, unique=True, nullable=False)
    p256dh = Column(String(255), nullable=False)
    auth = Column(String(255), nullable=False)
    teams_json = Column(Text, default="[]", nullable=False)
    created_at = Column(DateTime, default=datetime.datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.datetime.utcnow)

    def to_dict(self):
        try:
            teams = json.loads(self.teams_json or "[]")
        except Exception:
            teams = []
        return {
            "id": self.id,
            "user_id": self.user_id,
            "endpoint": self.endpoint,
            "keys": {"p256dh": self.p256dh, "auth": self.auth},
            "teams": teams,
        }


# Ensure newly added tables (e.g. push_subscriptions) exist
Base.metadata.create_all(bind=engine)


def upsert_push_subscription(
    endpoint: str,
    p256dh: str,
    auth: str,
    teams: List[str],
    user_id: Optional[int] = None,
) -> Dict[str, Any]:
    session = SessionLocal()
    try:
        clean_teams = sorted({t.upper() for t in teams if t})
        existing = session.query(PushSubscription).filter(PushSubscription.endpoint == endpoint).first()
        if existing:
            existing.p256dh = p256dh
            existing.auth = auth
            existing.teams_json = json.dumps(clean_teams)
            if user_id is not None:
                existing.user_id = user_id
            existing.updated_at = datetime.datetime.utcnow()
            row = existing
        else:
            row = PushSubscription(
                user_id=user_id,
                endpoint=endpoint,
                p256dh=p256dh,
                auth=auth,
                teams_json=json.dumps(clean_teams),
            )
            session.add(row)
        session.commit()
        return row.to_dict()
    except Exception as e:
        session.rollback()
        print(f"Error saving push subscription: {e}")
        raise
    finally:
        session.close()


def delete_push_subscription(endpoint: str) -> bool:
    session = SessionLocal()
    try:
        deleted = session.query(PushSubscription).filter(PushSubscription.endpoint == endpoint).delete()
        session.commit()
        return deleted > 0
    except Exception as e:
        session.rollback()
        print(f"Error deleting push subscription: {e}")
        return False
    finally:
        session.close()


def get_push_subscriptions_for_teams(team_abbrs: List[str]) -> List[Dict[str, Any]]:
    session = SessionLocal()
    try:
        target_set = {t.upper() for t in team_abbrs if t}
        rows = session.query(PushSubscription).all()
        matched = []
        for r in rows:
            d = r.to_dict()
            sub_teams = set(d.get("teams") or [])
            # If user subscribed with no specific team filter, notify for all games; otherwise match followed teams
            if not sub_teams or (sub_teams & target_set):
                matched.append(d)
        return matched
    finally:
        session.close()


def get_push_subscription_by_endpoint(endpoint: str) -> Optional[Dict[str, Any]]:
    session = SessionLocal()
    try:
        row = session.query(PushSubscription).filter(PushSubscription.endpoint == endpoint).first()
        return row.to_dict() if row else None
    finally:
        session.close()


def get_all_push_subscription_teams():
    """Return (has_any_subs, watch_all_teams, subscribed_team_set)."""
    session = SessionLocal()
    try:
        rows = session.query(PushSubscription).all()
        if not rows:
            return False, False, set()
        watch_all = False
        teams = set()
        for r in rows:
            d = r.to_dict()
            sub_teams = d.get("teams") or []
            if not sub_teams:
                watch_all = True
            else:
                for t in sub_teams:
                    if t:
                        teams.add(str(t).upper())
        return True, watch_all, teams
    finally:
        session.close()



# ==========================================
# Injuries, News & Lifetime H2H Persistence
# (Shared by Web App & Future Discord Bot)
# ==========================================

class InjuryRecord(Base):
    __tablename__ = "injuries"

    id = Column(Integer, primary_key=True, index=True)
    source_key = Column(String(120), unique=True, nullable=False, index=True)
    team_abbr = Column(String(10), nullable=False, index=True)
    player_name = Column(String(120), nullable=False)
    position = Column(String(16), nullable=True)
    status = Column(String(40), nullable=False, index=True)
    short_comment = Column(Text, nullable=True)
    long_comment = Column(Text, nullable=True)
    return_date = Column(String(40), nullable=True)
    headshot = Column(String(300), nullable=True)
    is_active = Column(Boolean, default=True, nullable=False, index=True)
    first_seen_at = Column(DateTime, default=datetime.datetime.utcnow)
    status_changed_at = Column(DateTime, default=datetime.datetime.utcnow, index=True)
    updated_at = Column(DateTime, default=datetime.datetime.utcnow)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "id": self.id,
            "sourceKey": self.source_key,
            "teamAbbr": self.team_abbr,
            "playerName": self.player_name,
            "position": self.position,
            "status": self.status,
            "shortComment": self.short_comment,
            "longComment": self.long_comment,
            "returnDate": self.return_date,
            "headshot": self.headshot,
            "isActive": bool(self.is_active),
            "firstSeenAt": self.first_seen_at.isoformat() if self.first_seen_at else None,
            "statusChangedAt": self.status_changed_at.isoformat() if self.status_changed_at else None,
            "updatedAt": self.updated_at.isoformat() if self.updated_at else None,
        }


class NewsArticle(Base):
    __tablename__ = "news_articles"

    id = Column(Integer, primary_key=True, index=True)
    guid = Column(String(300), unique=True, nullable=False, index=True)
    title = Column(String(300), nullable=False)
    url = Column(String(500), nullable=False)
    source = Column(String(60), nullable=False, index=True)
    summary = Column(Text, nullable=True)
    published_at = Column(DateTime, nullable=True, index=True)
    team_abbrs_json = Column(Text, default="[]")
    created_at = Column(DateTime, default=datetime.datetime.utcnow, index=True)

    def to_dict(self) -> Dict[str, Any]:
        try:
            teams = json.loads(self.team_abbrs_json or "[]")
        except Exception:
            teams = []
        return {
            "id": self.id,
            "guid": self.guid,
            "title": self.title,
            "url": self.url,
            "source": self.source,
            "summary": self.summary,
            "publishedAt": self.published_at.isoformat() if self.published_at else None,
            "teams": teams,
            "createdAt": self.created_at.isoformat() if self.created_at else None,
        }


class LifetimeMatchupCache(Base):
    __tablename__ = "lifetime_matchups"

    pair_key = Column(String(20), primary_key=True, index=True)
    payload_json = Column(Text, nullable=False)
    updated_at = Column(DateTime, default=datetime.datetime.utcnow)


Base.metadata.create_all(bind=engine)


def sync_injuries_db(records: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """
    Upsert active injury records, mark missing ones inactive, and bump status_changed_at
    only when a new injury appears or an existing player's status changes.
    """
    session = SessionLocal()
    now = datetime.datetime.utcnow()
    try:
        existing_rows = session.query(InjuryRecord).all()
        existing_map = {r.source_key: r for r in existing_rows}
        seen_keys = set()

        for rec in records:
            sk = rec["sourceKey"]
            seen_keys.add(sk)
            row = existing_map.get(sk)
            if row:
                status_changed = (row.status != rec["status"]) or (not row.is_active)
                row.team_abbr = rec["teamAbbr"]
                row.player_name = rec["playerName"]
                row.position = rec.get("position")
                row.status = rec["status"]
                row.short_comment = rec.get("shortComment")
                row.long_comment = rec.get("longComment")
                row.return_date = rec.get("returnDate")
                row.headshot = rec.get("headshot")
                row.is_active = True
                row.updated_at = now
                if status_changed:
                    row.status_changed_at = now
            else:
                session.add(
                    InjuryRecord(
                        source_key=sk,
                        team_abbr=rec["teamAbbr"],
                        player_name=rec["playerName"],
                        position=rec.get("position"),
                        status=rec["status"],
                        short_comment=rec.get("shortComment"),
                        long_comment=rec.get("longComment"),
                        return_date=rec.get("returnDate"),
                        headshot=rec.get("headshot"),
                        is_active=True,
                        first_seen_at=now,
                        status_changed_at=now,
                        updated_at=now,
                    )
                )

        # Mark previously active injuries no longer on the report as inactive (recovered)
        for sk, row in existing_map.items():
            if row.is_active and sk not in seen_keys:
                row.is_active = False
                row.status = "Recovered"
                row.status_changed_at = now
                row.updated_at = now

        session.commit()
        active = (
            session.query(InjuryRecord)
            .filter(InjuryRecord.is_active == True)
            .order_by(InjuryRecord.team_abbr, InjuryRecord.player_name)
            .all()
        )
        return [r.to_dict() for r in active]
    except Exception as e:
        session.rollback()
        print(f"Error syncing injuries: {e}")
        return []
    finally:
        session.close()


def query_injuries_db(
    team_abbr: Optional[str] = None,
    since_iso: Optional[str] = None,
    include_inactive: bool = False,
) -> List[Dict[str, Any]]:
    session = SessionLocal()
    try:
        q = session.query(InjuryRecord)
        if not include_inactive:
            q = q.filter(InjuryRecord.is_active == True)
        if team_abbr:
            q = q.filter(InjuryRecord.team_abbr == team_abbr.upper())
        if since_iso:
            try:
                since_dt = datetime.datetime.fromisoformat(since_iso.replace("Z", ""))
                q = q.filter(InjuryRecord.status_changed_at >= since_dt)
            except Exception:
                pass
        rows = q.order_by(desc(InjuryRecord.status_changed_at), InjuryRecord.player_name).all()
        return [r.to_dict() for r in rows]
    finally:
        session.close()


def upsert_news_articles_db(items: List[Dict[str, Any]]) -> None:
    session = SessionLocal()
    now = datetime.datetime.utcnow()
    try:
        for item in items:
            guid = item.get("guid")
            if not guid:
                continue
            existing = session.query(NewsArticle).filter(NewsArticle.guid == guid).first()
            if existing:
                continue
            pub_dt = item.get("publishedAt")
            if isinstance(pub_dt, str):
                try:
                    pub_dt = datetime.datetime.fromisoformat(pub_dt.replace("Z", ""))
                except Exception:
                    pub_dt = now
            session.add(
                NewsArticle(
                    guid=guid[:300],
                    title=(item.get("title") or "")[:300],
                    url=(item.get("url") or "")[:500],
                    source=(item.get("source") or "NHL")[:60],
                    summary=item.get("summary"),
                    published_at=pub_dt or now,
                    team_abbrs_json=json.dumps(item.get("teams") or []),
                    created_at=now,
                )
            )
        session.commit()
    except Exception as e:
        session.rollback()
        print(f"Error upserting news articles: {e}")
    finally:
        session.close()


def query_news_articles_db(
    team_abbrs: Optional[List[str]] = None,
    limit: int = 20,
    since_iso: Optional[str] = None,
    league: str = "nhl",
) -> List[Dict[str, Any]]:
    session = SessionLocal()
    try:
        q = session.query(NewsArticle)
        if league == "pwhl":
            q = q.filter(NewsArticle.guid.like("pwhl:%"))
        else:
            q = q.filter(~NewsArticle.guid.like("pwhl:%"))
        if since_iso:
            try:
                since_dt = datetime.datetime.fromisoformat(since_iso.replace("Z", ""))
                q = q.filter(NewsArticle.created_at >= since_dt)
            except Exception:
                pass
        rows = q.order_by(desc(NewsArticle.published_at), desc(NewsArticle.created_at)).limit(200).all()
        results = [r.to_dict() for r in rows]
        if team_abbrs:
            target = {t.upper() for t in team_abbrs if t}
            results = [r for r in results if target.intersection(set(r.get("teams") or []))]
        return results[: max(1, min(limit, 50))]
    finally:
        session.close()


def get_lifetime_matchup_db(pair_key: str, max_age_hours: int = 24) -> Optional[Dict[str, Any]]:
    session = SessionLocal()
    try:
        row = session.query(LifetimeMatchupCache).filter(LifetimeMatchupCache.pair_key == pair_key).first()
        if not row:
            return None
        if row.updated_at and (datetime.datetime.utcnow() - row.updated_at).total_seconds() > max_age_hours * 3600:
            return None
        return json.loads(row.payload_json)
    except Exception:
        return None
    finally:
        session.close()


def save_lifetime_matchup_db(pair_key: str, payload: Dict[str, Any]) -> None:
    session = SessionLocal()
    try:
        now = datetime.datetime.utcnow()
        row = session.query(LifetimeMatchupCache).filter(LifetimeMatchupCache.pair_key == pair_key).first()
        if row:
            row.payload_json = json.dumps(payload)
            row.updated_at = now
        else:
            session.add(LifetimeMatchupCache(pair_key=pair_key, payload_json=json.dumps(payload), updated_at=now))
        session.commit()
    except Exception as e:
        session.rollback()
        print(f"Error saving lifetime matchup: {e}")
    finally:
        session.close()
