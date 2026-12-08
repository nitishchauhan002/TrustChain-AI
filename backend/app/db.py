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
        c.execute("DELETE FROM state WHERE key != 'secret'")
        c.execute("DELETE FROM sqlite_sequence WHERE name='ledger'")
        if include_users:
            c.execute("DELETE FROM users")
