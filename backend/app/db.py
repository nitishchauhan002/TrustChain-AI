from contextlib import contextmanager
import json
import sqlite3
import threading
from pathlib import Path
from . import config

LOCK = threading.RLock()


def _open() -> sqlite3.Connection:
    Path(config.DB_PATH).parent.mkdir(parents=True, exist_ok=True)
    c = sqlite3.connect(config.DB_PATH, check_same_thread=False, timeout=30, isolation_level=None)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA busy_timeout=30000")
    c.execute("PRAGMA journal_mode=WAL")
    c.execute("PRAGMA synchronous=NORMAL")
    return c


@contextmanager
def conn():
    """Read/write connection context manager that commits on clean exit and always closes."""
    c = _open()
    try:
        c.execute("BEGIN")
        yield c
        c.execute("COMMIT")
    except Exception:
        try:
            c.execute("ROLLBACK")
        except sqlite3.Error:
            pass
        raise
    finally:
        c.close()


@contextmanager
def transaction():
    """Serialized immediate write transaction for atomic multi-step updates."""
    with LOCK:
        c = _open()
        try:
            c.execute("BEGIN IMMEDIATE")
            yield c
            c.execute("COMMIT")
        except Exception:
            try:
                c.execute("ROLLBACK")
            except sqlite3.Error:
                pass
            raise
        finally:
            c.close()


def init() -> None:
    with transaction() as c:
        c.execute("""
        CREATE TABLE IF NOT EXISTS ledger(
            seq INTEGER PRIMARY KEY AUTOINCREMENT,
            entry_type TEXT NOT NULL,
            decision_id TEXT NOT NULL,
            payload TEXT NOT NULL,
            prev_hash TEXT NOT NULL,
            hash TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
        """)
        c.execute("CREATE INDEX IF NOT EXISTS idx_ledger_decision ON ledger(decision_id)")
        c.execute("CREATE INDEX IF NOT EXISTS idx_ledger_type_decision ON ledger(entry_type, decision_id)")
        c.execute("CREATE TABLE IF NOT EXISTS state(key TEXT PRIMARY KEY, value TEXT NOT NULL)")
        c.execute("""
        CREATE TABLE IF NOT EXISTS users(
            username TEXT PRIMARY KEY,
            display_name TEXT NOT NULL,
            pw TEXT NOT NULL,
            role TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
        """)
        c.execute("""
        CREATE TABLE IF NOT EXISTS agent_conversations(
            conversation_id TEXT PRIMARY KEY,
            username TEXT NOT NULL,
            title TEXT NOT NULL,
            decision_id TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """)
        c.execute("CREATE INDEX IF NOT EXISTS idx_agent_conv_user ON agent_conversations(username, updated_at)")
        c.execute("""
        CREATE TABLE IF NOT EXISTS agent_messages(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL,
            conversation_id TEXT NOT NULL,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            language TEXT NOT NULL DEFAULT 'en',
            feedback TEXT,
            meta TEXT NOT NULL DEFAULT '{}',
            created_at TEXT NOT NULL
        )
        """)
        cols = {r["name"] for r in c.execute("PRAGMA table_info(agent_messages)").fetchall()}
        if "feedback" not in cols:
            c.execute("ALTER TABLE agent_messages ADD COLUMN feedback TEXT")
        c.execute("CREATE INDEX IF NOT EXISTS idx_agent_conv ON agent_messages(username, conversation_id, id)")
        c.execute("""
        CREATE TABLE IF NOT EXISTS agent_events(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            request_id TEXT NOT NULL,
            username TEXT,
            conversation_id TEXT,
            event_type TEXT NOT NULL,
            mode TEXT NOT NULL,
            tools_json TEXT NOT NULL DEFAULT '[]',
            latency_ms REAL NOT NULL DEFAULT 0.0,
            prompt_tokens INTEGER NOT NULL DEFAULT 0,
            completion_tokens INTEGER NOT NULL DEFAULT 0,
            total_tokens INTEGER NOT NULL DEFAULT 0,
            fallback_used INTEGER NOT NULL DEFAULT 0,
            voice_used INTEGER NOT NULL DEFAULT 0,
            blocked_reason TEXT,
            feedback TEXT,
            created_at TEXT NOT NULL
        )
        """)
        c.execute("CREATE INDEX IF NOT EXISTS idx_agent_events_ts ON agent_events(created_at, username)")
        c.execute("""
        CREATE TABLE IF NOT EXISTS support_tickets(
            ticket_id TEXT PRIMARY KEY,
            username TEXT,
            full_name TEXT NOT NULL DEFAULT '',
            contact_email TEXT NOT NULL DEFAULT '',
            subject TEXT NOT NULL,
            category TEXT NOT NULL,
            description TEXT NOT NULL,
            priority TEXT NOT NULL DEFAULT 'medium',
            status TEXT NOT NULL DEFAULT 'open',
            assigned_to TEXT,
            is_public INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """)
        c.execute("CREATE INDEX IF NOT EXISTS idx_tickets_user ON support_tickets(username, updated_at)")
        c.execute("""
        CREATE TABLE IF NOT EXISTS support_messages(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ticket_id TEXT NOT NULL,
            sender_username TEXT NOT NULL,
            sender_role TEXT NOT NULL,
            message TEXT NOT NULL,
            attachment_name TEXT,
            created_at TEXT NOT NULL,
            FOREIGN KEY(ticket_id) REFERENCES support_tickets(ticket_id) ON DELETE CASCADE
        )
        """)
        c.execute("CREATE INDEX IF NOT EXISTS idx_ticket_msgs ON support_messages(ticket_id, id)")
        c.execute("""
        CREATE TABLE IF NOT EXISTS notifications(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL,
            category TEXT NOT NULL,
            title TEXT NOT NULL,
            message TEXT NOT NULL,
            link_path TEXT NOT NULL DEFAULT '/overview',
            is_read INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        )
        """)
        c.execute("CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(username, is_read, id)")
        c.execute("""
        CREATE TABLE IF NOT EXISTS user_preferences(
            username TEXT PRIMARY KEY,
            language TEXT NOT NULL DEFAULT 'auto',
            voice_rate REAL NOT NULL DEFAULT 1.0,
            voice_name TEXT NOT NULL DEFAULT '',
            auto_speak INTEGER NOT NULL DEFAULT 0,
            theme TEXT NOT NULL DEFAULT 'light',
            notifications_enabled INTEGER NOT NULL DEFAULT 1,
            tour_completed INTEGER NOT NULL DEFAULT 0,
            save_history INTEGER NOT NULL DEFAULT 1,
            updated_at TEXT NOT NULL
        )
        """)


def state_get_tx(c: sqlite3.Connection, key: str, default=None):
    row = c.execute("SELECT value FROM state WHERE key=?", (key,)).fetchone()
    return json.loads(row["value"]) if row else default


def state_set_tx(c: sqlite3.Connection, key: str, value) -> None:
    c.execute(
        "INSERT INTO state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (key, json.dumps(value)),
    )


def state_get(key: str, default=None):
    with LOCK, conn() as c:
        return state_get_tx(c, key, default)


def state_set(key: str, value) -> None:
    with transaction() as c:
        state_set_tx(c, key, value)


def wipe(include_users: bool = False) -> None:
    """Clears decisions, outcomes and learned state. Users and the token secret survive unless asked."""
    with transaction() as c:
        c.execute("DELETE FROM ledger")
        c.execute("DELETE FROM agent_messages")
        c.execute("DELETE FROM agent_conversations")
        c.execute("DELETE FROM agent_events")
        c.execute("DELETE FROM notifications")
        c.execute("DELETE FROM state WHERE key != 'secret'")
        c.execute("DELETE FROM sqlite_sequence WHERE name='ledger'")
        if include_users:
            c.execute("DELETE FROM support_messages")
            c.execute("DELETE FROM support_tickets")
            c.execute("DELETE FROM user_preferences")
            c.execute("DELETE FROM users")
