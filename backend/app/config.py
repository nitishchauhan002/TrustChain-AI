"""Central configuration. Everything tunable lives here or in policies.yaml."""
import os
from pathlib import Path
from dotenv import load_dotenv

BASE = Path(__file__).resolve().parent
PROJECT_ROOT = BASE.parent.parent
ROOT_ENV_PATH = PROJECT_ROOT / ".env"
BACKEND_ENV_PATH = BASE.parent / ".env"

if os.getenv("TRUSTCHAIN_IGNORE_DOTENV", "").strip().lower() not in ("1", "true", "yes"):
    if ROOT_ENV_PATH.is_file():
        load_dotenv(ROOT_ENV_PATH, override=False)
    elif BACKEND_ENV_PATH.is_file():
        load_dotenv(BACKEND_ENV_PATH, override=False)


def _env_str(name: str, default: str = "") -> str:
    val = os.getenv(name)
    if val is None:
        return default
    return val.strip()


def _env_bool(name: str, default: bool) -> bool:
    val = os.getenv(name)
    if val is None or not val.strip():
        return default
    norm = val.strip().lower()
    if norm in ("1", "true", "yes", "on"):
        return True
    if norm in ("0", "false", "no", "off"):
        return False
    raise ValueError(f"Invalid boolean value for {name}: {val!r}")


def _env_int(name: str, default: int, lo: int, hi: int) -> int:
    val = os.getenv(name)
    if val is None or not val.strip():
        return default
    try:
        parsed = int(val.strip())
    except ValueError as exc:
        raise ValueError(f"Invalid integer value for {name}: {val!r}") from exc
    if not (lo <= parsed <= hi):
        raise ValueError(f"{name} must be between {lo} and {hi}, got {parsed}")
    return parsed


def _env_float(name: str, default: float, lo: float, hi: float) -> float:
    val = os.getenv(name)
    if val is None or not val.strip():
        return default
    try:
        parsed = float(val.strip())
    except ValueError as exc:
        raise ValueError(f"Invalid float value for {name}: {val!r}") from exc
    if not (lo <= parsed <= hi):
        raise ValueError(f"{name} must be between {lo} and {hi}, got {parsed}")
    return parsed


ENV = _env_str("TRUSTCHAIN_ENV", "development").lower()
IS_PROD = ENV == "production"

_railway_mount = _env_str("RAILWAY_VOLUME_MOUNT_PATH", "")
_default_db = str(Path(_railway_mount) / "trustchain.db") if _railway_mount else str(BASE.parent / "data" / "trustchain.db")
DB_PATH = _env_str("TRUSTCHAIN_DB") or _default_db
POLICY_PATH = _env_str("TRUSTCHAIN_POLICY") or str(BASE / "policies.yaml")
LOG_LEVEL = _env_str("TRUSTCHAIN_LOG_LEVEL", "INFO").upper()
API_KEY = _env_str("TRUSTCHAIN_API_KEY", "")  # empty = service key disabled
ENABLE_DOCS = _env_bool("TRUSTCHAIN_ENABLE_DOCS", True)

# --- Groq LLM Configuration (optional; deterministic rules always available as fallback) ---
LLM_PROVIDER = _env_str("TRUSTCHAIN_LLM_PROVIDER", "groq").lower() or "groq"
GROQ_API_KEY = _env_str("GROQ_API_KEY", "")
LLM_MODEL = _env_str("TRUSTCHAIN_LLM_MODEL", "openai/gpt-oss-120b") or "openai/gpt-oss-120b"
GROQ_BASE_URL = (_env_str("GROQ_BASE_URL", "https://api.groq.com/openai/v1") or "https://api.groq.com/openai/v1").rstrip("/")
LLM_ENABLED = _env_bool("TRUSTCHAIN_LLM_ENABLED", True)
LLM_TEMPERATURE = _env_float("TRUSTCHAIN_LLM_TEMPERATURE", 0.0, 0.0, 1.0)
LLM_MAX_TOKENS = _env_int("TRUSTCHAIN_LLM_MAX_TOKENS", 1024, 64, 4096)
LLM_TIMEOUT = _env_float("TRUSTCHAIN_LLM_TIMEOUT", 20.0, 1.0, 120.0)
LLM_MAX_RETRIES = _env_int("TRUSTCHAIN_LLM_MAX_RETRIES", 2, 0, 5)

# --- TrustBot Conversational AI Assistant Configuration ---
AGENT_ENABLED = _env_bool("TRUSTCHAIN_AGENT_ENABLED", True)
AGENT_MODEL = _env_str("TRUSTCHAIN_AGENT_MODEL", LLM_MODEL) or LLM_MODEL
AGENT_MAX_TOKENS = _env_int("TRUSTCHAIN_AGENT_MAX_TOKENS", 1024, 128, 4096)
AGENT_TEMPERATURE = _env_float("TRUSTCHAIN_AGENT_TEMPERATURE", 0.2, 0.0, 1.0)
AGENT_TIMEOUT = _env_float("TRUSTCHAIN_AGENT_TIMEOUT", 30.0, 2.0, 120.0)
AGENT_MAX_RETRIES = _env_int("TRUSTCHAIN_AGENT_MAX_RETRIES", 2, 0, 5)
AGENT_MAX_HISTORY = _env_int("TRUSTCHAIN_AGENT_MAX_HISTORY", 10, 2, 40)
AGENT_RATE_LIMIT_PER_MIN = _env_int("TRUSTCHAIN_AGENT_RATE_LIMIT", 30, 5, 300)
AGENT_STREAMING = _env_bool("TRUSTCHAIN_AGENT_STREAMING", True)
VOICE_ENABLED = _env_bool("TRUSTCHAIN_VOICE_ENABLED", True)
DOCUMENTS_ENABLED = _env_bool("TRUSTCHAIN_DOCUMENTS_ENABLED", True)
SUPPORT_ENABLED = _env_bool("TRUSTCHAIN_SUPPORT_ENABLED", True)
REPORTS_ENABLED = _env_bool("TRUSTCHAIN_REPORTS_ENABLED", True)
AGENT_ANALYTICS_ENABLED = _env_bool("TRUSTCHAIN_AGENT_ANALYTICS_ENABLED", True)
VISION_MODEL = _env_str("TRUSTCHAIN_VISION_MODEL", "")  # Optional multimodal model for scanned docs
DOCUMENT_MAX_BYTES = _env_int("TRUSTCHAIN_DOCUMENT_MAX_BYTES", 5 * 1024 * 1024, 100_000, 20 * 1024 * 1024)
DOCUMENT_MAX_PAGES = _env_int("TRUSTCHAIN_DOCUMENT_MAX_PAGES", 10, 1, 30)
CONTACT_EMAIL = _env_str("TRUSTCHAIN_CONTACT_EMAIL", "")
GITHUB_URL = _env_str("TRUSTCHAIN_GITHUB_URL", "https://github.com/nitishchauhan002/TrustChain-AI")
TEAM_PROFILE_JSON = _env_str("TRUSTCHAIN_TEAM_JSON", "")

PRODUCT_VERSION = "3.0.0"
MODEL_VERSION = "trustchain-1.0"
ALGORITHM_VERSION = "online-logit-decay-v1"
TRACE_SCHEMA_VERSION = "2.0"

# Online logistic model: z = bias + sum(weight_f * (effective_f - 0.5)); p_repay = sigmoid(z)
# 'effective' pulls a raw signal toward neutral (0.5) in proportion to source reliability.
INITIAL_PARAMS = {
    "version": 0,
    "bias": 0.2,
    "weights": {"credit": 3.0, "affordability": 2.4, "employment": 1.6, "banking": 0.8, "notes": 0.4},
    "reliability": {
        "credit_bureau": 0.95,
        "bank_statement": 0.90,
        "salary_slip": 0.85,
        "hr_letter": 0.60,
        "self_declared": 0.50,
        "notes_inferred": 0.50,
    },
}
LR_WEIGHT = 0.8
LR_BIAS = 0.3
LR_RELIABILITY = 0.05
LR_DECAY = 0.005  # conservative inverse-step decay to stabilize later online updates
W_MIN, W_MAX = 0.05, 8.0
R_MIN, R_MAX = 0.20, 0.99
LATE_VALUE = 0.3  # a late payment counts as a partial failure

# --- auth & security ---
SECRET = _env_str("TRUSTCHAIN_SECRET", "")  # empty = generated once and stored in the DB (dev)
TOKEN_TTL = _env_int("TRUSTCHAIN_TOKEN_TTL", 28800, 60, 86400 * 30)  # seconds (default 8 h)
OPEN_SIGNUP = _env_bool("TRUSTCHAIN_OPEN_SIGNUP", not IS_PROD)
ALLOW_FIRST_ADMIN = _env_bool("TRUSTCHAIN_ALLOW_FIRST_ADMIN", not IS_PROD)
AUTH_DISABLED = False if IS_PROD else (_env_str("TRUSTCHAIN_AUTH", "on").lower() == "off")
COOKIE_SECURE = _env_bool("TRUSTCHAIN_COOKIE_SECURE", IS_PROD)
_default_samesite = "none" if (IS_PROD and COOKIE_SECURE) else "lax"
_raw_samesite = _env_str("TRUSTCHAIN_COOKIE_SAMESITE", _default_samesite).lower()
if _raw_samesite not in ("lax", "strict", "none"):
    raise ValueError(f"Invalid TRUSTCHAIN_COOKIE_SAMESITE: {_raw_samesite!r}")
COOKIE_SAMESITE = "lax" if (_raw_samesite == "none" and not COOKIE_SECURE) else _raw_samesite

# Optional bootstrap admin for production deployments
ADMIN_USERNAME = _env_str("TRUSTCHAIN_ADMIN_USERNAME", "")
ADMIN_PASSWORD = _env_str("TRUSTCHAIN_ADMIN_PASSWORD", "")
ADMIN_DISPLAY_NAME = _env_str("TRUSTCHAIN_ADMIN_DISPLAY_NAME", "System Administrator") or "System Administrator"

_prod_origins = "https://trust-chain-ai-gamma.vercel.app,http://localhost:5173,http://127.0.0.1:5173"
_default_cors = _prod_origins if IS_PROD else f"{_prod_origins},http://localhost:8080,http://127.0.0.1:8080"
CORS_ORIGINS = [
    o.strip().rstrip("/")
    for o in _env_str("TRUSTCHAIN_CORS_ORIGINS", _default_cors).split(",")
    if o.strip() and o.strip() != "*"
]
