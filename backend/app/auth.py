"""Accounts, password hashing (scrypt), signed bearer tokens, and HttpOnly cookie + CSRF auth. Standard library only."""
import base64
import hashlib
import hmac
import json
import re
import secrets
import threading
import time
from datetime import datetime, timezone
from fastapi import Cookie, Depends, Header, HTTPException, Request, Response
from . import config, db

USERNAME_RE = re.compile(r"^[a-z0-9._-]{3,40}$")
MAX_FAILS, LOCK_SECONDS = 5, 300
SESSION_COOKIE = "tc_session"
CSRF_COOKIE = "tc_csrf"
_fails_lock = threading.Lock()
_fails: dict[str, list[float]] = {}  # username -> [fail_count, locked_until]


def _secret() -> bytes:
    if config.SECRET:
        return config.SECRET.encode()
    with db.transaction() as c:
        s = db.state_get_tx(c, "secret")
        if not s:
            s = secrets.token_hex(32)
            db.state_set_tx(c, "secret", s)
        return s.encode()


def hash_password(pw: str) -> str:
    salt = secrets.token_bytes(16)
    h = hashlib.scrypt(pw.encode(), salt=salt, n=2 ** 14, r=8, p=1, dklen=32)
    return f"scrypt${salt.hex()}${h.hex()}"


def verify_password(pw: str, stored: str) -> bool:
    try:
        _, salt, h = stored.split("$")
        got = hashlib.scrypt(pw.encode(), salt=bytes.fromhex(salt), n=2 ** 14, r=8, p=1, dklen=32)
        return hmac.compare_digest(got.hex(), h)
    except Exception:
        return False


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def make_token(username: str) -> str:
    body = _b64(json.dumps({"sub": username, "exp": int(time.time()) + config.TOKEN_TTL}).encode())
    sig = _b64(hmac.new(_secret(), body.encode(), hashlib.sha256).digest())
    return f"{body}.{sig}"


def parse_token(token: str) -> dict | None:
    try:
        body, sig = token.split(".")
        good = _b64(hmac.new(_secret(), body.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(sig, good):
            return None
        claims = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
        return claims if claims["exp"] > time.time() else None
    except Exception:
        return None


def set_session_cookies(response: Response, token: str) -> str:
    csrf = secrets.token_urlsafe(24)
    response.set_cookie(
        key=SESSION_COOKIE,
        value=token,
        max_age=config.TOKEN_TTL,
        httponly=True,
        samesite=config.COOKIE_SAMESITE,
        secure=config.COOKIE_SECURE,
        path="/",
    )
    response.set_cookie(
        key=CSRF_COOKIE,
        value=csrf,
        max_age=config.TOKEN_TTL,
        httponly=False,
        samesite=config.COOKIE_SAMESITE,
        secure=config.COOKIE_SECURE,
        path="/",
    )
    return csrf


def clear_session_cookies(response: Response) -> None:
    response.delete_cookie(
        key=SESSION_COOKIE,
        path="/",
        httponly=True,
        samesite=config.COOKIE_SAMESITE,
        secure=config.COOKIE_SECURE,
    )
    response.delete_cookie(
        key=CSRF_COOKIE,
        path="/",
        httponly=False,
        samesite=config.COOKIE_SAMESITE,
        secure=config.COOKIE_SECURE,
    )


def _public(row) -> dict:
    return {"username": row["username"], "display_name": row["display_name"], "role": row["role"]}


def get_user(username: str) -> dict | None:
    with db.conn() as c:
        row = c.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
    return _public(row) if row else None


def user_count() -> int:
    with db.conn() as c:
        return c.execute("SELECT COUNT(*) AS n FROM users").fetchone()["n"]


def bootstrap_admin() -> None:
    """Optional env-based admin bootstrap for production deployments."""
    if not config.ADMIN_USERNAME or not config.ADMIN_PASSWORD:
        return
    uname = config.ADMIN_USERNAME.strip().lower()
    if not USERNAME_RE.match(uname):
        return
    with db.transaction() as c:
        if not c.execute("SELECT 1 FROM users WHERE username=?", (uname,)).fetchone():
            c.execute(
                "INSERT INTO users(username,display_name,pw,role,created_at) VALUES(?,?,?,?,?)",
                (
                    uname,
                    config.ADMIN_DISPLAY_NAME.strip() or uname,
                    hash_password(config.ADMIN_PASSWORD),
                    "admin",
                    datetime.now(timezone.utc).isoformat(timespec="seconds"),
                ),
            )


def register(username: str, password: str, display_name: str) -> dict:
    username = username.strip().lower()
    if not USERNAME_RE.match(username):
        raise HTTPException(422, "Username must be 3-40 characters: letters, digits, dot, dash or underscore")
    with db.transaction() as c:
        count = c.execute("SELECT COUNT(*) AS n FROM users").fetchone()["n"]
        if count == 0 and not config.ALLOW_FIRST_ADMIN and not config.OPEN_SIGNUP:
            raise HTTPException(403, "Sign-up is closed. Ask an admin for an account")
        if count > 0 and not config.OPEN_SIGNUP:
            raise HTTPException(403, "Sign-up is closed. Ask an admin for an account")
        if c.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
            raise HTTPException(409, "That username is taken")
        role = "admin" if (count == 0 and config.ALLOW_FIRST_ADMIN) else "analyst"
        c.execute(
            "INSERT INTO users(username,display_name,pw,role,created_at) VALUES(?,?,?,?,?)",
            (
                username,
                display_name.strip() or username,
                hash_password(password),
                role,
                datetime.now(timezone.utc).isoformat(timespec="seconds"),
            ),
        )
    return get_user(username)  # type: ignore[return-value]


def login(username: str, password: str) -> dict:
    username = username.strip().lower()
    now = time.time()
    with _fails_lock:
        if len(_fails) > 1000:
            expired = [k for k, v in _fails.items() if v[1] and v[1] <= now]
            for k in expired:
                _fails.pop(k, None)
        fails = list(_fails.get(username, [0, 0.0]))
    if fails[1] > now:
        raise HTTPException(429, f"Too many failed attempts. Try again in {int(fails[1] - now) // 60 + 1} minutes")
    with db.conn() as c:
        row = c.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
    # verify even for unknown users so response time does not reveal which usernames exist
    ok = verify_password(password, row["pw"] if row else "scrypt$00$00") and row is not None
    if not ok:
        with _fails_lock:
            cur = _fails.get(username, [0, 0.0])
            cur[0] += 1
            if cur[0] >= MAX_FAILS:
                cur = [0, time.time() + LOCK_SECONDS]
            _fails[username] = cur
        raise HTTPException(401, "Incorrect username or password")
    with _fails_lock:
        _fails.pop(username, None)
    return _public(row)


def current_user(
    request: Request,
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None),
    x_csrf_token: str | None = Header(default=None),
    tc_session: str | None = Cookie(default=None),
    tc_csrf: str | None = Cookie(default=None),
) -> dict:
    if config.AUTH_DISABLED:
        return {"username": "anonymous", "display_name": "Anonymous", "role": "admin"}
    if config.API_KEY and x_api_key and hmac.compare_digest(x_api_key, config.API_KEY):
        return {"username": "service", "display_name": "Service key", "role": "analyst"}
    if authorization and authorization.lower().startswith("bearer "):
        claims = parse_token(authorization[7:])
        user = get_user(claims["sub"]) if claims else None
        if user:
            return user
    if tc_session:
        # Enforce double-submit CSRF check on mutating requests when authenticated via browser cookie
        if request.method in ("POST", "PUT", "PATCH", "DELETE"):
            if not tc_csrf or not x_csrf_token or not hmac.compare_digest(tc_csrf, x_csrf_token):
                raise HTTPException(403, "CSRF validation failed")
        claims = parse_token(tc_session)
        user = get_user(claims["sub"]) if claims else None
        if user:
            return user
    raise HTTPException(401, "Sign in required", headers={"WWW-Authenticate": "Bearer"})


def require_admin(user: dict = Depends(current_user)) -> dict:
    if user["role"] != "admin":
        raise HTTPException(403, "Only an admin can do this")
    return user
