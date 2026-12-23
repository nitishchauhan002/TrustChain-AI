"""Customer Support, Searchable Help Center, Support Tickets, Admin Queue & Contact API."""
from __future__ import annotations

import re
import threading
import time
import uuid
from datetime import datetime, timezone
from fastapi import HTTPException
from . import db, notifications

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_CONTACT_RATE_LOCK = threading.Lock()
_CONTACT_RATE: dict[str, list[float]] = {}

HELP_ARTICLES: list[dict] = [
    {
        "id": "getting-started-overview",
        "category": "getting_started",
        "category_label": "Getting Started",
        "title": "Getting Started with TrustChain AI 3.0",
        "summary": "Create an account, run your first sample loan assessment, and inspect every deterministic trace.",
        "body": (
            "1. Register or sign in (in development mode the first account receives Admin access; new accounts otherwise get Analyst permissions).\n"
            "2. Open New Decision from the left sidebar and click any sample preset (Clean applicant, Conflicting evidence, Missing information, Policy violation).\n"
            "3. Click Analyze Application to view the verdict, decision confidence, evidence provenance table, policies, and Evidence Graph."
        ),
    },
    {
        "id": "account-authentication-roles",
        "category": "account_auth",
        "category_label": "Account & Authentication",
        "title": "How Authentication, Passwords & Role Permissions Work",
        "summary": "Differences between Analyst and Admin roles, CSRF protection, and password management.",
        "body": (
            "TrustChain AI hashes passwords using scrypt and issues HMAC-SHA256 tokens alongside HttpOnly cookies and X-CSRF-Token checks.\n"
            "Analysts can run decisions, inspect traces, execute What-If dry runs, record outcomes, verify the audit ledger, open support tickets, and export reports.\n"
            "Admins additionally access Dataset Evaluation, simulated benchmarks, agent telemetry analytics, runtime flags, and support ticket queues."
        ),
    },
    {
        "id": "loan-application-fields",
        "category": "loan_application",
        "category_label": "Loan Application",
        "title": "Loan Application Fields, Fractional Tenure & Sample Data",
        "summary": "How to enter decimal employment years (e.g. 0.5 for 6 months), income proof types, and optional fields.",
        "body": (
            "Required fields are Applicant Full Name, Loan Amount (INR > 0), and Loan Tenure (3–360 months).\n"
            "Employment Duration accepts fractional years such as 0.5 (6 months) or 1.5 (18 months). Leaving an optional field blank treats it as missing information, whereas 0 is preserved as a supplied value.\n"
            "You can also use TrustBot's conversational form copilot or upload a salary slip / bank statement PDF to preview extracted fields before confirming."
        ),
    },
    {
        "id": "decision-explanation-guide",
        "category": "decision_explanation",
        "category_label": "Decision Explanation",
        "title": "Why Applications Are Approved, Rejected, or Referred",
        "summary": "Decision priority order across Hard Policies, Critical Missingness, Confidence Threshold (55%), and Scores.",
        "body": (
            "Priority rules:\n"
            "1. Hard policy violations (P-CREDIT-MIN < 600, P-INCOME-MIN < 15,000, P-EMI-RATIO > 0.50) always REJECT (HARD_POLICY).\n"
            "2. Missing credit_score or missing both incomes triggers REFER_TO_HUMAN (CRITICAL_MISSING).\n"
            "3. Calibrated Decision Confidence < 55% triggers REFER_TO_HUMAN (LOW_CONFIDENCE).\n"
            "4. Soft policy breaches trigger REFER_TO_HUMAN (SOFT_POLICY).\n"
            "5. Otherwise p(repay) >= 0.62 APPROVEs, <= 0.40 REJECTs, and in between refers as SCORE_BORDERLINE."
        ),
    },
    {
        "id": "evidence-documents-provenance",
        "category": "evidence_documents",
        "category_label": "Evidence & Documents",
        "title": "Source Reliability, Document Extraction & Provenance",
        "summary": "How source trust weights work and why uploading a file does not prove document authenticity.",
        "body": (
            "Initial reliabilities: credit_bureau 0.95, bank_statement 0.90, salary_slip 0.85, hr_letter 0.60, self_declared 0.50, notes_inferred 0.50.\n"
            "Uploading a PDF or image uses Document Intelligence to pre-fill extracted figures into a confirmation preview; extracted values remain unverified until independently validated and never bypass reliability weighting or policies."
        ),
    },
    {
        "id": "trustbot-assistant-guide",
        "category": "trustbot_assistant",
        "category_label": "TrustBot AI Assistant",
        "title": "Using TrustBot for Decisions, Form Filling & What-If Analysis",
        "summary": "Ask context-aware questions in English, Hindi, or Hinglish, preview form drafts, and run What-If dry runs.",
        "body": (
            "Click the bottom-right TrustBot button on any page. When viewing a decision trace, TrustBot inspects its exact verdict, conflicts, policies, and confidence breakdown.\n"
            "You can dictate or type amounts like 'three lakh for 36 months', review the suggested form draft card, click Apply to Form, or ask TrustBot to preview a What-If comparison and download a Decision PDF Report."
        ),
    },
    {
        "id": "voice-troubleshooting",
        "category": "voice_troubleshooting",
        "category_label": "Voice Troubleshooting",
        "title": "Fixing Microphone Permissions & Speech Playback Issues",
        "summary": "Browser compatibility notes for SpeechRecognition and speechSynthesis across English, Hindi, and Hinglish.",
        "body": (
            "Voice input uses the browser Web Speech API over HTTPS or localhost (best supported in Chrome and Edge). Microphone capture only starts when you click the Mic or Start Voice Conversation button; no raw audio is recorded or stored.\n"
            "If you see a permission error: click the lock icon next to the URL, set Microphone to Allow, reload, and retry. Hindi/Hinglish playback quality depends on the voices installed on your device's operating system; text chat always remains available."
        ),
    },
    {
        "id": "audit-ledger-verification",
        "category": "audit_ledger",
        "category_label": "Audit Ledger",
        "title": "Verifying the SHA-256 Hash-Chained Audit Ledger",
        "summary": "How every decision and outcome block links cryptographically from genesis and detects tampering.",
        "body": (
            "Each DECISION and OUTCOME block hashes prev_hash | entry_type | decision_id | canonical_payload | created_at using SHA-256 starting from genesis (64 zeros).\n"
            "Click Verify Chain in the sidebar or open Audit Ledger to recompute every hash. You can also export an external checkpoint hash."
        ),
    },
    {
        "id": "analytics-learning-calibration",
        "category": "analytics",
        "category_label": "Analytics",
        "title": "Interpreting Outcome Learning, Brier Score & Uncalibrated Status",
        "summary": "Why calibration stays Uncalibrated under 8 eligible samples per bin and how online weights adapt.",
        "body": (
            "Probability calibration requires at least 8 non-hard-policy outcomes inside a 10% bin before applying smoothed shrinkage; earlier decisions accurately display 'Uncalibrated'.\n"
            "Recording an outcome (REPAID=1.0, LATE=0.3, DEFAULTED=0.0) attributes error per source and updates logistic weights and source reliabilities with inverse-step decay (LR_DECAY=0.005)."
        ),
    },
    {
        "id": "technical-issues-and-reports",
        "category": "technical_issue",
        "category_label": "Technical Issues",
        "title": "Downloading Decision Reports & Handling Offline Backend Errors",
        "summary": "How to export PDF/JSON Decision Reports and diagnose API or Groq connectivity alerts.",
        "body": (
            "Inside any decision trace, click Download PDF Report, Print Report, or Download JSON Trace.\n"
            "If Groq LLM is unreachable or disabled via config, TrustBot and Underwriter Notes seamlessly fall back to deterministic keyword/knowledge responses without stopping the lending decision engine."
        ),
    },
    {
        "id": "privacy-and-security-controls",
        "category": "privacy_security",
        "category_label": "Privacy & Security",
        "title": "Data Minimization, PII Protection & Prototype Scope",
        "summary": "What data is sent to Groq, how conversations/tickets are isolated, and prototype disclaimers.",
        "body": (
            "Applicant names (applicant_name) and full structured records are stripped before sending note analysis or chat context to Groq.\n"
            "Conversations, notifications, and support tickets are isolated by username and role on the server. Note: TrustChain AI is an educational/hackathon decision-support prototype and is not a regulatory-certified lending platform."
        ),
    },
]


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def search_help(query: str = "", category: str = "") -> list[dict]:
    q = (query or "").strip().lower()
    cat = (category or "").strip().lower()
    out = []
    for art in HELP_ARTICLES:
        if cat and art["category"] != cat:
            continue
        if q:
            hay = f"{art['title']} {art['summary']} {art['body']} {art['category_label']}".lower()
            if not all(tok in hay for tok in q.split() if tok):
                continue
        out.append(art)
    return out


def _check_public_rate(ip: str) -> None:
    now = time.time()
    cutoff = now - 600.0  # 10 min window
    with _CONTACT_RATE_LOCK:
        hist = [t for t in _CONTACT_RATE.get(ip, []) if t >= cutoff]
        if len(hist) >= 5:
            _CONTACT_RATE[ip] = hist
            raise HTTPException(429, "Too many support/contact submissions from this address. Please try again later.")
        hist.append(now)
        _CONTACT_RATE[ip] = hist


def create_ticket(
    *,
    user: dict,
    subject: str,
    category: str,
    description: str,
    priority: str,
    contact_email: str,
    attachment_name: str | None = None,
) -> dict:
    email_clean = contact_email.strip()
    if email_clean and not _EMAIL_RE.match(email_clean):
        raise HTTPException(422, "Please provide a valid contact email address or leave blank.")
    safe_att = re.sub(r"[^A-Za-z0-9._\-]", "_", attachment_name.strip())[:80] if attachment_name else None
    tid = f"TCK-{uuid.uuid4().hex[:8].upper()}"
    now = _now()
    with db.transaction() as c:
        c.execute(
            """
            INSERT INTO support_tickets(
                ticket_id, username, full_name, contact_email, subject, category,
                description, priority, status, assigned_to, is_public, created_at, updated_at
            ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            (
                tid,
                user["username"],
                user.get("display_name", user["username"]),
                email_clean,
                subject.strip(),
                category,
                description.strip(),
                priority,
                "open",
                None,
                0,
                now,
                now,
            ),
        )
        c.execute(
            "INSERT INTO support_messages(ticket_id, sender_username, sender_role, message, attachment_name, created_at) "
            "VALUES(?,?,?,?,?,?)",
            (tid, user["username"], user.get("role", "analyst"), description.strip(), safe_att, now),
        )
    notifications.create_notification(
        user["username"],
        category="support",
        title=f"Support Ticket {tid} Created",
        message=f"Your ticket '{subject.strip()[:60]}' is now Open.",
        link_path="/support",
    )
    return get_ticket(tid, user)


def submit_public_contact(
    *,
    client_ip: str,
    full_name: str,
    email: str,
    subject: str,
    message: str,
) -> dict:
    _check_public_rate(client_ip)
    if not _EMAIL_RE.match(email.strip()):
        raise HTTPException(422, "Please enter a valid email address.")
    tid = f"CNT-{uuid.uuid4().hex[:8].upper()}"
    now = _now()
    with db.transaction() as c:
        c.execute(
            """
            INSERT INTO support_tickets(
                ticket_id, username, full_name, contact_email, subject, category,
                description, priority, status, assigned_to, is_public, created_at, updated_at
            ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            (
                tid,
                None,
                full_name.strip(),
                email.strip(),
                subject.strip(),
                "getting_started",
                message.strip(),
                "medium",
                "open",
                None,
                1,
                now,
                now,
            ),
        )
        c.execute(
            "INSERT INTO support_messages(ticket_id, sender_username, sender_role, message, attachment_name, created_at) "
            "VALUES(?,?,?,?,?,?)",
            (tid, "public_visitor", "public", message.strip(), None, now),
        )
    return {
        "reference_id": tid,
        "status": "received",
        "message": "Your message has been logged in the support queue for administrator review. Sign in to track authenticated support tickets.",
    }


def _row_to_ticket(r) -> dict:
    return {
        "ticket_id": r["ticket_id"],
        "username": r["username"],
        "full_name": r["full_name"],
        "contact_email": r["contact_email"],
        "subject": r["subject"],
        "category": r["category"],
        "description": r["description"],
        "priority": r["priority"],
        "status": r["status"],
        "assigned_to": r["assigned_to"],
        "is_public": bool(r["is_public"]),
        "created_at": r["created_at"],
        "updated_at": r["updated_at"],
    }


def list_user_tickets(username: str) -> list[dict]:
    with db.conn() as c:
        rows = c.execute(
            "SELECT * FROM support_tickets WHERE username=? ORDER BY updated_at DESC",
            (username,),
        ).fetchall()
    return [_row_to_ticket(r) for r in rows]


def list_admin_tickets(*, category: str = "", status: str = "", priority: str = "", search: str = "") -> list[dict]:
    q = "SELECT * FROM support_tickets WHERE 1=1"
    args: list = []
    if category:
        q += " AND category=?"
        args.append(category)
    if status:
        q += " AND status=?"
        args.append(status)
    if priority:
        q += " AND priority=?"
        args.append(priority)
    if search.strip():
        like = f"%{search.strip()}%"
        q += " AND (ticket_id LIKE ? OR subject LIKE ? OR description LIKE ? OR COALESCE(username,'') LIKE ? OR full_name LIKE ?)"
        args.extend([like, like, like, like, like])
    q += " ORDER BY updated_at DESC LIMIT 200"
    with db.conn() as c:
        rows = c.execute(q, tuple(args)).fetchall()
    return [_row_to_ticket(r) for r in rows]


def get_ticket(ticket_id: str, user: dict) -> dict:
    with db.conn() as c:
        row = c.execute("SELECT * FROM support_tickets WHERE ticket_id=?", (ticket_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Support ticket not found")
        if user.get("role") != "admin" and row["username"] != user["username"]:
            raise HTTPException(403, "You are not authorized to access this support ticket")
        msgs = c.execute(
            "SELECT id, sender_username, sender_role, message, attachment_name, created_at "
            "FROM support_messages WHERE ticket_id=? ORDER BY id ASC",
            (ticket_id,),
        ).fetchall()
    data = _row_to_ticket(row)
    data["messages"] = [
        {
            "id": m["id"],
            "sender_username": m["sender_username"],
            "sender_role": m["sender_role"],
            "message": m["message"],
            "attachment_name": m["attachment_name"],
            "created_at": m["created_at"],
        }
        for m in msgs
    ]
    return data


def add_ticket_message(ticket_id: str, message: str, user: dict) -> dict:
    ticket = get_ticket(ticket_id, user)
    now = _now()
    is_admin = user.get("role") == "admin"
    next_status = "awaiting_user" if is_admin and ticket["status"] in ("open", "in_progress") else (
        "in_progress" if not is_admin and ticket["status"] == "awaiting_user" else ticket["status"]
    )
    with db.transaction() as c:
        c.execute(
            "INSERT INTO support_messages(ticket_id, sender_username, sender_role, message, attachment_name, created_at) "
            "VALUES(?,?,?,?,?,?)",
            (ticket_id, user["username"], user.get("role", "analyst"), message.strip(), None, now),
        )
        c.execute(
            "UPDATE support_tickets SET status=?, updated_at=? WHERE ticket_id=?",
            (next_status, now, ticket_id),
        )
    if is_admin and ticket["username"] and ticket["username"] != user["username"]:
        notifications.create_notification(
            ticket["username"],
            category="support_reply",
            title=f"Support Reply on {ticket_id}",
            message=f"Admin replied: {message.strip()[:80]}",
            link_path="/support",
        )
    return get_ticket(ticket_id, user)


def update_ticket_status(ticket_id: str, status: str, assigned_to: str | None, user: dict) -> dict:
    ticket = get_ticket(ticket_id, user)
    is_admin = user.get("role") == "admin"
    if not is_admin:
        # Non-admins may only close a resolved/open ticket or reopen their closed/resolved ticket
        if status not in ("closed", "open"):
            raise HTTPException(403, "Only administrators can assign or set workflow status")
        if status == "open" and ticket["status"] not in ("resolved", "closed"):
            raise HTTPException(400, "Ticket is already active")
    now = _now()
    with db.transaction() as c:
        if is_admin and assigned_to is not None:
            c.execute(
                "UPDATE support_tickets SET status=?, assigned_to=?, updated_at=? WHERE ticket_id=?",
                (status, assigned_to.strip() or None, now, ticket_id),
            )
        else:
            c.execute(
                "UPDATE support_tickets SET status=?, updated_at=? WHERE ticket_id=?",
                (status, now, ticket_id),
            )
    if ticket["username"]:
        notifications.create_notification(
            ticket["username"],
            category="support_status",
            title=f"Ticket {ticket_id} → {status.replace('_', ' ').title()}",
            message=f"Status updated for '{ticket['subject'][:60]}'.",
            link_path="/support",
        )
    return get_ticket(ticket_id, user)
