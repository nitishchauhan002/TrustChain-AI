"""User-specific notifications, preferences, profile settings, and runtime admin config."""
from __future__ import annotations

from datetime import datetime, timezone
from fastapi import HTTPException
from . import auth, config, db


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def get_runtime_config() -> dict:
    defaults = {
        "agent_enabled": config.AGENT_ENABLED,
        "agent_streaming": config.AGENT_STREAMING,
        "voice_enabled": config.VOICE_ENABLED,
        "documents_enabled": config.DOCUMENTS_ENABLED,
        "support_enabled": config.SUPPORT_ENABLED,
        "reports_enabled": config.REPORTS_ENABLED,
        "max_history": config.AGENT_MAX_HISTORY,
        "rate_limit_per_min": config.AGENT_RATE_LIMIT_PER_MIN,
    }
    saved = db.state_get("agent_runtime_config")
    if isinstance(saved, dict):
        defaults.update({k: saved[k] for k in defaults if k in saved})
    return defaults


def update_runtime_config(updates: dict, actor: str) -> dict:
    cfg = get_runtime_config()
    cfg.update(updates)
    cfg["updated_by"] = actor
    cfg["updated_at"] = _now()
    db.state_set("agent_runtime_config", cfg)
    return get_runtime_config()


def create_notification(
    username: str,
    *,
    category: str,
    title: str,
    message: str,
    link_path: str = "/overview",
) -> None:
    if not username or username in ("anonymous", "service"):
        return
    prefs = get_preferences(username)
    if not prefs.get("notifications_enabled", True):
        return
    with db.transaction() as c:
        c.execute(
            "INSERT INTO notifications(username, category, title, message, link_path, is_read, created_at) "
            "VALUES(?,?,?,?,?,0,?)",
            (username, category[:40], title[:120], message[:400], link_path[:120], _now()),
        )
        # Keep bounded per user (latest 100)
        c.execute(
            "DELETE FROM notifications WHERE username=? AND id NOT IN ("
            "SELECT id FROM notifications WHERE username=? ORDER BY id DESC LIMIT 100)",
            (username, username),
        )


def list_notifications(username: str, limit: int = 40) -> dict:
    with db.conn() as c:
        rows = c.execute(
            "SELECT id, category, title, message, link_path, is_read, created_at "
            "FROM notifications WHERE username=? ORDER BY id DESC LIMIT ?",
            (username, max(1, min(100, limit))),
        ).fetchall()
        unread = c.execute(
            "SELECT COUNT(*) AS n FROM notifications WHERE username=? AND is_read=0",
            (username,),
        ).fetchone()["n"]
    return {
        "unread_count": unread,
        "items": [
            {
                "id": r["id"],
                "category": r["category"],
                "title": r["title"],
                "message": r["message"],
                "link_path": r["link_path"],
                "is_read": bool(r["is_read"]),
                "created_at": r["created_at"],
            }
            for r in rows
        ],
    }


def mark_read(username: str, notification_id: int | None = None) -> dict:
    with db.transaction() as c:
        if notification_id is None:
            cur = c.execute("UPDATE notifications SET is_read=1 WHERE username=? AND is_read=0", (username,))
        else:
            cur = c.execute(
                "UPDATE notifications SET is_read=1 WHERE id=? AND username=?",
                (notification_id, username),
            )
    return {"updated": cur.rowcount}


def get_preferences(username: str) -> dict:
    with db.conn() as c:
        row = c.execute("SELECT * FROM user_preferences WHERE username=?", (username,)).fetchone()
    if not row:
        return {
            "language": "auto",
            "voice_rate": 1.0,
            "voice_name": "",
            "auto_speak": False,
            "theme": "light",
            "notifications_enabled": True,
            "tour_completed": False,
            "save_history": True,
            "updated_at": None,
        }
    return {
        "language": row["language"],
        "voice_rate": float(row["voice_rate"]),
        "voice_name": row["voice_name"],
        "auto_speak": bool(row["auto_speak"]),
        "theme": row["theme"],
        "notifications_enabled": bool(row["notifications_enabled"]),
        "tour_completed": bool(row["tour_completed"]),
        "save_history": bool(row["save_history"]),
        "updated_at": row["updated_at"],
    }


def save_preferences(username: str, prefs: dict) -> dict:
    now = _now()
    with db.transaction() as c:
        c.execute(
            """
            INSERT INTO user_preferences(
                username, language, voice_rate, voice_name, auto_speak, theme,
                notifications_enabled, tour_completed, save_history, updated_at
            ) VALUES(?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(username) DO UPDATE SET
                language=excluded.language,
                voice_rate=excluded.voice_rate,
                voice_name=excluded.voice_name,
                auto_speak=excluded.auto_speak,
                theme=excluded.theme,
                notifications_enabled=excluded.notifications_enabled,
                tour_completed=excluded.tour_completed,
                save_history=excluded.save_history,
                updated_at=excluded.updated_at
            """,
            (
                username,
                prefs["language"],
                float(prefs["voice_rate"]),
                str(prefs["voice_name"])[:120],
                1 if prefs["auto_speak"] else 0,
                prefs["theme"],
                1 if prefs["notifications_enabled"] else 0,
                1 if prefs["tour_completed"] else 0,
                1 if prefs["save_history"] else 0,
                now,
            ),
        )
    return get_preferences(username)


def update_display_name(username: str, display_name: str) -> dict:
    clean = display_name.strip()
    if not clean:
        raise HTTPException(422, "Display name cannot be blank")
    with db.transaction() as c:
        c.execute("UPDATE users SET display_name=? WHERE username=?", (clean[:60], username))
    u = auth.get_user(username)
    if not u:
        raise HTTPException(404, "User not found")
    return u


def change_password(username: str, current_pw: str, new_pw: str) -> dict:
    if current_pw == new_pw:
        raise HTTPException(422, "New password must differ from current password")
    with db.conn() as c:
        row = c.execute("SELECT pw FROM users WHERE username=?", (username,)).fetchone()
    if not row or not auth.verify_password(current_pw, row["pw"]):
        raise HTTPException(401, "Current password is incorrect")
    new_hash = auth.hash_password(new_pw)
    with db.transaction() as c:
        c.execute("UPDATE users SET pw=? WHERE username=?", (new_hash, username))
    create_notification(
        username,
        category="security",
        title="Password Updated",
        message="Your account password was changed successfully.",
        link_path="/settings",
    )
    return {"status": "password_updated"}
