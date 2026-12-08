import hashlib
import logging
from contextlib import asynccontextmanager
from fastapi import Body, Depends, FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse
from . import audit, auth, config, dataset, db, engine, extractor, feedback, metrics, models, policy, sim

_log_level = getattr(logging, config.LOG_LEVEL, logging.INFO)
logging.basicConfig(level=_log_level, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("trustchain")


@asynccontextmanager
async def lifespan(_: FastAPI):
    db.init()
    auth.bootstrap_admin()
    engine.get_params()
    try:
        yield
    finally:
        extractor.close_client()


app = FastAPI(
    lifespan=lifespan,
    title="TrustChain AI",
    version="1.2.0",
    description="Self-auditing AI decision engine with a tamper-evident audit trail and outcome learning.",
    docs_url="/docs" if config.ENABLE_DOCS else None,
    redoc_url="/redoc" if config.ENABLE_DOCS else None,
)

if config.CORS_ORIGINS:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=config.CORS_ORIGINS,
        allow_credentials=True,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-API-Key", "X-CSRF-Token"],
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(_request: Request, exc: Exception):
    log.exception("Unhandled error: %s", exc)
    detail = "Internal server error" if config.IS_PROD else f"Internal server error: {type(exc).__name__}"
    return JSONResponse(status_code=500, content={"detail": detail})


User = Depends(auth.current_user)
Admin = Depends(auth.require_admin)


def _ref(name: str) -> str:
    return hashlib.sha256(name.encode()).hexdigest()[:8]  # PII is never logged


@app.get("/")
def root():
    return {
        "name": app.title,
        "version": app.version,
        "status": "running",
        "health_endpoint": "/health",
        "docs_url": app.docs_url,
    }


@app.get("/health")
def health():
    return {
        "status": "ok",
        "model_version": config.MODEL_VERSION,
        "policy_version": policy.load()["version"],
        "llm_enabled": bool(config.LLM_ENABLED and config.GROQ_API_KEY and config.LLM_PROVIDER == "groq"),
        "llm_feature_enabled": config.LLM_ENABLED,
        "llm_configured": bool(config.GROQ_API_KEY),
        "llm_provider": config.LLM_PROVIDER,
        "llm_model": config.LLM_MODEL,
        "auth_enabled": not config.AUTH_DISABLED,
        "open_signup": config.OPEN_SIGNUP,
        "allow_first_admin": config.ALLOW_FIRST_ADMIN,
        "has_users": auth.user_count() > 0,
    }


@app.post("/v1/llm/check")
def llm_check(user: dict = Admin):
    return extractor.check_connectivity()


# ---------- auth ----------
@app.post("/v1/auth/register")
def register(body: models.RegisterIn, response: Response):
    user = auth.register(body.username, body.password, body.display_name)
    token = auth.make_token(user["username"])
    csrf = auth.set_session_cookies(response, token)
    log.info("registered user=%s role=%s", user["username"], user["role"])
    return {"token": token, "csrf_token": csrf, "user": user}


@app.post("/v1/auth/login")
def login(body: models.LoginIn, response: Response):
    user = auth.login(body.username, body.password)
    token = auth.make_token(user["username"])
    csrf = auth.set_session_cookies(response, token)
    log.info("login user=%s", user["username"])
    return {"token": token, "csrf_token": csrf, "user": user}


@app.post("/v1/auth/logout")
def logout(response: Response):
    auth.clear_session_cookies(response)
    return {"status": "logged_out"}


@app.get("/v1/auth/me")
def me(user: dict = User):
    return user


# ---------- decisions ----------
@app.post("/v1/decide")
def decide(body: models.ApplicantIn, user: dict = User):
    trace = engine.decide(body.model_dump(), actor=user["username"], source_kind="live")
    log.info(
        "decision=%s id=%s applicant_ref=%s by=%s confidence=%.2f",
        trace["decision"],
        trace["decision_id"],
        _ref(body.applicant_name),
        user["username"],
        trace["confidence"]["final"],
    )
    return trace


@app.post("/v1/whatif")
def whatif(body: models.WhatIfIn, user: dict = User):
    """Dry run: change some inputs and see how the decision would move. Nothing is written to the ledger."""
    base = body.applicant.model_dump()
    changed = {**base}
    for k, v in body.changes.items():
        if k not in base or k == "applicant_name":
            raise HTTPException(422, f"Cannot change '{k}'")
        changed[k] = v
    try:
        changed = models.ApplicantIn(**changed).model_dump()
    except Exception as e:
        raise HTTPException(422, str(e).splitlines()[0])

    params_override = None
    params_source = "current_model"
    base_notes_override = None
    if body.decision_id:
        orig = audit.get_entry(body.decision_id, "DECISION")
        if orig:
            orig_payload = orig["payload"]
            if "params_used" in orig_payload:
                params_override = {**orig_payload["params_used"], "version": orig_payload.get("param_version", 0)}
                params_source = "original_snapshot"
            if isinstance(orig_payload.get("notes_analysis"), dict) and (orig_payload.get("applicant", {}).get("notes", "") == base.get("notes", "")):
                base_notes_override = orig_payload["notes_analysis"]

    notes_unchanged = changed.get("notes", "") == base.get("notes", "")
    if base_notes_override is None and base.get("notes", "").strip():
        base_notes_override = extractor.analyze_notes(base["notes"])
    mod_notes_override = base_notes_override if notes_unchanged else None

    def brief(inp: dict, n_override: dict | None) -> dict:
        t = engine.decide(
            inp,
            actor=user["username"],
            dry_run=True,
            params_override=params_override,
            notes_override=n_override,
        )
        return {
            "decision": t["decision"],
            "reason": t["decision_reason"],
            "summary": t["summary"],
            "confidence": t["confidence"]["final"],
            "p_repay": t["prediction"]["p_repay"],
            "conflicts": [c["id"] for c in t["conflicts"]],
            "missing": [m["field"] for m in t["missing"]],
            "policies": t["policies"],
            "evidence": t["evidence"],
            "notes_analysis": t.get("notes_analysis"),
            "param_version": t["param_version"],
            "params_source": params_source,
        }

    return {
        "base": brief(base, base_notes_override),
        "modified": brief(changed, mod_notes_override),
        "changes": body.changes,
        "params_source": params_source,
    }


@app.get("/v1/trace/{decision_id}")
def trace(decision_id: str, user: dict = User):
    d = audit.get_entry(decision_id, "DECISION")
    if not d:
        raise HTTPException(404, "Decision not found")
    o = audit.get_entry(decision_id, "OUTCOME")
    blk = lambda e: {"seq": e["seq"], "hash": e["hash"], "prev_hash": e["prev_hash"], "created_at": e["created_at"]}
    return {**d["payload"], "ledger": blk(d), "outcome": None if not o else {**o["payload"], "ledger": blk(o)}}


@app.get("/v1/decisions")
def decisions(limit: int = 100, offset: int = 0, user: dict = User):
    outs = {e["decision_id"]: e["payload"] for e in audit.entries("OUTCOME")}
    all_decs = list(reversed(audit.entries("DECISION")))
    lim = max(1, min(limit, 500))
    off = max(0, offset)
    rows = []
    for e in all_decs[off : off + lim]:
        p = e["payload"]
        o = outs.get(e["decision_id"])
        rows.append({
            "decision_id": e["decision_id"],
            "created_at": p["created_at"],
            "applicant_name": p["applicant"]["applicant_name"],
            "requested_amount": p["applicant"].get("requested_amount"),
            "decision": p["decision"],
            "decision_reason": p.get("decision_reason"),
            "confidence": p["confidence"]["final"],
            "p_repay": p["prediction"]["p_repay"],
            "source_kind": p.get("source_kind", "live"),
            "decided_by": p.get("decided_by", "system"),
            "outcome": o["actual"] if o else None,
            "correct": o["correct"] if o else None,
            "seq": e["seq"],
        })
    return rows


@app.post("/v1/outcome")
def outcome(body: models.OutcomeIn, user: dict = User):
    try:
        res = feedback.record(body.decision_id, body.actual, actor=user["username"])
    except KeyError:
        raise HTTPException(404, "Decision not found")
    except ValueError as e:
        raise HTTPException(409, str(e))
    log.info(
        "outcome id=%s actual=%s error_type=%s by=%s",
        body.decision_id,
        body.actual,
        res["attribution"]["error_type"],
        user["username"],
    )
    return res


# ---------- audit, metrics, policy ----------
@app.get("/v1/audit/ledger")
def ledger(limit: int = 100, offset: int = 0, user: dict = User):
    return audit.page(max(1, min(limit, 500)), max(0, offset))


@app.get("/v1/audit/verify")
def verify(user: dict = User):
    return audit.verify()


@app.get("/v1/audit/checkpoint")
def audit_checkpoint(user: dict = User):
    from datetime import datetime, timezone
    v = audit.verify()
    return {
        "valid": v["valid"],
        "length": v["length"],
        "head_hash": v["head"],
        "broken_at": v["broken_at"],
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "external_anchor_note": "Store or externally sign head_hash to detect full-database chain rewrites.",
    }


@app.get("/v1/metrics")
def get_metrics(user: dict = User):
    return metrics.compute()


@app.get("/v1/policies")
def policies(user: dict = User):
    return policy.load()


# ---------- admin: data and simulation ----------
@app.get("/v1/dataset/sample", response_class=PlainTextResponse)
def dataset_sample(user: dict = Admin):
    if not dataset.SAMPLE.exists():
        raise HTTPException(404, "Sample dataset file is unavailable")
    return dataset.SAMPLE.read_text(encoding="utf-8")


@app.post("/v1/dataset/import")
def dataset_import(body: models.ImportIn, user: dict = Admin):
    try:
        report = dataset.run(body.csv, body.holdout, body.reset, body.seed, user["username"])
    except ValueError as e:
        raise HTTPException(400, str(e))
    log.info(
        "dataset import rows=%d learned=%d held_out=%d by=%s",
        report["rows_total"],
        report["learned_from"],
        report["held_out"],
        user["username"],
    )
    return report


@app.post("/v1/dataset/benchmark")
def dataset_benchmark(body: models.ImportIn, user: dict = Admin):
    """Run an isolated multi-seed benchmark without mutating the live database."""
    try:
        return dataset.benchmark_multiseed(body.csv, holdout=body.holdout or 0.2, seeds=[42, 7, 101], actor=user["username"])
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.post("/v1/simulate")
def simulate(body: models.SimulateIn, user: dict = Admin):
    log.info("simulate n=%d seed=%d reset=%s by=%s", body.n, body.seed, body.reset, user["username"])
    return sim.run(body.n, body.seed, body.reset, actor=user["username"])


@app.post("/v1/reset")
def reset(body: models.ResetIn = Body(default_factory=models.ResetIn), user: dict = Admin):
    if not body.confirm:
        raise HTTPException(400, "Reset requires explicit confirmation")
    log.warning("system reset triggered by=%s", user["username"])
    db.wipe()
    return {"status": "reset"}
