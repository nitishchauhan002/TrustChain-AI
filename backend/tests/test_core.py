import sqlite3
import pytest
from fastapi.testclient import TestClient
from app import audit, config, db, engine, feedback, sim
from app.main import app

GOOD = dict(
    applicant_name="Asha",
    requested_amount=300000,
    tenure_months=36,
    stated_income=90000,
    income_source="salary_slip",
    credit_score=780,
    bank_avg_income=88000,
    existing_emi=2000,
    employment_years=5,
    employment_source="hr_letter",
    bounced_cheques=0,
)


def test_good_applicant_is_approved_with_full_trace():
    t = engine.decide(GOOD)
    assert t["decision"] == "APPROVE"
    for key in ["evidence", "conflicts", "missing", "policies", "reasoning", "graph", "confidence", "prediction", "params_used"]:
        assert key in t
    assert all(e["source"] and e["method"] in ("observed", "inferred") for e in t["evidence"])


def test_hard_policy_rejects_regardless_of_score():
    t = engine.decide({**GOOD, "credit_score": 550})
    assert t["decision"] == "REJECT" and t["decision_reason"] == "HARD_POLICY"
    assert any(p["id"] == "P-CREDIT-MIN" and p["status"] == "violated" for p in t["policies"])


def test_missing_critical_information_refers_to_human():
    t = engine.decide({**GOOD, "credit_score": None})
    assert t["decision"] == "REFER_TO_HUMAN" and t["decision_reason"] == "CRITICAL_MISSING"
    assert any(m["field"] == "credit_score" for m in t["missing"])


def test_conflicts_detected_and_lower_confidence():
    clean = engine.decide(GOOD)
    bad = engine.decide({**GOOD, "stated_income": 150000, "bank_avg_income": 60000, "bounced_cheques": 3})
    ids = {c["id"] for c in bad["conflicts"]}
    assert {"C-INCOME", "C-SCORE-BEHAVIOUR"} <= ids
    assert bad["confidence"]["raw"] < clean["confidence"]["raw"]


def test_inferred_evidence_is_tagged_not_observed():
    t = engine.decide({**GOOD, "notes": "salary delayed twice, recently changed job"})
    e = next(x for x in t["evidence"] if x["field"] == "notes_signal")
    assert e["method"] == "inferred" and e["value"] < 0


def test_ledger_chain_verifies_and_detects_tampering():
    for _ in range(3):
        engine.decide(GOOD)
    assert audit.verify()["valid"]
    with sqlite3.connect(config.DB_PATH) as c:
        c.execute("UPDATE ledger SET payload = replace(payload, 'APPROVE', 'REJECT') WHERE seq = 2")
    v = audit.verify()
    assert not v["valid"] and v["broken_at"] == 2


def test_outcome_updates_model_and_attributes_error():
    t = engine.decide({**GOOD, "bounced_cheques": 1})
    before = engine.get_params()
    r = feedback.record(t["decision_id"], "DEFAULTED")
    after = engine.get_params()
    assert after["version"] == before["version"] + 1
    assert after["bias"] < before["bias"]
    assert r["attribution"]["correct"] is False and r["attribution"]["error_type"] != "none"
    assert r["attribution"]["blame"][0]["blame"] > 0
    with pytest.raises(ValueError):
        feedback.record(t["decision_id"], "REPAID")
    assert audit.verify()["valid"]


def test_learning_discovers_hidden_truth():
    s = sim.run(300, 7, True)
    p = engine.get_params()
    assert p["weights"]["banking"] > config.INITIAL_PARAMS["weights"]["banking"]
    assert p["weights"]["employment"] < config.INITIAL_PARAMS["weights"]["employment"]
    assert s["brier_adaptive_last_half"] < s["brier_frozen_last_half"]


def test_api_end_to_end():
    c = TestClient(app)
    assert c.post("/v1/decide", json=GOOD).status_code == 401
    reg = c.post("/v1/auth/register", json={"username": "admin1", "password": "Password123", "display_name": "Admin One"})
    assert reg.status_code == 200
    headers = {"Authorization": f"Bearer {reg.json()['token']}"}

    r = c.post("/v1/decide", json=GOOD, headers=headers)
    assert r.status_code == 200
    did = r.json()["decision_id"]
    assert c.post("/v1/outcome", json={"decision_id": did, "actual": "REPAID"}, headers=headers).status_code == 200
    assert c.post("/v1/outcome", json={"decision_id": did, "actual": "REPAID"}, headers=headers).status_code == 409
    assert c.post("/v1/outcome", json={"decision_id": "nope", "actual": "REPAID"}, headers=headers).status_code == 404
    assert c.get(f"/v1/trace/{did}", headers=headers).json()["outcome"]["actual"] == "REPAID"
    assert c.get("/v1/audit/verify", headers=headers).json()["valid"] is True
    assert c.post("/v1/decide", json={**GOOD, "credit_score": 5}, headers=headers).status_code == 422
    assert c.get("/v1/metrics", headers=headers).json()["outcomes"] == 1
