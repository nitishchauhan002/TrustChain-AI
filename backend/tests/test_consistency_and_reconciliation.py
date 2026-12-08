import json
import math
import httpx
from app import config, engine, extractor
from tests.test_core import GOOD


RAHUL_TEST_6 = dict(
    applicant_name="Rahul Sharma",
    requested_amount=300000,
    tenure_months=36,
    stated_income=85000,
    income_source="salary_slip",
    credit_score=780,
    bank_avg_income=83000,
    existing_emi=5000,
    employment_years=7,
    employment_source="hr_letter",
    bounced_cheques=0,
    notes="Stable employment with regular salary deposits and no recent financial difficulties.",
)


def _groq_mock(payload: dict) -> httpx.Response:
    return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(payload)}}]})


def test_reconciliation_separates_structured_missing_from_note_verification_suggestions(monkeypatch):
    monkeypatch.setattr(config, "GROQ_API_KEY", "gsk_mock_reconcile_key_1234")
    monkeypatch.setattr(config, "LLM_ENABLED", True)

    monkeypatch.setattr(
        extractor.get_client(),
        "post",
        lambda *_a, **_kw: _groq_mock({
            "signal": 0.70,
            "risk_factors": [],
            "positive_factors": ["stable employment", "regular salary deposits", "no recent financial difficulties"],
            "contradictions": [],
            "missing_information": [
                "Income verification",
                "Employment verification",
                "Detailed credit history",
                "Collateral appraisal report",
            ],
            "summary": "Applicant demonstrates stable employment and regular salary deposits.",
        }),
    )

    tr = engine.decide(RAHUL_TEST_6)
    assert tr["decision"] == "APPROVE"
    assert tr["missing"] == []
    assert tr["confidence"]["missing_penalty"] == 0.0

    rec = tr["information_reconciliation"]
    assert rec["structured_missing_information"] == []
    assert len(rec["note_level_information_gaps"]) == 4

    # Income, employment, and credit ARE supplied in structured inputs -> never penalized, labeled verification suggestions
    statuses = {g["field"]: g["status"] for g in rec["note_level_information_gaps"]}
    assert statuses["income_verification"] == "supplied_not_independently_verified"
    assert statuses["employment_verification"] == "supplied_not_independently_verified"
    assert statuses["credit_history_review"] == "supplied_not_independently_verified"
    assert statuses["general_supporting_review"] == "unrecognized"

    # Original Groq extraction output remains intact for auditability
    assert len(tr["notes_analysis"]["missing_information"]) == 4
    assert all(not s["affects_confidence"] and not s["required_for_current_decision"] for s in rec["additional_verification_suggestions"])

    # When structured credit_score IS actually missing, structured missing flags catch it cleanly without duplicating note penalty
    tr_miss = engine.decide({**RAHUL_TEST_6, "credit_score": None})
    assert any(m["field"] == "credit_score" and m["severity"] == "critical" for m in tr_miss["missing"])
    assert tr_miss["decision"] == "REFER_TO_HUMAN"
    # Critical missing penalty counted once (0.25) plus note verification items for supplied fields only
    assert math.isclose(tr_miss["confidence"]["missing_penalty"], 0.25, abs_tol=1e-4)
    assert not any(
        s["field"] == "credit_history_review" for s in tr_miss["information_reconciliation"]["additional_verification_suggestions"]
    )


def test_probability_complementarity_and_full_precision_preservation(monkeypatch):
    monkeypatch.setattr(config, "GROQ_API_KEY", "")
    tr = engine.decide(RAHUL_TEST_6)
    pred = tr["prediction"]
    assert math.isclose(pred["raw_repayment_probability"] + pred["raw_default_probability"], 1.0, rel_tol=0.0, abs_tol=1e-12)
    assert math.isclose(pred["repayment_probability"] + pred["default_probability"], 1.0, rel_tol=0.0, abs_tol=1e-4)
    assert 0.0 < pred["raw_repayment_probability"] < 1.0
    assert math.isfinite(pred["raw_repayment_probability"])


def test_confidence_transparency_and_summary_wording(monkeypatch):
    monkeypatch.setattr(config, "GROQ_API_KEY", "")
    tr = engine.decide(GOOD)
    assert tr["confidence"]["calibration_status"] == "Insufficient historical outcomes"
    assert tr["confidence"]["calibrated_confidence"] is None
    assert "not yet statistically calibrated" in tr["summary"].lower()

    # Policy rejection must explain policy override separately and never claim heuristic calibration
    tr_rej = engine.decide({**GOOD, "credit_score": 540})
    assert tr_rej["decision"] == "REJECT"
    assert "mandatory policy violation" in tr_rej["summary"].lower()
    assert tr_rej["confidence"]["prediction_confidence"] != tr_rej["confidence"]["decision_confidence"]
