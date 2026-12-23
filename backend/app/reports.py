"""Deterministic PDF Decision Intelligence Report generator using ReportLab."""
from __future__ import annotations

import io
from datetime import datetime, timezone
from fastapi import HTTPException
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from . import audit, notifications


def _fmt_money(v) -> str:
    if v is None:
        return "Not supplied"
    try:
        return f"INR {float(v):,.0f}"
    except (TypeError, ValueError):
        return str(v)


def _fmt_pct(v) -> str:
    if v is None:
        return "N/A"
    try:
        return f"{float(v) * 100:.1f}%"
    except (TypeError, ValueError):
        return str(v)


def generate_decision_pdf(decision_id: str, user: dict) -> bytes:
    """Render an immutable, deterministic PDF report for a stored decision."""
    dec = audit.get_entry(decision_id, "DECISION")
    if not dec:
        raise HTTPException(404, f"Decision '{decision_id}' not found")
    out = audit.get_entry(decision_id, "OUTCOME")
    p = dec["payload"]
    app_data = p.get("applicant", {})
    pred = p.get("prediction", {})
    conf = p.get("confidence", {})
    cal = conf.get("calibration_info") or conf.get("calibration") or {}
    eq = p.get("evidence_quality", {})
    rel_b = p.get("reliability_breakdown", {})

    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=16 * mm,
        rightMargin=16 * mm,
        topMargin=15 * mm,
        bottomMargin=15 * mm,
        title=f"TrustChain AI Decision Report - {decision_id}",
    )
    styles = getSampleStyleSheet()
    h1 = ParagraphStyle("TCH1", parent=styles["Heading1"], fontSize=16, textColor=colors.HexColor("#0F172A"), spaceAfter=4)
    h2 = ParagraphStyle("TCH2", parent=styles["Heading2"], fontSize=11.5, textColor=colors.HexColor("#3730A3"), spaceBefore=10, spaceAfter=4)
    body = ParagraphStyle("TCBody", parent=styles["Normal"], fontSize=9.2, leading=13, textColor=colors.HexColor("#1E293B"))
    muted = ParagraphStyle("TCMuted", parent=styles["Normal"], fontSize=8.2, leading=11, textColor=colors.HexColor("#64748B"))

    story = []
    story.append(Paragraph("TrustChain AI — Decision Intelligence Report", h1))
    gen_ts = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    story.append(
        Paragraph(
            f"Generated: {gen_ts} &nbsp;|&nbsp; Decision ID: <b>{decision_id}</b> &nbsp;|&nbsp; Requested by: {user.get('username', 'system')}",
            muted,
        )
    )
    story.append(Spacer(1, 6))

    # Verdict Summary Table
    story.append(Paragraph("1. Decision & Forecast Summary", h2))
    summary_rows = [
        ["Final Decision", str(p.get("decision", "N/A")), "Primary Trigger", str(p.get("decision_reason", "N/A"))],
        ["Repayment Forecast", _fmt_pct(pred.get("p_repay")), "Default Forecast", _fmt_pct(pred.get("default_probability"))],
        ["Decision Confidence", _fmt_pct(conf.get("final")), "Calibration Status", str(cal.get("calibration_status", "Uncalibrated"))],
        ["Evidence Quality", str(eq.get("quality_tier", "N/A")).title(), "Completeness", _fmt_pct(eq.get("completeness"))],
        ["Avg Source Reliability", f"{conf.get('avg_reliability', 0):.2f}", "Conflict Penalty", f"-{conf.get('conflict_penalty', 0) * 100:.1f} pp"],
        ["Model / Param / Policy", f"{p.get('model_version')} / v{p.get('param_version')} / {p.get('policy_version')}", "Audit Block", f"#{dec['seq']} ({dec['hash'][:14]}...)"],
    ]
    t_sum = Table(summary_rows, colWidths=[38 * mm, 50 * mm, 38 * mm, 50 * mm])
    t_sum.setStyle(
        TableStyle([
            ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#F1F5F9")),
            ("BACKGROUND", (2, 0), (2, -1), colors.HexColor("#F1F5F9")),
            ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CBD5E1")),
            ("FONTSIZE", (0, 0), (-1, -1), 8.5),
            ("FONTNAME", (0, 0), (0, -1), "Helvetica-Bold"),
            ("FONTNAME", (2, 0), (2, -1), "Helvetica-Bold"),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("LEFTPADDING", (0, 0), (-1, -1), 5),
            ("RIGHTPADDING", (0, 0), (-1, -1), 5),
            ("TOPPADDING", (0, 0), (-1, -1), 4),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ])
    )
    story.append(t_sum)
    story.append(Spacer(1, 5))
    story.append(Paragraph(f"<b>Summary:</b> {p.get('summary', '')}", body))

    # Applicant & Loan Snapshot (minimized)
    story.append(Paragraph("2. Applicant & Loan Snapshot", h2))
    app_rows = [
        ["Applicant Reference", str(app_data.get("applicant_name", "Redacted")), "Loan Amount", _fmt_money(app_data.get("requested_amount"))],
        ["Loan Tenure", f"{app_data.get('tenure_months', 'N/A')} months", "Credit Score", str(app_data.get("credit_score") if app_data.get("credit_score") is not None else "Missing")],
        ["Stated Monthly Income", _fmt_money(app_data.get("stated_income")), "Bank-Statement Income", _fmt_money(app_data.get("bank_avg_income"))],
        ["Existing Monthly EMI", _fmt_money(app_data.get("existing_emi")), "Employment Duration", f"{app_data.get('employment_years')} years" if app_data.get("employment_years") is not None else "Missing"],
        ["Bounced Cheques", str(app_data.get("bounced_cheques") if app_data.get("bounced_cheques") is not None else "Missing"), "Recorded Timestamp", str(p.get("created_at", ""))],
    ]
    t_app = Table(app_rows, colWidths=[40 * mm, 48 * mm, 42 * mm, 46 * mm])
    t_app.setStyle(
        TableStyle([
            ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#F8FAFC")),
            ("BACKGROUND", (2, 0), (2, -1), colors.HexColor("#F8FAFC")),
            ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CBD5E1")),
            ("FONTSIZE", (0, 0), (-1, -1), 8.5),
            ("FONTNAME", (0, 0), (0, -1), "Helvetica-Bold"),
            ("FONTNAME", (2, 0), (2, -1), "Helvetica-Bold"),
            ("LEFTPADDING", (0, 0), (-1, -1), 5),
            ("TOPPADDING", (0, 0), (-1, -1), 3),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ])
    )
    story.append(t_app)

    # Evidence Provenance Table
    story.append(Paragraph("3. Evidence Provenance & Source Reliability", h2))
    ev_rows = [["Field", "Observed Value", "Source", "Kind", "Trust", "Role", "Contrib"]]
    for e in p.get("evidence", []):
        ev_rows.append([
            str(e.get("field", "")),
            str(e.get("raw_value", e.get("value", "-"))),
            str(e.get("source", "")),
            str(e.get("method", "")),
            f"{float(e.get('reliability', 0)):.2f}",
            str(e.get("role", "")),
            f"{float(e.get('contribution', 0)):+.3f}" if e.get("role") == "scored" else "—",
        ])
    t_ev = Table(ev_rows, colWidths=[30 * mm, 28 * mm, 28 * mm, 20 * mm, 16 * mm, 26 * mm, 28 * mm])
    t_ev.setStyle(
        TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0F172A")),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
            ("GRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#CBD5E1")),
            ("FONTSIZE", (0, 0), (-1, -1), 8.0),
            ("LEFTPADDING", (0, 0), (-1, -1), 4),
            ("TOPPADDING", (0, 0), (-1, -1), 3),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ])
    )
    story.append(t_ev)
    if rel_b.get("formula_description"):
        story.append(Spacer(1, 3))
        story.append(Paragraph(f"Reliability Aggregation: {rel_b['formula_description']}", muted))

    # Policies & Conflicts
    story.append(Paragraph("4. Policy Evaluation & Conflict Detection", h2))
    pol_rows = [["Rule ID", "Class", "Expected", "Observed", "Status"]]
    for pol in p.get("policies", []):
        pol_rows.append([
            str(pol.get("id", "")),
            str(pol.get("type", "")).upper(),
            str(pol.get("expected", "")),
            str(pol.get("value", "unknown")),
            str(pol.get("status", "")).upper(),
        ])
    t_pol = Table(pol_rows, colWidths=[36 * mm, 24 * mm, 36 * mm, 36 * mm, 44 * mm])
    t_pol.setStyle(
        TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#3730A3")),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
            ("GRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#CBD5E1")),
            ("FONTSIZE", (0, 0), (-1, -1), 8.0),
            ("LEFTPADDING", (0, 0), (-1, -1), 4),
            ("TOPPADDING", (0, 0), (-1, -1), 3),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ])
    )
    story.append(t_pol)

    conflicts = p.get("conflicts", [])
    if conflicts:
        story.append(Spacer(1, 4))
        for c in conflicts:
            story.append(Paragraph(f"• <b>{c.get('id')}</b> (severity {c.get('severity', 0):.2f}): {c.get('explanation') or c.get('description')}", body))
    else:
        story.append(Spacer(1, 4))
        story.append(Paragraph("• No documentary conflicts detected.", body))

    missing = p.get("structured_missing_information") or p.get("missing") or []
    if missing:
        story.append(Paragraph("Missing Structured Information: " + ", ".join(str(m.get("field")) for m in missing), body))

    if p.get("analyst_guidance"):
        story.append(Paragraph("5. Recommended Verification Steps", h2))
        for g in p["analyst_guidance"]:
            story.append(Paragraph(f"• {g}", body))

    story.append(Paragraph("6. Reasoning Trace & Audit Verification", h2))
    for step in p.get("reasoning", []):
        story.append(Paragraph(f"{step.get('step')}. <b>{step.get('title')}</b> — {step.get('detail')}", body))

    story.append(Spacer(1, 5))
    story.append(Paragraph(f"<b>SHA-256 Block Hash:</b> <font name='Courier'>{dec['hash']}</font>", muted))
    story.append(Paragraph(f"<b>Previous Block Hash:</b> <font name='Courier'>{dec['prev_hash']}</font>", muted))
    if out:
        story.append(Paragraph(f"<b>Recorded Outcome:</b> {out['payload'].get('actual')} (correct={out['payload'].get('correct')})", body))

    story.append(Spacer(1, 8))
    story.append(
        Paragraph(
            "<b>Disclaimer:</b> TrustChain AI is a prototype decision-support platform for educational and hackathon demonstration. "
            "It is not an accredited or regulatory-certified credit underwriting system.",
            muted,
        )
    )

    doc.build(story)
    pdf_bytes = buf.getvalue()
    buf.close()

    notifications.create_notification(
        user["username"],
        category="report",
        title=f"Decision Report Exported ({decision_id})",
        message=f"Generated deterministic PDF Decision Intelligence Report for {decision_id}.",
        link_path=f"/decisions/{decision_id}",
    )
    return pdf_bytes
