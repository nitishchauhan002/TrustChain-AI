import hashlib
import json
import logging
from contextlib import asynccontextmanager
from fastapi import Body, Depends, FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse, StreamingResponse
from . import (
    agent,
    agent_tools,
    audit,
    auth,
    config,
    dataset,
    db,
    documents,
    engine,
    extractor,
    feedback,
    metrics,
    models,
    notifications,
    policy,
    reports,
    sim,
    support,
)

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
    version=config.PRODUCT_VERSION,
    description="Self-auditing AI decision engine with a tamper-evident audit trail and outcome learning.",
    docs_url="/docs" if config.ENABLE_DOCS else None,
    redoc_url="/redoc" if config.ENABLE_DOCS else None,
)

if config.CORS_ORIGINS:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=config.CORS_ORIGINS,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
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
    rt = notifications.get_runtime_config()
    return {
        "status": "ok",
        "product_version": config.PRODUCT_VERSION,
        "model_version": config.MODEL_VERSION,
        "policy_version": policy.load()["version"],
        "llm_enabled": bool(config.LLM_ENABLED and config.GROQ_API_KEY and config.LLM_PROVIDER == "groq"),
        "llm_feature_enabled": config.LLM_ENABLED,
        "llm_configured": bool(config.GROQ_API_KEY),
        "llm_provider": config.LLM_PROVIDER,
        "llm_model": config.LLM_MODEL,
        "agent_enabled": rt.get("agent_enabled", True),
        "agent_streaming": rt.get("agent_streaming", True),
        "documents_enabled": rt.get("documents_enabled", True),
        "reports_enabled": rt.get("reports_enabled", True),
        "support_enabled": rt.get("support_enabled", True),
        "auth_enabled": not config.AUTH_DISABLED,
        "open_signup": config.OPEN_SIGNUP,
        "allow_first_admin": config.ALLOW_FIRST_ADMIN,
        "has_users": auth.user_count() > 0,
    }


@app.get("/v1/public/meta")
def public_meta():
    team = []
    if config.TEAM_PROFILE_JSON:
        try:
            parsed = json.loads(config.TEAM_PROFILE_JSON)
            if isinstance(parsed, list):
                for m in parsed[:12]:
                    if isinstance(m, dict) and str(m.get("name", "")).strip():
                        team.append({
                            "name": str(m["name"]).strip(),
                            "role": str(m.get("role", "")).strip(),
                            "bio": str(m.get("bio", "")).strip(),
                            "avatar_url": str(m.get("avatar_url", "")).strip(),
                            "github": str(m.get("github", "")).strip(),
                            "linkedin": str(m.get("linkedin", "")).strip(),
                        })
        except json.JSONDecodeError:
            pass
    return {
        "product_name": "TrustChain AI",
        "product_version": config.PRODUCT_VERSION,
        "tagline": "Conversational Intelligence. Transparent Decisions. Accountable AI.",
        "github_url": config.GITHUB_URL,
        "contact_email": config.CONTACT_EMAIL or None,
        "team": team,
        "disclaimer": (
            "TrustChain AI is an educational and hackathon decision-support prototype. "
            "It is not an accredited lending institution or regulatory-certified underwriting platform."
        ),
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
    if trace["decision"] == "REFER_TO_HUMAN":
        notifications.create_notification(
            user["username"],
            category="human_review",
            title=f"Human Review Required ({trace['decision_id']})",
            message=f"Decision confidence ({trace['confidence']['final']:.1%}) or conflicts require manual review.",
            link_path=f"/decisions/{trace['decision_id']}",
        )
    else:
        notifications.create_notification(
            user["username"],
            category="decision",
            title=f"Decision {trace['decision']} ({trace['decision_id']})",
            message=f"Completed with repayment forecast {trace['prediction']['p_repay']:.1%}.",
            link_path=f"/decisions/{trace['decision_id']}",
        )
    return trace


@app.get("/v1/decisions/{decision_id}/report.pdf")
def decision_report_pdf(decision_id: str, user: dict = User):
    rt = notifications.get_runtime_config()
    if not rt.get("reports_enabled", True):
        raise HTTPException(503, "Decision reports are disabled by administrator configuration.")
    did = agent_tools._validate_decision_id(decision_id)
    pdf_bytes = reports.generate_decision_pdf(did, user)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="TrustChain-{did}-Report.pdf"'},
    )


@app.post("/v1/documents/extract")
async def extract_document(
    file: UploadFile = File(...),
    category: str = Form(default="other"),
    allow_external_ocr: bool = Form(default=False),
    user: dict = User,
):
    rt = notifications.get_runtime_config()
    if not rt.get("documents_enabled", True):
        raise HTTPException(503, "Document intelligence is disabled by administrator configuration.")
    raw = await file.read(config.DOCUMENT_MAX_BYTES + 1)
    if len(raw) > config.DOCUMENT_MAX_BYTES:
        mb = config.DOCUMENT_MAX_BYTES / (1024 * 1024)
        raise HTTPException(413, f"File exceeds maximum allowed size ({mb:.1f} MB).")
    return documents.extract_document(
        filename=file.filename or "document",
        content=raw,
        category=category,
        allow_external_ocr=bool(allow_external_ocr),
    )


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


# ---------- TrustBot AI Assistant ----------
@app.get("/v1/agent/status")
def agent_status(user: dict = User):
    rt = notifications.get_runtime_config()
    llm_ready = bool(rt.get("agent_enabled", True) and config.GROQ_API_KEY and config.LLM_PROVIDER == "groq")
    return {
        "enabled": rt.get("agent_enabled", True),
        "streaming": rt.get("agent_streaming", True),
        "voice_enabled": rt.get("voice_enabled", True),
        "llm_ready": llm_ready,
        "provider": config.LLM_PROVIDER if llm_ready else "deterministic_fallback",
        "model": config.AGENT_MODEL if llm_ready else "trustchain-kb-v1",
        "max_history": rt.get("max_history", config.AGENT_MAX_HISTORY),
        "supported_languages": ["auto", "en", "hi", "hinglish"],
        "voice_mode": "browser_native",
    }


@app.post("/v1/agent/chat")
def agent_chat(body: models.AgentChatIn, user: dict = User):
    try:
        return agent.chat(
            message=body.message,
            user=user,
            conversation_id=body.conversation_id,
            page=body.context.page,
            decision_id=body.context.decision_id,
            language=body.language,
            voice_used=body.voice_used,
            concise=body.concise,
        )
    except agent.RateLimitError as e:
        raise HTTPException(429, str(e))
    except PermissionError as e:
        raise HTTPException(403, str(e))
    except ValueError as e:
        raise HTTPException(422, str(e))


@app.post("/v1/agent/chat/stream")
def agent_chat_stream(body: models.AgentChatIn, user: dict = User):
    rt = notifications.get_runtime_config()
    if not rt.get("agent_streaming", True):
        raise HTTPException(409, "Streaming disabled; use /v1/agent/chat")
    try:
        gen = agent.stream_chat(
            message=body.message,
            user=user,
            conversation_id=body.conversation_id,
            page=body.context.page,
            decision_id=body.context.decision_id,
            language=body.language,
            voice_used=body.voice_used,
            concise=body.concise,
        )
        return StreamingResponse(
            gen,
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )
    except agent.RateLimitError as e:
        raise HTTPException(429, str(e))
    except PermissionError as e:
        raise HTTPException(403, str(e))
    except ValueError as e:
        raise HTTPException(422, str(e))


@app.post("/v1/agent/whatif-confirm")
def agent_whatif_confirm(body: dict = Body(...), user: dict = User):
    did = body.get("decision_id")
    changes = body.get("changes") or {}
    if not isinstance(did, str) or not isinstance(changes, dict):
        raise HTTPException(422, "decision_id and changes object are required")
    try:
        return agent_tools.run_confirmed_what_if_analysis(did, changes, user)
    except LookupError as e:
        raise HTTPException(404, str(e))
    except ValueError as e:
        raise HTTPException(422, str(e))


@app.get("/v1/agent/history")
def agent_history(conversation_id: str | None = None, user: dict = User):
    return agent.get_history(user["username"], conversation_id)


@app.delete("/v1/agent/history")
def agent_delete_history(conversation_id: str | None = None, user: dict = User):
    return agent.clear_history(user["username"], conversation_id)


@app.get("/v1/agent/conversations")
def agent_conversations_list(q: str = "", user: dict = User):
    return agent.list_conversations(user["username"], q)


@app.post("/v1/agent/conversations")
def agent_conversations_create(body: dict = Body(default_factory=dict), user: dict = User):
    title = str(body.get("title") or "New Chat")
    did = body.get("decision_id")
    if did is not None and isinstance(did, str) and did.strip():
        did = agent_tools._validate_decision_id(did)
    else:
        did = None
    return agent.create_conversation(user["username"], title=title, decision_id=did)


@app.patch("/v1/agent/conversations/{conversation_id}")
def agent_conversations_rename(conversation_id: str, body: models.AgentConversationRenameIn, user: dict = User):
    try:
        return agent.rename_conversation(user["username"], conversation_id, body.title)
    except LookupError as e:
        raise HTTPException(404, str(e))
    except ValueError as e:
        raise HTTPException(422, str(e))


@app.delete("/v1/agent/conversations/{conversation_id}")
def agent_conversations_delete_one(conversation_id: str, user: dict = User):
    return agent.clear_history(user["username"], conversation_id)


@app.delete("/v1/agent/conversations")
def agent_conversations_delete_all(user: dict = User):
    return agent.clear_history(user["username"], None)


@app.post("/v1/agent/feedback")
def agent_feedback(body: models.AgentFeedbackIn, user: dict = User):
    return agent.record_feedback(
        user["username"],
        body.conversation_id,
        body.message_id,
        body.request_id,
        body.feedback,
    )


@app.post("/v1/agent/public-help")
def agent_public_help(body: models.AgentPublicHelpIn, request: Request):
    client_ip = request.client.host if request.client else "anon"
    try:
        return agent.public_help(message=body.message, client_ip=client_ip, language=body.language)
    except agent.RateLimitError as e:
        raise HTTPException(429, str(e))


@app.get("/v1/admin/agent/analytics")
def admin_agent_analytics(days: int = 30, user: dict = Admin):
    return agent.get_admin_analytics(days)


@app.get("/v1/admin/agent/config")
def admin_agent_config_get(user: dict = Admin):
    return notifications.get_runtime_config()


@app.put("/v1/admin/agent/config")
def admin_agent_config_put(body: models.AgentRuntimeConfigIn, user: dict = Admin):
    return notifications.update_runtime_config(body.model_dump(), user["username"])


# ---------- Help Center, Support Tickets & Contact ----------
@app.get("/v1/help/articles")
def help_articles(q: str = "", category: str = ""):
    return {"articles": support.search_help(q, category)}


@app.post("/v1/support/contact")
def public_contact(body: models.PublicContactIn, request: Request):
    client_ip = request.client.host if request.client else "anon"
    return support.submit_public_contact(
        client_ip=client_ip,
        full_name=body.full_name,
        email=body.email,
        subject=body.subject,
        message=body.message,
    )


@app.post("/v1/support/tickets")
def support_create_ticket(body: models.SupportTicketIn, user: dict = User):
    return support.create_ticket(
        user=user,
        subject=body.subject,
        category=body.category,
        description=body.description,
        priority=body.priority,
        contact_email=body.contact_email,
        attachment_name=body.attachment_name,
    )


@app.get("/v1/support/tickets")
def support_my_tickets(user: dict = User):
    return support.list_user_tickets(user["username"])


@app.get("/v1/support/tickets/{ticket_id}")
def support_get_ticket(ticket_id: str, user: dict = User):
    return support.get_ticket(ticket_id, user)


@app.post("/v1/support/tickets/{ticket_id}/messages")
def support_add_message(ticket_id: str, body: models.SupportMessageIn, user: dict = User):
    return support.add_ticket_message(ticket_id, body.message, user)


@app.patch("/v1/support/tickets/{ticket_id}/status")
def support_update_status(ticket_id: str, body: models.SupportTicketStatusIn, user: dict = User):
    return support.update_ticket_status(ticket_id, body.status, body.assigned_to, user)


@app.get("/v1/admin/support/tickets")
def admin_support_tickets(category: str = "", status: str = "", priority: str = "", q: str = "", user: dict = Admin):
    return support.list_admin_tickets(category=category, status=status, priority=priority, search=q)


# ---------- Notifications & User Profile / Preferences ----------
@app.get("/v1/notifications")
def get_notifications(limit: int = 40, user: dict = User):
    return notifications.list_notifications(user["username"], limit)


@app.post("/v1/notifications/read")
def read_notifications(body: dict = Body(default_factory=dict), user: dict = User):
    nid = body.get("id")
    return notifications.mark_read(user["username"], int(nid) if nid is not None else None)


@app.get("/v1/profile/preferences")
def get_user_preferences(user: dict = User):
    return notifications.get_preferences(user["username"])


@app.put("/v1/profile/preferences")
def save_user_preferences(body: models.UserPreferencesIn, user: dict = User):
    return notifications.save_preferences(user["username"], body.model_dump())


@app.put("/v1/profile")
def update_user_profile(body: models.ProfileUpdateIn, user: dict = User):
    return notifications.update_display_name(user["username"], body.display_name)


@app.post("/v1/profile/change-password")
def change_user_password(body: models.ChangePasswordIn, user: dict = User):
    return notifications.change_password(user["username"], body.current_password, body.new_password)
