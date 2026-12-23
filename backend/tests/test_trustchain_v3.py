import io
import json
from fastapi.testclient import TestClient
from PIL import Image
from reportlab.pdfgen import canvas

from app import config
from app.main import app


def _client_for(username: str, password: str = "StrongPass123", display_name: str = "") -> TestClient:
    c = TestClient(app, base_url="https://testserver")
    r = c.post(
        "/v1/auth/register",
        json={"username": username, "password": password, "display_name": display_name or username},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    c.headers.update({"Authorization": f"Bearer {body['token']}", "X-CSRF-Token": body["csrf_token"]})
    return c


def _sample_pdf_bytes(text_lines: list[str]) -> bytes:
    buf = io.BytesIO()
    cv = canvas.Canvas(buf)
    y = 780
    for ln in text_lines:
        cv.drawString(50, y, ln)
        y -= 20
    cv.save()
    return buf.getvalue()


def _sample_png_bytes() -> bytes:
    buf = io.BytesIO()
    im = Image.new("RGB", (40, 40), color=(240, 240, 245))
    im.save(buf, format="PNG")
    return buf.getvalue()


def test_public_meta_and_help_center_search():
    anon = TestClient(app, base_url="https://testserver")
    meta = anon.get("/v1/public/meta")
    assert meta.status_code == 200
    assert meta.json()["product_version"] == config.PRODUCT_VERSION
    assert meta.json()["team"] == []  # hidden when unconfigured

    h_all = anon.get("/v1/help/articles")
    assert h_all.status_code == 200
    assert len(h_all.json()["articles"]) >= 10

    h_voice = anon.get("/v1/help/articles?q=microphone")
    assert h_voice.status_code == 200
    assert any(a["category"] == "voice_troubleshooting" for a in h_voice.json()["articles"])

    # Public contact form logs safely and enforces validation
    bad = anon.post("/v1/support/contact", json={"full_name": "A", "email": "bad", "subject": "Hi", "message": "short"})
    assert bad.status_code == 422

    ok = anon.post(
        "/v1/support/contact",
        json={
            "full_name": "Visitor Test",
            "email": "visitor@example.com",
            "subject": "Product walkthrough question",
            "message": "Can you share more details on how TrustChain AI handles conflicting evidence?",
        },
    )
    assert ok.status_code == 200
    assert ok.json()["reference_id"].startswith("CNT-")


def test_support_tickets_isolation_admin_queue_and_notifications():
    admin = _client_for("v3admin", display_name="V3 Admin")
    user_a = _client_for("useralpha", display_name="User Alpha")
    user_b = _client_for("userbeta", display_name="User Beta")

    # User A creates a ticket
    tr = user_a.post(
        "/v1/support/tickets",
        json={
            "subject": "Need clarity on C-INCOME conflict",
            "category": "decision_explanation",
            "description": "Stated income and bank deposits show a discrepancy in my sample test.",
            "priority": "high",
            "contact_email": "alpha@example.com",
        },
    )
    assert tr.status_code == 200
    tid = tr.json()["ticket_id"]
    assert tid.startswith("TCK-")

    # Notification generated for User A
    n_a = user_a.get("/v1/notifications").json()
    assert n_a["unread_count"] >= 1
    assert any(tid in item["title"] for item in n_a["items"])

    # User B cannot view, message, or change status on User A's ticket
    assert user_b.get(f"/v1/support/tickets/{tid}").status_code == 403
    assert user_b.post(f"/v1/support/tickets/{tid}/messages", json={"message": "Sneaky"}).status_code == 403
    assert user_b.patch(f"/v1/support/tickets/{tid}/status", json={"status": "closed"}).status_code == 403

    # Non-admin cannot list admin queue
    assert user_a.get("/v1/admin/support/tickets").status_code == 403

    # Admin filters and replies -> User A notified
    q = admin.get("/v1/admin/support/tickets?priority=high&status=open").json()
    assert any(t["ticket_id"] == tid for t in q)
    rep = admin.post(f"/v1/support/tickets/{tid}/messages", json={"message": "Review bank statements against self-declared salary."})
    assert rep.status_code == 200
    assert rep.json()["status"] == "awaiting_user"

    st = admin.patch(f"/v1/support/tickets/{tid}/status", json={"status": "resolved", "assigned_to": "v3admin"})
    assert st.status_code == 200
    assert st.json()["status"] == "resolved"

    # Mark all read for User A
    assert user_a.post("/v1/notifications/read", json={}).status_code == 200
    assert user_a.get("/v1/notifications").json()["unread_count"] == 0


def test_document_intelligence_pdf_image_validation_and_security():
    anon = TestClient(app, base_url="https://testserver")
    pdf_bytes = _sample_pdf_bytes([
        "Applicant Name: Rahul Sharma",
        "Net Monthly Salary: INR 85,000",
        "Credit Score: 780",
        "Employment Duration: 2.5 years",
        "Existing EMI: INR 3,000",
    ])
    assert anon.post("/v1/documents/extract", files={"file": ("slip.pdf", pdf_bytes, "application/pdf")}).status_code == 401

    user = _client_for("docuser")
    res = user.post(
        "/v1/documents/extract",
        files={"file": ("salary_slip.pdf", pdf_bytes, "application/pdf")},
        data={"category": "salary_slip", "allow_external_ocr": "false"},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["verification_status"] == "document_extracted_unverified"
    assert body["temporary_file_cleaned"] is True
    vals = {it["field"]: it["value"] for it in body["extracted_items"]}
    assert vals["applicant_name"] == "Rahul Sharma"
    assert vals["stated_income"] == 85000
    assert vals["credit_score"] == 780
    assert vals["employment_years"] == 2.5

    # Valid PNG image verified safely without fake OCR claims
    png_res = user.post(
        "/v1/documents/extract",
        files={"file": ("bank.png", _sample_png_bytes(), "image/png")},
        data={"category": "bank_statement", "allow_external_ocr": "false"},
    )
    assert png_res.status_code == 200
    assert png_res.json()["verification_status"] == "document_extracted_unverified"

    # Bad extension & mismatched PDF signature rejected cleanly
    assert user.post("/v1/documents/extract", files={"file": ("evil.exe", b"MZ...", "application/octet-stream")}).status_code == 400
    assert user.post("/v1/documents/extract", files={"file": ("fake.pdf", b"NOT_A_PDF", "application/pdf")}).status_code == 400


def test_pdf_decision_report_generation():
    anon = TestClient(app, base_url="https://testserver")
    assert anon.get("/v1/decisions/D-12345/report.pdf").status_code == 401

    user = _client_for("repuser")
    dec = user.post(
        "/v1/decide",
        json={
            "applicant_name": "Aman ReportTest",
            "requested_amount": 300000,
            "tenure_months": 36,
            "stated_income": 120000,
            "income_source": "self_declared",
            "credit_score": 780,
            "bank_avg_income": 55000,
            "existing_emi": 5000,
            "employment_years": 0.5,
            "employment_source": "hr_letter",
            "bounced_cheques": 2,
            "notes": "",
        },
    ).json()
    did = dec["decision_id"]

    pdf_res = user.get(f"/v1/decisions/{did}/report.pdf")
    assert pdf_res.status_code == 200
    assert pdf_res.headers["content-type"].startswith("application/pdf")
    assert pdf_res.content.startswith(b"%PDF-")
    assert user.get("/v1/decisions/D-missing/report.pdf").status_code == 404


def test_conversational_form_words_streaming_history_whatif_and_admin_analytics():
    admin = _client_for("convadmin", display_name="Conv Admin")
    user = _client_for("convuser", display_name="Conv User")

    # Word numbers form extraction ("three lakh", "85 hazaar")
    form_r = user.post(
        "/v1/agent/chat",
        json={"message": "My name is Rahul Sharma. I need three lakh for 36 months. Monthly salary is 85 hazaar and credit score is 780."},
    )
    assert form_r.status_code == 200
    fb = form_r.json()
    drafts = [a["payload"] for a in fb["actions"] if a["type"] == "apply_form_draft"]
    assert len(drafts) == 1
    assert drafts[0]["applicant_name"] == "Rahul Sharma"
    assert drafts[0]["requested_amount"] == 300000
    assert drafts[0]["tenure_months"] == 36
    assert drafts[0]["stated_income"] == 85000
    assert drafts[0]["credit_score"] == 780
    cid = fb["conversation_id"]

    # Conversations list, search & rename
    convs = user.get("/v1/agent/conversations").json()
    assert any(c["conversation_id"] == cid for c in convs)
    ren = user.patch(f"/v1/agent/conversations/{cid}", json={"title": "Rahul Loan Help"})
    assert ren.status_code == 200
    assert user.get("/v1/agent/conversations?q=Rahul").json()[0]["title"] == "Rahul Loan Help"

    # Streaming SSE endpoint produces activity, delta, and done frames
    with user.stream("POST", "/v1/agent/chat/stream", json={"message": "What is decision confidence?", "conversation_id": cid}) as sr:
        assert sr.status_code == 200
        raw_sse = "".join(sr.iter_text())
    assert "event: activity" in raw_sse
    assert "event: delta" in raw_sse
    assert "event: done" in raw_sse

    # Decision confirmed What-If dry run leaves audit ledger untouched
    dec = user.post(
        "/v1/decide",
        json={
            "applicant_name": "Karan WI",
            "requested_amount": 300000,
            "tenure_months": 36,
            "stated_income": 90000,
            "income_source": "salary_slip",
            "credit_score": 540,
            "bank_avg_income": 90000,
            "existing_emi": 2000,
            "employment_years": 4.0,
            "employment_source": "hr_letter",
            "bounced_cheques": 0,
            "notes": "",
        },
    ).json()
    ledger_before = admin.get("/v1/audit/verify").json()["length"]
    wi_res = user.post("/v1/agent/whatif-confirm", json={"decision_id": dec["decision_id"], "changes": {"credit_score": 780}})
    assert wi_res.status_code == 200
    wib = wi_res.json()
    assert wib["dry_run"] is True
    assert wib["ledger_mutated"] is False
    assert wib["base"]["decision"] == "REJECT"
    assert wib["modified"]["decision"] == "APPROVE"
    assert admin.get("/v1/audit/verify").json()["length"] == ledger_before

    # Profile, preferences, password update (never self-elevating role)
    pref_put = user.put(
        "/v1/profile/preferences",
        json={
            "language": "hinglish",
            "voice_rate": 1.15,
            "voice_name": "",
            "auto_speak": True,
            "theme": "dark",
            "notifications_enabled": True,
            "tour_completed": True,
            "save_history": True,
        },
    )
    assert pref_put.status_code == 200
    assert user.get("/v1/profile/preferences").json()["theme"] == "dark"

    pw_res = user.post("/v1/profile/change-password", json={"current_password": "StrongPass123", "new_password": "NewStrongPass99"})
    assert pw_res.status_code == 200
    assert user.post("/v1/auth/login", json={"username": "convuser", "password": "NewStrongPass99"}).status_code == 200

    # Admin analytics & runtime config RBAC
    assert user.get("/v1/admin/agent/analytics").status_code == 403
    analytics = admin.get("/v1/admin/agent/analytics?days=7")
    assert analytics.status_code == 200
    ab = analytics.json()
    assert ab["total_requests"] >= 2
    assert ab["runtime_config"]["agent_enabled"] is True

    cfg_put = admin.put(
        "/v1/admin/agent/config",
        json={
            "agent_enabled": True,
            "agent_streaming": True,
            "voice_enabled": True,
            "documents_enabled": True,
            "support_enabled": True,
            "reports_enabled": True,
            "max_history": 12,
            "rate_limit_per_min": 45,
        },
    )
    assert cfg_put.status_code == 200
    assert cfg_put.json()["max_history"] == 12
