"""Decision engine. Deterministic scoring + policy; optional LLM only for reading notes.
Every decision returns a complete, machine-readable trace and is appended to the hash-chained ledger."""
import json
import math
import sqlite3
import uuid
from datetime import datetime, timezone
from . import audit, config, confidence as conf, db, extractor, graph, policy


def clip(x, lo=0.0, hi=1.0):
    return max(lo, min(hi, x))


def sigmoid(z):
    return 1 / (1 + math.exp(-max(-30.0, min(30.0, z))))


def emi(amount: float, months: int, rate_pa: float) -> float:
    r = rate_pa / 12
    return amount / months if r == 0 else amount * r * (1 + r) ** months / ((1 + r) ** months - 1)


def _copy(o):
    return json.loads(json.dumps(o))


def get_params_tx(c: sqlite3.Connection) -> dict:
    p = db.state_get_tx(c, "params")
    if p is None:
        p = _copy(config.INITIAL_PARAMS)
        db.state_set_tx(c, "params", p)
    return p


def get_params() -> dict:
    with db.transaction() as c:
        return get_params_tx(c)


def build_evidence(
    inp: dict,
    params: dict,
    *,
    allow_llm: bool = True,
    notes_override: dict | None = None,
) -> tuple[list[dict], dict, dict]:
    """Returns (evidence list, metrics for policy checks, notes analysis provenance)."""
    rate = policy.load()["thresholds"]["interest_rate_pa"]
    rel, w = params["reliability"], params["weights"]
    ev: list[dict] = []

    def add(eid, field, value, source, method="observed", feature=None, comp=None, note="", ev_type="structured_numeric"):
        r = rel[source]
        row = {
            "id": eid,
            "field": field,
            "evidence_type": ev_type,
            "value": value,
            "raw_value": value,
            "source": source,
            "method": method,
            "reliability": round(r, 3),
            "role": "scored" if feature else "cross_check",
            "feature": feature,
            "component": None,
            "normalized_value": None,
            "effective": None,
            "effective_value": None,
            "deviation": 0.0,
            "weight": 0.0,
            "contribution": 0.0,
            "associated_conflicts": [],
            "note": note,
        }
        if feature and comp is not None:
            eff = 0.5 + (comp - 0.5) * r
            dev = eff - 0.5
            row.update(
                component=round(comp, 4),
                normalized_value=round(comp, 4),
                effective=round(eff, 4),
                effective_value=round(eff, 4),
                deviation=round(dev, 4),
                weight=round(w[feature], 4),
                contribution=round(w[feature] * dev, 4),
            )
        ev.append(row)
        return row

    stated, bank = inp.get("stated_income"), inp.get("bank_avg_income")
    income, used = None, None
    if stated is not None and bank is not None:
        income, used = (bank, "bank") if bank <= stated else (stated, "stated")  # conservative: lower figure
    elif bank is not None:
        income, used = bank, "bank"
    elif stated is not None:
        income, used = stated, "stated"

    new_emi = emi(inp["requested_amount"], inp["tenure_months"], rate)
    has_positive_income = income is not None and income > 0
    ratio = ((new_emi + (inp.get("existing_emi") or 0)) / income) if has_positive_income else None
    metrics = {
        "credit_score": inp.get("credit_score"),
        "income": income,
        "emi_ratio": ratio,
        "loan_multiple": (inp["requested_amount"] / income) if has_positive_income else None,
        "bounced_cheques": inp.get("bounced_cheques"),
    }

    if inp.get("credit_score") is not None:
        add(
            "E-credit_score",
            "credit_score",
            inp["credit_score"],
            "credit_bureau",
            feature="credit",
            comp=clip((inp["credit_score"] - 300) / 600),
            note="Bureau score scaled 300-900 to 0-1",
        )
    if stated is not None:
        src = inp.get("income_source", "self_declared")
        aff_comp = clip(1 - ratio / 0.6) if ratio is not None else (0.0 if income == 0 else None)
        aff_note = (
            f"EMI/income = {ratio:.0%}"
            if ratio is not None
            else ("Zero income reported (EMI ratio undefined)" if income == 0 else "EMI ratio unavailable")
        )
        add(
            "E-stated_income",
            "stated_income",
            stated,
            src,
            feature="affordability" if used == "stated" else None,
            comp=aff_comp if used == "stated" else None,
            note=aff_note if used == "stated" else "Cross-check only (lower figure used)",
        )
    if bank is not None:
        aff_comp = clip(1 - ratio / 0.6) if ratio is not None else (0.0 if income == 0 else None)
        aff_note = (
            f"EMI/income = {ratio:.0%}"
            if ratio is not None
            else ("Zero income reported (EMI ratio undefined)" if income == 0 else "EMI ratio unavailable")
        )
        add(
            "E-bank_avg_income",
            "bank_avg_income",
            bank,
            "bank_statement",
            feature="affordability" if used == "bank" else None,
            comp=aff_comp if used == "bank" else None,
            note=aff_note if used == "bank" else "Cross-check only (lower figure used)",
        )
    if inp.get("existing_emi") is not None:
        r = add("E-existing_emi", "existing_emi", inp["existing_emi"], "self_declared", note="Input to affordability ratio")
        r["role"] = "input"
    if inp.get("employment_years") is not None:
        add(
            "E-employment_years",
            "employment_years",
            inp["employment_years"],
            inp.get("employment_source", "self_declared"),
            feature="employment",
            comp=clip(inp["employment_years"] / 6),
            note="Tenure scaled to 6 years",
        )
    if inp.get("bounced_cheques") is not None:
        add(
            "E-bounced_cheques",
            "bounced_cheques",
            inp["bounced_cheques"],
            "bank_statement",
            feature="banking",
            comp=clip(1 - 0.3 * inp["bounced_cheques"]),
            note="Each bounce costs 0.3 of the banking signal",
        )
    notes_text = inp.get("notes", "") or ""
    notes_analysis = _copy(notes_override) if notes_override is not None else extractor.analyze_notes(notes_text, allow_llm=allow_llm)
    if notes_analysis.get("has_notes") and (notes_analysis.get("signals") or abs(notes_analysis.get("score", 0.0)) > 1e-6):
        prov_label = (
            f"Groq LLM ({notes_analysis.get('model')})"
            if notes_analysis.get("extraction_method") == "groq_llm"
            else ("Deterministic Fallback (keyword rules)" if notes_analysis.get("fallback_used") else "Deterministic Keyword Rules")
        )
        sig_phrases = ", ".join(s["phrase"] for s in notes_analysis.get("signals", []))
        row = add(
            "E-notes_signal",
            "notes_signal",
            notes_analysis["score"],
            "notes_inferred",
            method="inferred",
            feature="notes",
            comp=(notes_analysis["score"] + 1) / 2,
            note=f"{prov_label}: {sig_phrases}" if sig_phrases else prov_label,
            ev_type="qualitative_note",
        )
        row["extraction_method"] = notes_analysis.get("extraction_method")
        row["provider"] = notes_analysis.get("provider")
        row["model"] = notes_analysis.get("model")
        row["fallback_used"] = bool(notes_analysis.get("fallback_used"))
        row["fallback_reason"] = notes_analysis.get("fallback_reason")
    return ev, metrics, notes_analysis


def score(evidence: list[dict], params: dict) -> tuple[float, float]:
    z = params["bias"] + sum(e["contribution"] for e in evidence if e["role"] == "scored")
    return z, sigmoid(z)


def detect_conflicts(inp: dict) -> list[dict]:
    th = policy.load()["thresholds"]
    out = []
    s, b = inp.get("stated_income"), inp.get("bank_avg_income")
    if s is not None and b is not None and max(s, b) > 0:
        diff = abs(s - b) / max(s, b)
        if diff > 0.25:
            sev = round(min(1.0, diff / 0.6), 3)
            impact = round(min(0.30, sev * th["conflict_penalty"]), 4)
            desc = f"Stated income {s:,.0f} differs from bank-statement income {b:,.0f} by {diff:.0%}"
            out.append({
                "id": "C-INCOME",
                "type": "numeric",
                "evidence": ["E-stated_income", "E-bank_avg_income"],
                "actual_values": {"stated_income": s, "bank_avg_income": b, "relative_diff": round(diff, 3)},
                "severity": sev,
                "confidence_impact": impact,
                "description": desc,
                "explanation": desc + ". Conservative lower income is used for affordability.",
                "recommended_verification": "Reconcile bank statement credits with recent salary slips or tax filings.",
            })
    cs, bc = inp.get("credit_score"), inp.get("bounced_cheques")
    if cs is not None and bc is not None and cs >= 700 and bc >= 2:
        sev = round(min(1.0, bc * 0.3), 3)
        impact = round(min(0.30, sev * th["conflict_penalty"]), 4)
        desc = f"Credit score {cs} is strong but the bank statement shows {bc} bounced cheques"
        out.append({
            "id": "C-SCORE-BEHAVIOUR",
            "type": "logical",
            "evidence": ["E-credit_score", "E-bounced_cheques"],
            "actual_values": {"credit_score": cs, "bounced_cheques": bc},
            "severity": sev,
            "confidence_impact": impact,
            "description": desc,
            "explanation": desc + ", indicating potential recent liquidity stress despite bureau history.",
            "recommended_verification": "Obtain written explanation and last 6 months clearing account statements.",
        })
    ey = inp.get("employment_years")
    if ey is not None and ey < 1 and s is not None and s >= 100000:
        sev = 0.4
        impact = round(min(0.30, sev * th["conflict_penalty"]), 4)
        desc = "Very high stated income with under one year of employment"
        out.append({
            "id": "C-TENURE-INCOME",
            "type": "logical",
            "evidence": ["E-employment_years", "E-stated_income"],
            "actual_values": {"employment_years": ey, "stated_income": s},
            "severity": sev,
            "confidence_impact": impact,
            "description": desc,
            "explanation": desc + "; short tenure raises income continuity risk.",
            "recommended_verification": "Verify probation completion, offer letter, and prior employer history.",
        })
    return out


def detect_missing(inp: dict) -> list[dict]:
    th = policy.load()["thresholds"]
    m = []
    if inp.get("credit_score") is None:
        m.append({
            "field": "credit_score",
            "severity": "critical",
            "importance": "critical",
            "reason": "No bureau score; cannot assess credit history",
            "why_it_matters": "Required by hard policy P-CREDIT-MIN and primary repayment signal.",
            "confidence_impact": round(th["missing_critical"], 4),
            "blocks_automation": True,
        })
    if inp.get("stated_income") is None and inp.get("bank_avg_income") is None:
        m.append({
            "field": "income",
            "severity": "critical",
            "importance": "critical",
            "reason": "No income evidence at all",
            "why_it_matters": "Cannot evaluate P-INCOME-MIN, P-EMI-RATIO, or affordability.",
            "confidence_impact": round(th["missing_critical"], 4),
            "blocks_automation": True,
        })
    for f, why in [
        ("existing_emi", "Existing obligations unknown; affordability may be overstated"),
        ("employment_years", "Employment stability unknown"),
        ("bounced_cheques", "Banking behaviour unknown"),
        ("bank_avg_income", "Income is not verified against a bank statement"),
    ]:
        if inp.get(f) is None:
            m.append({
                "field": f,
                "severity": "important",
                "importance": "important",
                "reason": why,
                "why_it_matters": why,
                "confidence_impact": round(th["missing_important"], 4),
                "blocks_automation": False,
            })
    return m


def label_from_p(p: float) -> str:
    th = policy.load()["thresholds"]
    return "APPROVE" if p >= th["approve_p"] else "REJECT" if p <= th["reject_p"] else "REFER_TO_HUMAN"


_NOTE_GAP_RULES: list[tuple[tuple[str, ...], str, str, str]] = [
    (
        ("income", "salary", "payslip", "pay slip", "bank statement", "deposit", "earnings", "affordability"),
        "income_verification",
        "Verify supplied income documentation (Salary Slip / Bank Statement).",
        "income",
    ),
    (
        ("employ", "job", "tenure", "employer", "hr", "letter", "occupation", "work"),
        "employment_verification",
        "Confirm employment duration and status with the employer (HR Employment Letter).",
        "employment",
    ),
    (
        ("credit", "bureau", "score", "history", "default", "delinquen", "repayment record"),
        "credit_history_review",
        "Review detailed credit bureau history, if required.",
        "credit",
    ),
    (
        ("emi", "debt", "obligation", "liabilit", "loan burden"),
        "existing_obligations_verification",
        "Verify existing monthly EMI and recurring debt obligations.",
        "existing_emi",
    ),
    (
        ("cheque", "check", "bounce", "dishonour", "overdraft", "banking"),
        "banking_behaviour_review",
        "Review recent bank clearing and bounced-cheque records.",
        "bounced_cheques",
    ),
]


def _check_domain_supply(domain: str, inp: dict) -> tuple[bool, str]:
    if domain == "income":
        has = inp.get("stated_income") is not None or inp.get("bank_avg_income") is not None
        return has, "supplied_not_independently_verified" if has else "not_supplied"
    if domain == "employment":
        has = inp.get("employment_years") is not None
        return has, "supplied_not_independently_verified" if has else "not_supplied"
    if domain == "credit":
        has = inp.get("credit_score") is not None
        return has, "supplied_not_independently_verified" if has else "not_supplied"
    if domain == "existing_emi":
        has = inp.get("existing_emi") is not None
        return has, "supplied_not_independently_verified" if has else "not_supplied"
    if domain == "bounced_cheques":
        has = inp.get("bounced_cheques") is not None
        return has, "supplied_not_independently_verified" if has else "not_supplied"
    return False, "unrecognized"


def reconcile_notes_gaps(inp: dict, structured_missing: list[dict], notes_analysis: dict) -> dict:
    """Reconcile Groq/rule note-level information gaps against structured application inputs.
    Never modifies structured_missing, policy violations, confidence penalties, or final decisions."""
    raw_items = list(notes_analysis.get("missing_information") or [])
    origin = "groq_notes" if notes_analysis.get("extraction_method") == "groq_llm" else "deterministic_notes"
    note_gaps: list[dict] = []
    suggestions: list[dict] = []
    seen_fields: set[str] = set()

    for raw in raw_items:
        low = str(raw).lower().strip()
        if not low:
            continue
        matched = None
        for keywords, field_key, desc, domain in _NOTE_GAP_RULES:
            if any(kw in low for kw in keywords):
                matched = (field_key, desc, domain)
                break

        if matched:
            field_key, desc, domain = matched
            has_structured, status = _check_domain_supply(domain, inp)
            note_gaps.append({
                "raw_item": raw,
                "field": field_key,
                "origin": origin,
                "status": status,
                "structured_supplied": has_structured,
                "required_for_current_decision": False,
                "affects_confidence": False,
            })
            # Only emit optional verification suggestions if not already captured as missing structured data
            if has_structured and field_key not in seen_fields:
                seen_fields.add(field_key)
                suggestions.append({
                    "field": field_key,
                    "raw_item": raw,
                    "status": "supplied_not_independently_verified",
                    "status_label": "Provided · Additional review suggested",
                    "description": desc,
                    "required_for_current_decision": False,
                    "affects_confidence": False,
                })
        else:
            field_key = "general_supporting_review"
            note_gaps.append({
                "raw_item": raw,
                "field": field_key,
                "origin": origin,
                "status": "unrecognized",
                "structured_supplied": False,
                "required_for_current_decision": False,
                "affects_confidence": False,
            })
            if low not in seen_fields:
                seen_fields.add(low)
                suggestions.append({
                    "field": field_key,
                    "raw_item": raw,
                    "status": "not_required_by_policy",
                    "status_label": "Optional note observation",
                    "description": f"Optional review regarding '{raw}' (not required by deterministic lending policies).",
                    "required_for_current_decision": False,
                    "affects_confidence": False,
                })

    return {
        "structured_missing_information": structured_missing,
        "note_level_information_gaps": note_gaps,
        "additional_verification_suggestions": suggestions,
    }


def _evaluate_trace(
    inp: dict,
    params: dict,
    history: list[list[float]],
    actor: str | None,
    dry_run: bool,
    source_kind: str,
    allow_llm: bool = True,
    notes_override: dict | None = None,
) -> dict:
    pol_cfg = policy.load()
    th = pol_cfg["thresholds"]
    evidence, metrics, notes_analysis = build_evidence(
        inp, params, allow_llm=allow_llm, notes_override=notes_override
    )
    scored = [e for e in evidence if e["role"] == "scored"]
    conflicts, missing = detect_conflicts(inp), detect_missing(inp)
    for cf in conflicts:
        for eid in cf["evidence"]:
            for e in evidence:
                if e["id"] == eid and cf["id"] not in e["associated_conflicts"]:
                    e["associated_conflicts"].append(cf["id"])
    z, p = score(evidence, params)
    policies = policy.evaluate(metrics)
    c = conf.compute(p, scored, conflicts, missing)
    calibrated, cal_meta = conf.calibrate_with_meta(c["raw"], history)

    hard = [x for x in policies if x["type"] == "hard" and x["status"] == "violated"]
    soft = [x for x in policies if x["type"] == "soft" and x["status"] == "violated"]
    crit = [m for m in missing if m["severity"] == "critical"]
    final = calibrated
    policy_override = False
    score_candidate = label_from_p(p)
    predicted_outcome = "REPAID" if p >= 0.5 else "DEFAULTED"
    if hard:
        decision, reason = "REJECT", "HARD_POLICY"
        final = max(calibrated, 0.85)
        policy_override = True
    elif crit:
        decision, reason = "REFER_TO_HUMAN", "CRITICAL_MISSING"
    elif calibrated < th["refer_confidence"]:
        decision, reason = "REFER_TO_HUMAN", "LOW_CONFIDENCE"
    elif soft:
        decision, reason = "REFER_TO_HUMAN", "SOFT_POLICY"
    else:
        decision = score_candidate
        reason = {"APPROVE": "SCORE_HIGH", "REJECT": "SCORE_LOW"}.get(decision, "SCORE_BORDERLINE")

    basis_map = {
        "HARD_POLICY": "HARD_POLICY_OVERRIDE",
        "CRITICAL_MISSING": "CRITICAL_MISSING_INFO",
        "LOW_CONFIDENCE": "LOW_CONFIDENCE",
        "SOFT_POLICY": "SOFT_POLICY_REFERRAL",
        "SCORE_HIGH": "MODEL_SCORE_APPROVE",
        "SCORE_LOW": "MODEL_SCORE_REJECT",
        "SCORE_BORDERLINE": "MODEL_SCORE_BORDERLINE",
    }
    known_pols = sum(1 for x in policies if x["status"] != "unknown")
    policy_certainty = 1.0 if hard else round(known_pols / len(policies), 3) if policies else 1.0

    primary_trigger_map = {
        "HARD_POLICY": {"type": "HARD_POLICY_VIOLATION", "violated_policies": [x["id"] for x in hard]},
        "CRITICAL_MISSING": {"type": "CRITICAL_MISSING_INFO", "missing_fields": [m["field"] for m in crit]},
        "LOW_CONFIDENCE": {"type": "CONFIDENCE_THRESHOLD", "actual": round(final, 4), "required": th["refer_confidence"]},
        "SOFT_POLICY": {"type": "SOFT_POLICY_VIOLATION", "violated_policies": [x["id"] for x in soft]},
        "SCORE_HIGH": {"type": "MODEL_SCORE_THRESHOLD", "actual": round(p, 4), "required": th["approve_p"]},
        "SCORE_LOW": {"type": "MODEL_SCORE_THRESHOLD", "actual": round(p, 4), "threshold": th["reject_p"]},
        "SCORE_BORDERLINE": {"type": "BORDERLINE_PROBABILITY", "actual": round(p, 4), "reject_p": th["reject_p"], "approve_p": th["approve_p"]},
    }
    contributing_factors: list[str] = []
    if conflicts:
        contributing_factors.append("EVIDENCE_CONFLICTS")
    if missing:
        contributing_factors.append("MISSING_INFORMATION")
    if c["avg_reliability"] < 0.75:
        contributing_factors.append("LOW_SOURCE_RELIABILITY")
    if notes_analysis.get("has_material_signal") and notes_analysis.get("score", 0.0) < 0:
        contributing_factors.append("AI_INFERRED_RISK_SIGNAL")

    analyst_guidance: list[dict] = []
    for cf in conflicts:
        if cf["id"] == "C-INCOME":
            analyst_guidance.append({
                "id": "C-INCOME",
                "action": "Reconcile declared income with bank deposits and review supporting income documentation.",
            })
        elif cf["id"] == "C-SCORE-BEHAVIOUR":
            analyst_guidance.append({
                "id": "C-SCORE-BEHAVIOUR",
                "action": "Review the circumstances and frequency of bounced cheques alongside the credit bureau information.",
            })
        elif cf["id"] == "C-TENURE-INCOME":
            analyst_guidance.append({
                "id": "C-TENURE-INCOME",
                "action": "Confirm employment start date, compensation details, and continuity of income.",
            })
    for m in missing:
        analyst_guidance.append({
            "id": f"M-{m['field']}",
            "action": f"Obtain {m['field'].replace('_', ' ')}: {m['why_it_matters']}.",
        })
    for s in soft:
        analyst_guidance.append({
            "id": s["id"],
            "action": f"Review soft policy exception ({s['id']}): {s['description']}.",
        })

    reliability_breakdown = {
        "aggregation_method": "weight_averaged_scored_evidence",
        "formula_description": "Weighted average of source reliability across scored evidence using |feature_weight|.",
        "param_version": params["version"],
        "included": [
            {
                "id": e["id"],
                "field": e["field"],
                "source": e["source"],
                "reliability": e["reliability"],
                "weight": e["weight"],
            }
            for e in scored
        ],
        "excluded": [
            {
                "id": e["id"],
                "field": e["field"],
                "source": e["source"],
                "reliability": e["reliability"],
                "role": e["role"],
                "reason": (
                    "Cross-check only (lower income source is used for scoring to avoid double-counting)"
                    if e["role"] == "cross_check"
                    else "Input-only value feeding derived affordability ratio"
                ),
            }
            for e in evidence
            if e["role"] != "scored"
        ],
        "raw_avg_reliability": c["raw_avg_reliability"],
        "avg_reliability": c["avg_reliability"],
        "reliability_factor": c["reliability_factor"],
    }

    pos = sorted(scored, key=lambda e: -e["contribution"])
    top_for = [e["field"] for e in pos if e["contribution"] > 0][:2]
    top_against = [e["field"] for e in pos[::-1] if e["contribution"] < 0][:2]
    cal_summary_tag = (
        f"smoothed bin-calibrated confidence ({cal_meta['bin_count']} past outcomes in bin)"
        if cal_meta["calibrated_applied"]
        else f"evidence-adjusted heuristic ({final:.1%}, not yet statistically calibrated)"
    )
    summary = {
        "HARD_POLICY": (
            "Rejected due to mandatory policy violation: "
            + "; ".join(x["description"] for x in hard)
            + f". (Model repayment forecast: {p:.1%}; policy override applies regardless of forecast.)"
        ),
        "CRITICAL_MISSING": "Referred for human review: critical structured information is missing (" + ", ".join(m["field"] for m in crit) + ").",
        "LOW_CONFIDENCE": f"Referred for human review: decision confidence ({final:.1%}) is below the {th['refer_confidence']:.0%} automation threshold.",
        "SOFT_POLICY": "Referred for human review: soft policy rule violated (" + "; ".join(x["description"] for x in soft) + ").",
        "SCORE_HIGH": (
            f"Approved based on the repayment forecast ({p:.1%}), available evidence, and applicable lending policies. "
            + (
                f"Smoothed bin-calibrated decision confidence is {final:.1%} ({cal_meta['bin_count']} past outcomes in bin)."
                if cal_meta["calibrated_applied"]
                else f"The evidence-adjusted decision confidence is {final:.1%} and is not yet statistically calibrated."
            )
        ),
        "SCORE_LOW": (
            f"Rejected based on low repayment forecast ({p:.1%}) and lending criteria ({cal_summary_tag}). "
            f"Primary negative drivers: {', '.join(top_against) or 'overall profile'}."
        ),
        "SCORE_BORDERLINE": f"Referred for human review: repayment probability ({p:.1%}) sits between the reject ({th['reject_p']:.0%}) and approve ({th['approve_p']:.0%}) thresholds.",
    }[reason]

    model_vs_decision_note = None
    if hard and p >= 0.5:
        model_vs_decision_note = (
            f"Model estimates {p:.1%} repayment probability ({predicted_outcome}), but mandatory policy "
            f"rule(s) {', '.join(x['id'] for x in hard)} enforce REJECT regardless of predicted repayment."
        )
    elif decision == "REFER_TO_HUMAN":
        if reason == "LOW_CONFIDENCE":
            causes = []
            if conflicts:
                causes.append(f"{len(conflicts)} conflicting evidence signal(s)")
            if missing:
                causes.append(f"{len(missing)} missing structured field(s)")
            cause_text = " and ".join(causes) if causes else "evidence uncertainty"
            model_vs_decision_note = (
                f"The model estimates a {p:.1%} probability of repayment ({predicted_outcome}). However, {cause_text} "
                f"reduce the evidence-adjusted decision confidence to {final:.1%}, which is below the {th['refer_confidence']:.0%} "
                "automation threshold. Human review is required before proceeding."
            )
        elif reason == "CRITICAL_MISSING":
            model_vs_decision_note = (
                f"The model estimates {p:.1%} repayment probability ({predicted_outcome}), but critical structured field(s) "
                f"({', '.join(m['field'] for m in crit)}) are missing, so human review is required."
            )
        elif reason == "SOFT_POLICY":
            model_vs_decision_note = (
                f"The model estimates {p:.1%} repayment probability ({predicted_outcome}), but soft policy rule(s) "
                f"({', '.join(x['id'] for x in soft)}) require human review."
            )
        else:
            model_vs_decision_note = (
                f"The model estimates {p:.1%} repayment probability ({predicted_outcome}), which sits between the "
                f"{th['reject_p']:.0%} reject and {th['approve_p']:.0%} approve thresholds, requiring human review."
            )

    notes_step_note = ""
    if notes_analysis.get("has_notes"):
        if notes_analysis.get("extraction_method") == "groq_llm":
            notes_step_note = f" Notes analyzed via Groq LLM ({notes_analysis.get('model')})."
        elif notes_analysis.get("fallback_used"):
            notes_step_note = f" Notes analyzed via deterministic fallback ({notes_analysis.get('fallback_reason')})."
        else:
            notes_step_note = " Notes analyzed via deterministic keyword rules."

    reasoning = [
        {
            "step": 1,
            "title": "Collect evidence",
            "detail": (
                f"{len(evidence)} facts from {len({e['source'] for e in evidence})} sources; "
                f"{sum(e['method'] == 'inferred' for e in evidence)} inferred, rest observed."
                + notes_step_note
            ),
            "impact": "input",
        },
        {
            "step": 2,
            "title": "Weight by source reliability",
            "detail": f"Each signal is pulled toward neutral in proportion to how little its source is trusted. Average reliability {c['avg_reliability']:.2f}.",
            "impact": "scoring",
        },
        {
            "step": 3,
            "title": "Score repay probability",
            "detail": f"logit {z:+.2f} (bias {params['bias']:+.2f}) -> p(repay) = {p:.1%} ({predicted_outcome}, score candidate: {score_candidate}).",
            "impact": "scoring",
        },
        {
            "step": 4,
            "title": "Check for conflicting evidence",
            "detail": f"{len(conflicts)} conflict(s) found." + "".join(f" {x['id']}: {x['description']}." for x in conflicts),
            "impact": f"-{c['conflict_penalty']:.2f} confidence",
        },
        {
            "step": 5,
            "title": "Identify missing information",
            "detail": ", ".join(m["field"] for m in missing) or "Nothing missing.",
            "impact": f"-{c['missing_penalty']:.2f} confidence",
        },
        {
            "step": 6,
            "title": "Apply policy constraints",
            "detail": f"{sum(x['status'] == 'passed' for x in policies)} passed, {len(hard)} hard and {len(soft)} soft violated.",
            "impact": "hard override -> REJECT" if hard else ("soft referral" if soft else "within policy"),
        },
        {
            "step": 7,
            "title": "Estimate confidence",
            "detail": (
                f"prediction certainty {c['prediction_confidence']:.0%}, evidence-adjusted {c['raw']:.0%} -> "
                + (
                    f"calibrated {calibrated:.0%} (bin-calibrated across {cal_meta['bin_count']} outcomes)"
                    if cal_meta["calibrated_applied"]
                    else f"uncalibrated ({cal_meta['calibration_status']})"
                )
                + (f"; hard-policy certainty floor applied -> {final:.0%}" if policy_override else "")
                + f" ({len(history)} eligible historical outcomes)."
            ),
            "impact": "gates referral",
        },
        {"step": 8, "title": "Decide", "detail": f"{decision} ({basis_map[reason]}).", "impact": "final"},
    ]

    decision_id = ("DRY-" if dry_run else "D-") + uuid.uuid4().hex[:10]
    conf_note = (
        f"Policy certainty floor (0.85) applied to decision action due to hard rule violation; underlying model prediction certainty was {c['prediction_confidence']:.1%} and evidence-adjusted confidence was {calibrated:.1%}."
        if policy_override
        else cal_meta["note"]
    )
    policy_evaluation = {
        "policy_version": pol_cfg["version"],
        "hard_violation": bool(hard),
        "soft_violation": bool(soft),
        "violated_policies": [x["id"] for x in hard + soft],
        "violated_policy": hard[0]["id"] if hard else (soft[0]["id"] if soft else None),
        "passed_count": sum(1 for x in policies if x["status"] == "passed"),
        "violated_count": len(hard) + len(soft),
        "unknown_count": sum(1 for x in policies if x["status"] == "unknown"),
        "policy_certainty": policy_certainty,
    }
    decision_detail = {
        "verdict": decision,
        "basis": basis_map[reason],
        "decision_basis": reason,
        "decision_reason": reason,
        "primary_trigger": primary_trigger_map[reason],
        "contributing_factors": contributing_factors,
        "hard_policy_violations": [x["id"] for x in hard],
        "soft_policy_violations": [x["id"] for x in soft],
        "is_policy_override": bool(hard or soft),
        "is_human_referral": decision == "REFER_TO_HUMAN",
        "referral_reason": reason if decision == "REFER_TO_HUMAN" else None,
        "model_vs_decision_note": model_vs_decision_note,
        "analyst_guidance": analyst_guidance,
        "explanation": summary,
    }
    reconciliation = reconcile_notes_gaps(inp, missing, notes_analysis)

    p_repay_4 = round(p, 4)
    p_default_4 = round(1.0 - p_repay_4, 4)

    return {
        "schema_version": config.TRACE_SCHEMA_VERSION,
        "decision_id": decision_id,
        "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "model_version": config.MODEL_VERSION,
        "algorithm_version": config.ALGORITHM_VERSION,
        "param_version": params["version"],
        "policy_version": pol_cfg["version"],
        "decided_by": actor or "system",
        "source_kind": source_kind,
        "applicant": inp,
        "decision": decision,
        "decision_reason": reason,
        "decision_detail": decision_detail,
        "summary": summary,
        "prediction": {
            "p_repay": p_repay_4,
            "repayment_probability": p_repay_4,
            "default_probability": p_default_4,
            "raw_repayment_probability": p,
            "raw_default_probability": 1.0 - p,
            "logit": round(z, 4),
            "expected_outcome": predicted_outcome,
            "predicted_outcome": predicted_outcome,
            "score_candidate_verdict": score_candidate,
        },
        "confidence": {
            **c,
            "calibrated": round(calibrated, 4),
            "calibrated_confidence": cal_meta["calibrated_confidence"],
            "calibration_status": cal_meta["calibration_status"],
            "policy_certainty": policy_certainty,
            "decision_confidence": round(final, 4),
            "final": round(final, 4),
            "policy_override_applied": policy_override,
            "calibration_info": cal_meta,
            "note": conf_note,
        },
        "evidence_quality": c["evidence_quality"],
        "reliability_breakdown": reliability_breakdown,
        "evidence": evidence,
        "notes_analysis": notes_analysis,
        "llm_metadata": {
            "has_notes": notes_analysis.get("has_notes", False),
            "extraction_method": notes_analysis.get("extraction_method"),
            "provider": notes_analysis.get("provider"),
            "model": notes_analysis.get("model"),
            "used_llm": notes_analysis.get("used_llm", False),
            "fallback_used": notes_analysis.get("fallback_used", False),
            "fallback_reason": notes_analysis.get("fallback_reason"),
        },
        "conflicts": conflicts,
        "missing": missing,
        "information_reconciliation": reconciliation,
        "policies": policies,
        "policy_evaluation": policy_evaluation,
        "reasoning": reasoning,
        "graph": graph.build(decision, p, evidence, policies, conflicts, missing, predicted_outcome),
        "params_used": {"bias": params["bias"], "weights": params["weights"], "reliability": params["reliability"]},
    }


def decide(
    inp: dict,
    actor: str | None = None,
    dry_run: bool = False,
    params_override: dict | None = None,
    history_override: list[list[float]] | None = None,
    source_kind: str = "live",
    allow_llm: bool = True,
    notes_override: dict | None = None,
) -> dict:
    if dry_run:  # what-if runs never touch the ledger
        if params_override is not None:
            params = _copy(params_override)
            if "version" not in params:
                params["version"] = 0
            history = history_override if history_override is not None else db.state_get("calib_history", [])
        else:
            with db.conn() as c:
                params = get_params_tx(c) if db.state_get_tx(c, "params") is not None else _copy(config.INITIAL_PARAMS)
                history = history_override if history_override is not None else db.state_get_tx(c, "calib_history", [])
        trace = _evaluate_trace(
            inp,
            params,
            history,
            actor,
            dry_run=True,
            source_kind=source_kind,
            allow_llm=allow_llm,
            notes_override=notes_override,
        )
        return {**trace, "ledger": None}

    with db.transaction() as c:
        params = _copy(params_override) if params_override is not None else get_params_tx(c)
        history = history_override if history_override is not None else db.state_get_tx(c, "calib_history", [])
        trace = _evaluate_trace(
            inp,
            params,
            history,
            actor,
            dry_run=False,
            source_kind=source_kind,
            allow_llm=allow_llm,
            notes_override=notes_override,
        )
        block = audit.append_tx(c, "DECISION", trace["decision_id"], trace)
        return {**trace, "ledger": block}
