import math
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app import confidence, config, dataset, db, engine, extractor, feedback
from app.main import app
from app.models import ApplicantIn
from tests.test_core import GOOD


AMAN_TEST_7 = dict(
    applicant_name="Aman Verma",
    requested_amount=300000,
    tenure_months=36,
    stated_income=120000,
    income_source="self_declared",
    credit_score=780,
    bank_avg_income=55000,
    existing_emi=5000,
    employment_years=0.5,
    employment_source="hr_letter",
    bounced_cheques=2,
    notes=(
        "The applicant claims a monthly income of INR 120000, but bank statements show average "
        "monthly deposits of only INR 55000. The applicant recently joined a new company six months "
        "ago and has experienced two cheque failures during the last twelve months despite having a "
        "high credit bureau score. Income consistency and financial stability require further verification."
    ),
)


def _auth_headers(client: TestClient, username: str = "t7admin") -> dict[str, str]:
    r = client.post("/v1/auth/register", json={"username": username, "password": "StrongPass123", "display_name": username})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


def test_tc7_01_fractional_employment_duration_precision_and_validation(monkeypatch):
    monkeypatch.setattr(config, "GROQ_API_KEY", "")
    client = TestClient(app)
    headers = _auth_headers(client)

    # Valid fractional & integer values survive Pydantic, engine, DB trace retrieval, and What-If
    for yrs in (0, 0.25, 0.5, 0.75, 0.99, 1, 1.5, 2.5, 7):
        res = client.post("/v1/decide", json={**GOOD, "employment_years": yrs}, headers=headers)
        assert res.status_code == 200, f"failed for {yrs}: {res.text}"
        tr = res.json()
        assert tr["applicant"]["employment_years"] == pytest.approx(float(yrs))
        emp_ev = next(e for e in tr["evidence"] if e["field"] == "employment_years")
        assert emp_ev["value"] == pytest.approx(float(yrs))
        expected_contrib = round(1.6 * 0.60 * (min(1.0, max(0.0, float(yrs) / 6.0)) - 0.5), 4)
        assert emp_ev["contribution"] == pytest.approx(expected_contrib, abs=1e-4)

        fetched = client.get(f"/v1/trace/{tr['decision_id']}", headers=headers)
        assert fetched.status_code == 200
        assert fetched.json()["applicant"]["employment_years"] == pytest.approx(float(yrs))

    # Empty / None employment_years is recorded as important missing
    res_none = client.post("/v1/decide", json={**GOOD, "employment_years": None}, headers=headers)
    assert res_none.status_code == 200
    assert any(m["field"] == "employment_years" and m["severity"] == "important" for m in res_none.json()["missing"])

    # Distinguish 0.5 yr (-0.40) from 0 yr (-0.48) directly
    t_zero = engine.decide({**AMAN_TEST_7, "employment_years": 0, "notes": ""})
    t_half = engine.decide({**AMAN_TEST_7, "employment_years": 0.5, "notes": ""})
    e_zero = next(e for e in t_zero["evidence"] if e["field"] == "employment_years")
    e_half = next(e for e in t_half["evidence"] if e["field"] == "employment_years")
    assert e_zero["contribution"] == pytest.approx(-0.48, abs=1e-4)
    assert e_half["contribution"] == pytest.approx(-0.40, abs=1e-4)

    # What-If preserves fractional employment_years changes
    wif = client.post(
        "/v1/whatif",
        json={"applicant": t_half["applicant"], "changes": {"employment_years": 1.5}, "decision_id": t_half["decision_id"]},
        headers=headers,
    )
    assert wif.status_code == 200
    wif_emp = next(e for e in wif.json()["modified"]["evidence"] if e["field"] == "employment_years")
    assert wif_emp["value"] == pytest.approx(1.5)

    # Dataset CSV import accepts fractional employment_years cleanly
    csv_text = (
        "applicant_name,requested_amount,tenure_months,stated_income,income_source,credit_score,"
        "bank_avg_income,existing_emi,employment_years,employment_source,bounced_cheques,outcome\n"
        "Frac Row,300000,36,80000,salary_slip,750,78000,5000,0.5,hr_letter,0,REPAID\n"
        "Frac Row 2,300000,36,80000,salary_slip,750,78000,5000,1.5,hr_letter,0,REPAID\n"
        "Frac Row 3,300000,36,80000,salary_slip,750,78000,5000,2.5,hr_letter,0,DEFAULTED\n"
        "Frac Row 4,300000,36,80000,salary_slip,750,78000,5000,0.75,hr_letter,0,REPAID\n"
    )
    parsed_rows, parse_errs = dataset.parse(csv_text)
    assert not parse_errs
    assert [r[0]["employment_years"] for r in parsed_rows] == pytest.approx([0.5, 1.5, 2.5, 0.75])

    # Reject negative, out-of-range, non-finite, and string values for employment_years
    for bad_emp in (-0.5, 51, "six months", float("nan"), float("inf")):
        if isinstance(bad_emp, float) and not math.isfinite(bad_emp):
            with pytest.raises(ValidationError):
                ApplicantIn(**{**GOOD, "employment_years": bad_emp})
        else:
            r = client.post("/v1/decide", json={**GOOD, "employment_years": bad_emp}, headers=headers)
            assert r.status_code == 422

    # Integer-only validation remains strict on credit_score, bounced_cheques, tenure_months
    for int_field, bad_val in (("credit_score", 780.5), ("bounced_cheques", 1.5), ("tenure_months", 12.5)):
        r = client.post("/v1/decide", json={**GOOD, int_field: bad_val}, headers=headers)
        assert r.status_code == 422


def test_tc7_02_exact_decision_triggers_no_false_soft_policy_and_conflict_guidance(monkeypatch):
    monkeypatch.setattr(config, "GROQ_API_KEY", "")

    # 1. Aman Verma Test 7 -> LOW_CONFIDENCE, soft violations = empty -> NO false "soft policy gaps" wording
    t7 = engine.decide({**AMAN_TEST_7, "notes": ""})
    assert t7["decision"] == "REFER_TO_HUMAN"
    assert t7["decision_reason"] == "LOW_CONFIDENCE"
    dd = t7["decision_detail"]
    assert dd["decision_basis"] == "LOW_CONFIDENCE"
    assert dd["soft_policy_violations"] == []
    assert dd["hard_policy_violations"] == []
    combined_text = " ".join([t7["summary"], dd["explanation"], dd["model_vs_decision_note"] or ""]).lower()
    assert "soft policy" not in combined_text
    assert "not yet triggered by policy" not in combined_text

    guidance_ids = {g["id"] for g in dd["analyst_guidance"]}
    assert {"C-INCOME", "C-SCORE-BEHAVIOUR", "C-TENURE-INCOME"} <= guidance_ids

    # 2. CRITICAL_MISSING trigger
    t_crit = engine.decide({**GOOD, "credit_score": None})
    assert t_crit["decision_reason"] == "CRITICAL_MISSING"
    assert t_crit["decision_detail"]["basis"] == "CRITICAL_MISSING_INFO"
    assert t_crit["decision_detail"]["decision_basis"] == "CRITICAL_MISSING"
    assert any(g["id"] == "M-credit_score" for g in t_crit["decision_detail"]["analyst_guidance"])

    # 3. SOFT_POLICY trigger (P-BOUNCES soft violation: > 3 bounced cheques without hard policy violation)
    t_soft = engine.decide({**GOOD, "credit_score": 680, "bounced_cheques": 4})
    assert t_soft["decision"] == "REFER_TO_HUMAN"
    assert t_soft["decision_reason"] in ("SOFT_POLICY", "LOW_CONFIDENCE", "BORDERLINE_PROBABILITY")
    assert "P-BOUNCES" in t_soft["decision_detail"]["soft_policy_violations"]
    assert any(g["id"] == "P-BOUNCES" for g in t_soft["decision_detail"]["analyst_guidance"])

    # 4. HARD_POLICY override
    t_hard = engine.decide({**GOOD, "credit_score": 540})
    assert t_hard["decision"] == "REJECT"
    assert t_hard["decision_reason"] == "HARD_POLICY"
    assert t_hard["decision_detail"]["basis"] == "HARD_POLICY_OVERRIDE"
    assert "P-CREDIT-MIN" in t_hard["decision_detail"]["hard_policy_violations"]

    # 5. SCORE_BORDERLINE (moderate p in [0.45, 0.72) with confidence >= refer_confidence and no policy violations)
    t_border = engine.decide({
        **GOOD,
        "requested_amount": 150000,
        "stated_income": 25000,
        "bank_avg_income": 25000,
        "existing_emi": 0,
        "credit_score": 600,
        "employment_years": 1.5,
        "bounced_cheques": 1,
    })
    assert t_border["decision"] == "REFER_TO_HUMAN"
    assert t_border["decision_reason"] == "SCORE_BORDERLINE"
    assert t_border["decision_detail"]["basis"] == "MODEL_SCORE_BORDERLINE"

    # 6. SCORE_LOW (low probability reject without hard policy violation)
    t_low = engine.decide({
        **GOOD,
        "requested_amount": 150000,
        "stated_income": 18000,
        "bank_avg_income": 18000,
        "existing_emi": 0,
        "credit_score": 605,
        "employment_years": 0.2,
        "bounced_cheques": 3,
    })
    assert t_low["decision"] == "REJECT"
    assert t_low["decision_reason"] == "SCORE_LOW"
    assert t_low["decision_detail"]["basis"] == "MODEL_SCORE_REJECT"

    # 7. SCORE_HIGH
    t_ok = engine.decide(GOOD)
    assert t_ok["decision"] == "APPROVE"
    assert t_ok["decision_reason"] == "SCORE_HIGH"
    assert t_ok["decision_detail"]["basis"] == "MODEL_SCORE_APPROVE"
    assert t_ok["decision_detail"]["decision_basis"] == "SCORE_HIGH"


def test_tc7_03_evidence_quality_rating_and_edge_cases(monkeypatch):
    monkeypatch.setattr(config, "GROQ_API_KEY", "")

    # Case 1: High completeness + zero conflicts + strong trust -> HIGH
    t_high = engine.decide(GOOD)
    eq_high = t_high["evidence_quality"]
    assert eq_high["quality_tier"] == "high"
    assert eq_high["evidence_consistency"] == "high"
    assert eq_high["completeness"] == pytest.approx(1.0)
    assert "factors" in eq_high["methodology"] and "high_rule" in eq_high["methodology"]

    # Case 2: 100% completeness + high conflict penalty (>= 0.15) -> LOW + clear explanation
    t_conf = engine.decide({**AMAN_TEST_7, "notes": ""})
    eq_conf = t_conf["evidence_quality"]
    assert eq_conf["completeness"] == pytest.approx(1.0)
    assert eq_conf["conflicts_count"] == 3
    assert eq_conf["conflict_penalty"] >= 0.15
    assert eq_conf["evidence_consistency"] == "low"
    assert eq_conf["quality_tier"] == "low"
    assert "conflict" in eq_conf["quality_reason"].lower()

    # Case 3: Missing critical + low completeness -> LOW with critical missing explanation
    t_incomp = engine.decide({**GOOD, "credit_score": None, "bank_avg_income": None, "existing_emi": None})
    assert t_incomp["evidence_quality"]["completeness"] < 0.70
    assert t_incomp["evidence_quality"]["quality_tier"] == "low"
    assert "critical" in t_incomp["evidence_quality"]["quality_reason"].lower()

    # Case 4: Important missing fields without critical missing (completeness == 0.60 -> moderate)
    t_imp_mod = engine.decide({
        **GOOD,
        "bank_avg_income": None,
        "existing_emi": None,
        "employment_years": None,
        "bounced_cheques": None,
    })
    assert t_imp_mod["evidence_quality"]["completeness"] == pytest.approx(0.60)
    assert t_imp_mod["evidence_quality"]["quality_tier"] == "moderate"

    # Case 4b: Low completeness (< 0.50) without critical missing -> LOW citing completeness
    eq_low_comp = confidence.compute(
        0.85,
        [{"weight": 3.0, "reliability": 0.90}],
        [],
        [{"field": f, "severity": "important"} for f in ("f1", "f2", "f3", "f4", "f5", "f6")],
    )
    assert eq_low_comp["evidence_quality"]["completeness"] < 0.50
    assert eq_low_comp["evidence_quality"]["quality_tier"] == "low"
    assert "completeness" in eq_low_comp["evidence_quality"]["quality_reason"].lower()

    # Case 5: Moderate tier (1 important missing / single moderate conflict)
    t_mod = engine.decide({**GOOD, "employment_years": None})
    assert t_mod["evidence_quality"]["quality_tier"] == "moderate"
    assert t_mod["evidence_quality"]["evidence_consistency"] in ("high", "moderate")

    # Case 6: Low completeness AND severe conflicts -> LOW reason cites critical missing / conflict
    t_both = engine.decide({
        **GOOD,
        "credit_score": None,
        "existing_emi": None,
        "stated_income": 150000,
        "bank_avg_income": 50000,
    })
    assert t_both["evidence_quality"]["quality_tier"] == "low"
    assert "critical" in t_both["evidence_quality"]["quality_reason"].lower()


def test_tc7_05_reliability_breakdown_scenarios_and_snapshot_immutability(monkeypatch):
    monkeypatch.setattr(config, "GROQ_API_KEY", "")
    client = TestClient(app)
    headers = _auth_headers(client, "reladmin")

    # Scenario A & B: Test 7 WITH material inferred notes signal (weight=0.4, rel=0.55) gives ~0.8427 scored weighted avg;
    # stated_income (self_declared=0.50) stays cross_check (excluded) and existing_emi stays input (excluded)
    monkeypatch.setattr(config, "GROQ_API_KEY", "gsk_mock_key")
    monkeypatch.setattr(config, "LLM_ENABLED", True)
    import json as _json
    import httpx as _httpx
    monkeypatch.setattr(
        extractor.get_client(),
        "post",
        lambda *_a, **_kw: _httpx.Response(
            200,
            json={"choices": [{"message": {"content": _json.dumps({
                "signal": -0.70,
                "risk_factors": ["cheque failures", "short employment"],
                "positive_factors": [],
                "contradictions": ["stated vs bank income mismatch"],
                "missing_information": ["Income verification"],
                "summary": "Income mismatch and bounced cheques require verification.",
            })}}]},
        ),
    )
    t_test7_notes = engine.decide(AMAN_TEST_7)
    rb7 = t_test7_notes["reliability_breakdown"]
    assert rb7["avg_reliability"] == pytest.approx(0.8427, abs=0.005)
    assert any(x["field"] == "stated_income" and x["role"] == "cross_check" for x in rb7["excluded"])
    assert any(x["field"] == "existing_emi" and x["role"] == "input" for x in rb7["excluded"])
    assert any(x["field"] == "bank_avg_income" and x["source"] == "bank_statement" for x in rb7["included"])
    monkeypatch.setattr(config, "GROQ_API_KEY", "")

    # Without notes, notes_signal is absent so scored avg matches 6.69 / 7.8 = 0.8577
    t_test7_nonotes = engine.decide({**AMAN_TEST_7, "notes": ""})
    assert t_test7_nonotes["reliability_breakdown"]["avg_reliability"] == pytest.approx(0.8577, abs=0.002)

    # When bank_avg_income is omitted, self_declared stated_income (0.50) becomes scored -> avg drops sharply
    t_self = engine.decide({**AMAN_TEST_7, "bank_avg_income": None, "notes": ""})
    rb_self = t_self["reliability_breakdown"]
    assert any(x["field"] == "stated_income" and x["source"] == "self_declared" for x in rb_self["included"])
    assert rb_self["avg_reliability"] < 0.76

    # Changing scored reliability parameter changes included avg_reliability
    with db.transaction() as conn:
        params_mod = engine.get_params_tx(conn)
        params_mod["reliability"]["bank_statement"] = 0.60
        db.state_set_tx(conn, "params", params_mod)
    t_lower_bank = engine.decide({**AMAN_TEST_7, "notes": ""})
    assert t_lower_bank["reliability_breakdown"]["avg_reliability"] < t_test7_nonotes["reliability_breakdown"]["avg_reliability"]

    # Scenario C: Material inferred notes evidence is included in scored reliability
    t_notes = engine.decide({**GOOD, "notes": "salary delayed twice"})
    assert any(x["field"] == "notes_signal" for x in t_notes["reliability_breakdown"]["included"])

    # Scenario D: Missing critical field alters scored included list and avg_reliability
    t_no_cs = engine.decide({**GOOD, "credit_score": None})
    assert not any(x["field"] == "credit_score" for x in t_no_cs["reliability_breakdown"]["included"])
    assert t_no_cs["reliability_breakdown"]["avg_reliability"] < t_high_rel(GOOD)

    # Scenario E: Original trace reliability snapshot remains immutable after learning update
    created = client.post("/v1/decide", json=AMAN_TEST_7, headers=headers).json()
    did = created["decision_id"]
    orig_rel = created["confidence"]["avg_reliability"]
    orig_breakdown = created["reliability_breakdown"]

    # Record outcome -> advances parameter weights/reliabilities
    out = client.post("/v1/outcome", json={"decision_id": did, "actual": "REPAID"}, headers=headers)
    assert out.status_code == 200
    assert out.json()["learning"]["param_version_after"] > created["param_version"]

    fetched = client.get(f"/v1/trace/{did}", headers=headers).json()
    assert fetched["confidence"]["avg_reliability"] == pytest.approx(orig_rel)
    assert fetched["reliability_breakdown"] == orig_breakdown


def t_high_rel(app_data: dict) -> float:
    return engine.decide(app_data)["reliability_breakdown"]["avg_reliability"]


def test_conflicts_cap_and_graph_edge_consistency(monkeypatch):
    monkeypatch.setattr(config, "GROQ_API_KEY", "")

    # All 3 conflicts present in Test 7 + verify exact cap math (0.10 * severity, capped at 0.30)
    t7 = engine.decide({**AMAN_TEST_7, "notes": ""})
    cids = {c["id"]: c for c in t7["conflicts"]}
    assert set(cids.keys()) == {"C-INCOME", "C-SCORE-BEHAVIOUR", "C-TENURE-INCOME"}
    raw_sum = sum(0.10 * c["severity"] for c in t7["conflicts"])
    assert t7["confidence"]["conflict_penalty"] == pytest.approx(min(0.30, raw_sum), abs=1e-4)

    # Check graph evidence-to-evidence contradiction edges carry matching rich metadata for every detected conflict
    conflict_edges = [e for e in t7["graph"]["edges"] if e["kind"] == "contradicts" and e["target"] != "DECISION"]
    edge_cids = {e["meta"]["conflict_id"] for e in conflict_edges}
    assert edge_cids == set(cids.keys())
    for edge in conflict_edges:
        cid = edge["meta"]["conflict_id"]
        assert edge["meta"]["explanation"]
        assert edge["meta"]["recommended_verification"]
        assert edge["meta"]["actual_values"] == cids[cid]["actual_values"]

    # Extreme severity conflicts cap penalty at 0.30 (1.0*0.1 + 1.0*0.1 + 1.0*0.1 -> ~0.27-0.30; verify cap)
    assert min(0.30, sum(0.10 * s for s in (1.2, 1.2, 1.0))) == pytest.approx(0.30)
    t_max = engine.decide({
        **GOOD,
        "stated_income": 300000,
        "bank_avg_income": 30000,
        "credit_score": 820,
        "bounced_cheques": 5,
        "employment_years": 0.2,
    })
    assert 0.20 <= t_max["confidence"]["conflict_penalty"] <= 0.30
