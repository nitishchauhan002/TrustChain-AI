import math
import pathlib
from fastapi.testclient import TestClient
from app import audit, confidence, config, dataset, db, engine, feedback, metrics
from app.main import app
from tests.test_core import GOOD


def test_prediction_separated_from_hard_policy_and_calib_isolated():
    # High income & no bounces -> p(repay) >= 0.5, yet credit_score=540 violates P-CREDIT-MIN
    tr = engine.decide({**GOOD, "credit_score": 540, "stated_income": 150000, "bank_avg_income": 150000})
    assert tr["schema_version"] == config.TRACE_SCHEMA_VERSION
    assert tr["prediction"]["repayment_probability"] == tr["prediction"]["p_repay"]
    assert math.isclose(
        tr["prediction"]["repayment_probability"] + tr["prediction"]["default_probability"],
        1.0,
        abs_tol=1e-3,
    )
    assert tr["prediction"]["predicted_outcome"] == "REPAID"
    assert tr["decision"] == "REJECT"
    assert tr["decision_detail"]["basis"] == "HARD_POLICY_OVERRIDE"
    assert tr["policy_evaluation"]["hard_violation"] is True
    assert tr["policy_evaluation"]["violated_policy"] == "P-CREDIT-MIN"
    assert tr["confidence"]["policy_override_applied"] is True
    assert tr["confidence"]["prediction_confidence"] < tr["confidence"]["decision_confidence"]

    # Recording REPAID on a hard policy override must NOT pollute calib_history or falsely blame features
    out = feedback.record(tr["decision_id"], "REPAID", actor="tester")
    assert out["calibration_recorded"] is False
    assert db.state_get("calib_history", []) == []
    assert out["attribution"]["prediction_correct"] is True
    assert out["attribution"]["error_type"] == "policy_override_mismatch"
    assert all(b["blame"] == 0.0 for b in out["attribution"]["blame"])


def test_calibration_cold_start_and_threshold_activation():
    tr0 = engine.decide(GOOD)
    assert tr0["confidence"]["calibration_info"]["calibrated_applied"] is False
    assert tr0["confidence"]["calibration_status"] == "Insufficient historical outcomes"
    assert tr0["confidence"]["calibrated_confidence"] is None

    # Record 8 eligible non-override decisions & outcomes so bin reaches MIN_BIN_SAMPLES
    for _ in range(confidence.MIN_BIN_SAMPLES):
        d = engine.decide(GOOD)
        feedback.record(d["decision_id"], "REPAID", actor="calibrator")

    hist = db.state_get("calib_history", [])
    assert len(hist) == confidence.MIN_BIN_SAMPLES
    tr_cal = engine.decide(GOOD)
    assert tr_cal["confidence"]["calibration_info"]["calibrated_applied"] is True
    assert tr_cal["confidence"]["calibrated_status"] if "calibrated_status" in tr_cal["confidence"] else True
    assert tr_cal["confidence"]["calibration_status"] == "Calibrated (smoothed bin shrinkage)"
    assert isinstance(tr_cal["confidence"]["calibrated_confidence"], float)


def test_delayed_feedback_and_enriched_counterfactual_and_zero_vs_missing():
    # Zero bounced_cheques and zero existing_emi are valid observed inputs, NOT missing!
    tr_zero = engine.decide({**GOOD, "bounced_cheques": 0, "existing_emi": 0})
    missing_fields = {m["field"] for m in tr_zero["missing"]}
    assert "bounced_cheques" not in missing_fields
    assert "existing_emi" not in missing_fields

    # Missing credit_score shows rich missing node & reduces_confidence edge in graph
    tr_miss = engine.decide({**GOOD, "credit_score": None})
    assert any(n["kind"] == "missing" and n["id"] == "M-credit_score" for n in tr_miss["graph"]["nodes"])
    assert any(e["kind"] == "reduces_confidence" and e["relation"] == "REDUCES_CONFIDENCE" for e in tr_miss["graph"]["edges"])

    # Conflicts enrich evidence associated_conflicts & recommended_verification
    tr_conf = engine.decide({**GOOD, "stated_income": 150000, "bank_avg_income": 60000, "bounced_cheques": 3})
    assert tr_conf["conflicts"][0]["recommended_verification"]
    ev_bank = next(e for e in tr_conf["evidence"] if e["id"] == "E-bank_avg_income")
    assert "C-INCOME" in ev_bank["associated_conflicts"]

    # Delayed outcome: create d_old at v0, evolve model with 5 other outcomes, then resolve d_old
    d_old = engine.decide({**GOOD, "bounced_cheques": 1})
    for _ in range(5):
        d_mid = engine.decide({**GOOD, "bounced_cheques": 2})
        feedback.record(d_mid["decision_id"], "DEFAULTED", actor="stream")

    out_delayed = feedback.record(d_old["decision_id"], "DEFAULTED", actor="late_arrival")
    assert out_delayed["learning"]["delayed_feedback"] is True
    assert out_delayed["learning"]["lr_scale"] < 1.0
    assert out_delayed["learning"]["param_version_before"] == 5
    cf = out_delayed["attribution"]["counterfactual"]
    assert cf is not None
    assert cf["original_probability"] == d_old["prediction"]["p_repay"]
    assert math.isclose(cf["counterfactual_probability"] - cf["original_probability"], cf["probability_change"], abs_tol=1e-3)
    assert cf["counterfactual_confidence"] is not None
    assert "hypothetical" in cf["hypothetical_disclaimer"].lower()


def test_sample_dataset_400_rows_and_multiseed_benchmark_and_source_separation():
    sample_path = pathlib.Path(__file__).resolve().parents[1] / "app" / "data" / "sample_loans.csv"
    csv_text = sample_path.read_text(encoding="utf-8")
    rows, _ = dataset.parse(csv_text)
    assert len(rows) == 400

    c = TestClient(app)
    reg = c.post("/v1/auth/register", json={"username": "benchadmin", "password": "Password123"})
    h = {"Authorization": f"Bearer {reg.json()['token']}"}

    # Add 1 live decision + outcome
    d_live = c.post("/v1/decide", json=GOOD, headers=h).json()
    c.post("/v1/outcome", json={"decision_id": d_live["decision_id"], "actual": "REPAID"}, headers=h)
    len_before = audit.verify()["length"]

    # Isolated multi-seed benchmark must NOT mutate ledger or model params
    b_res = c.post("/v1/dataset/benchmark", json={"csv": csv_text, "holdout": 0.2, "reset": False, "seed": 42}, headers=h)
    assert b_res.status_code == 200
    body = b_res.json()
    assert body["rows_total"] == 400
    assert body["seeds"] == [42, 7, 101]
    assert body["aggregate"]["learned"]["brier"]["mean"] < body["aggregate"]["frozen"]["brier"]["mean"]
    assert audit.verify()["length"] == len_before

    # Audit checkpoint endpoint works cleanly
    ck = c.get("/v1/audit/checkpoint", headers=h)
    assert ck.status_code == 200
    assert ck.json()["valid"] is True and ck.json()["length"] == len_before

    # Metrics by_source separates live from empty simulation/dataset_import
    m = metrics.compute()
    assert m["by_source"]["live"]["decisions"] == 1
    assert m["by_source"]["simulation"]["decisions"] == 0
    assert m["by_source"]["dataset_import"]["decisions"] == 0
