from concurrent.futures import ThreadPoolExecutor
import math
import time
from fastapi.testclient import TestClient
from app import audit, auth, config, dataset, engine, extractor, feedback
from app.main import app
from tests.test_core import GOOD


def _register_and_headers(c: TestClient, username: str, password: str = "StrongPass123"):
    r = c.post("/v1/auth/register", json={"username": username, "password": password, "display_name": username})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}, r.json()["user"]


def test_auth_registration_roles_lockout_and_cookies():
    c = TestClient(app)
    # First user becomes admin; second becomes analyst
    h_admin, u_admin = _register_and_headers(c, "firstadmin")
    assert u_admin["role"] == "admin"
    h_analyst, u_analyst = _register_and_headers(c, "analyst1")
    assert u_analyst["role"] == "analyst"

    # Duplicate registration returns 409
    dup = c.post("/v1/auth/register", json={"username": "analyst1", "password": "StrongPass123"})
    assert dup.status_code == 409

    # Analyst cannot call admin routes
    assert c.get("/v1/dataset/sample", headers=h_analyst).status_code == 403
    assert c.post("/v1/simulate", json={"n": 25}, headers=h_analyst).status_code == 403
    assert c.post("/v1/reset", json={"confirm": True}, headers=h_analyst).status_code == 403

    # Admin can access sample dataset
    assert c.get("/v1/dataset/sample", headers=h_admin).status_code == 200

    # Expired token fails
    expired = auth.make_token("analyst1")
    # Forge an expired claim by shifting time
    orig_time = time.time
    try:
        time.time = lambda: orig_time() + config.TOKEN_TTL + 60
        assert auth.parse_token(expired) is None
    finally:
        time.time = orig_time

    # Failed login brute-force protection
    for _ in range(auth.MAX_FAILS):
        r = c.post("/v1/auth/login", json={"username": "analyst1", "password": "WrongPassword9"})
        assert r.status_code == 401
    locked = c.post("/v1/auth/login", json={"username": "analyst1", "password": "StrongPass123"})
    assert locked.status_code == 429

    # Cookie + CSRF check for browser sessions
    c2 = TestClient(app)
    login_r = c2.post("/v1/auth/login", json={"username": "firstadmin", "password": "StrongPass123"})
    assert login_r.status_code == 200
    assert "tc_session" in login_r.cookies and "tc_csrf" in login_r.cookies
    # Mutating request with cookie ONLY (no X-CSRF-Token) must fail 403
    no_csrf = c2.post("/v1/decide", json=GOOD)
    assert no_csrf.status_code == 403
    # With matching X-CSRF-Token it succeeds
    with_csrf = c2.post("/v1/decide", json=GOOD, headers={"X-CSRF-Token": login_r.cookies["tc_csrf"]})
    assert with_csrf.status_code == 200
    # Logout clears cookies
    out_r = c2.post("/v1/auth/logout", headers={"X-CSRF-Token": login_r.cookies["tc_csrf"]})
    assert out_r.status_code == 200


def test_validation_zero_income_emi_and_math_reconstruction():
    c = TestClient(app)
    h, _ = _register_and_headers(c, "mathadmin")

    # Invalid inputs rejected cleanly
    assert c.post("/v1/decide", json={**GOOD, "applicant_name": "   "}, headers=h).status_code == 422
    assert c.post("/v1/decide", json={**GOOD, "requested_amount": 0}, headers=h).status_code == 422
    assert c.post("/v1/decide", json={**GOOD, "tenure_months": 2}, headers=h).status_code == 422
    assert c.post("/v1/decide", json={**GOOD, "stated_income": -5}, headers=h).status_code == 422
    assert c.post("/v1/decide", json={**GOOD, "income_source": "magic"}, headers=h).status_code == 422

    # Zero income must not crash and must trigger P-INCOME-MIN + C-INCOME
    zero_t = engine.decide({**GOOD, "stated_income": 50000, "bank_avg_income": 0})
    assert zero_t["decision"] == "REJECT"
    assert any(p["id"] == "P-INCOME-MIN" and p["status"] == "violated" for p in zero_t["policies"])
    assert any(cf["id"] == "C-INCOME" for cf in zero_t["conflicts"])

    # EMI math check (12% p.a. -> 1% monthly)
    monthly = engine.emi(100000, 12, 0.12)
    expected = 100000 * 0.01 * (1.01 ** 12) / ((1.01 ** 12) - 1)
    assert math.isclose(monthly, expected, rel_tol=1e-9)

    # Evidence reconstruction matches logit and p_repay
    t = engine.decide(GOOD)
    reconstructed_z = t["params_used"]["bias"] + sum(e["contribution"] for e in t["evidence"] if e["role"] == "scored")
    assert abs(reconstructed_z - t["prediction"]["logit"]) < 0.002
    assert abs(engine.sigmoid(reconstructed_z) - t["prediction"]["p_repay"]) < 0.001


def test_soft_policy_boundary_and_tenure_conflict():
    # Good credit & income, but loan multiple > 60x -> SOFT_POLICY referral
    t = engine.decide({**GOOD, "requested_amount": 5500000, "tenure_months": 360, "stated_income": 80000, "bank_avg_income": 80000})
    # Check EMI ratio <= 0.5 vs loan multiple > 60
    assert any(p["id"] == "P-LOAN-MULTIPLE" and p["status"] == "violated" for p in t["policies"])
    assert t["decision"] in ("REFER_TO_HUMAN", "REJECT")

    # C-TENURE-INCOME conflict
    t2 = engine.decide({**GOOD, "employment_years": 0.4, "stated_income": 120000, "bank_avg_income": 120000})
    assert any(cf["id"] == "C-TENURE-INCOME" for cf in t2["conflicts"])


def test_whatif_dry_run_isolation_and_snapshot_preservation():
    c = TestClient(app)
    h, _ = _register_and_headers(c, "whatifuser")

    orig = c.post("/v1/decide", json=GOOD, headers=h).json()
    before_ledger = audit.verify()["length"]
    before_params = engine.get_params()

    # Mutate live model by recording an outcome on another decision
    other = c.post("/v1/decide", json={**GOOD, "bounced_cheques": 2}, headers=h).json()
    c.post("/v1/outcome", json={"decision_id": other["decision_id"], "actual": "DEFAULTED"}, headers=h)
    after_learn_ledger = audit.verify()["length"]
    after_learn_params = engine.get_params()
    assert after_learn_params["version"] > before_params["version"]

    # Run whatif referencing original decision_id
    wif = c.post(
        "/v1/whatif",
        json={"applicant": GOOD, "changes": {"credit_score": 550}, "decision_id": orig["decision_id"]},
        headers=h,
    )
    assert wif.status_code == 200
    body = wif.json()
    assert body["params_source"] == "original_snapshot"
    assert body["base"]["decision"] == "APPROVE"
    assert body["modified"]["decision"] == "REJECT"
    assert body["base"]["param_version"] == orig["param_version"]

    # Ledger and params must be completely untouched by whatif
    assert audit.verify()["length"] == after_learn_ledger
    assert engine.get_params() == after_learn_params
    assert before_ledger < after_learn_ledger


def test_referred_outcome_late_outcome_and_immutability():
    # Referred decision outcome (previously crashed with UnboundLocalError!)
    referred = engine.decide({**GOOD, "credit_score": None})
    assert referred["decision"] == "REFER_TO_HUMAN"
    res = feedback.record(referred["decision_id"], "LATE", actor="tester")
    assert res["correct"] is None
    assert res["attribution"]["error_type"] == "referred"
    assert math.isclose(res["actual_value"], 0.3)

    # Historical trace stays unchanged after model learns
    c = TestClient(app)
    h, _ = _register_and_headers(c, "histuser")
    t1 = c.post("/v1/decide", json=GOOD, headers=h).json()
    t1_params_before = t1["params_used"]
    c.post("/v1/outcome", json={"decision_id": t1["decision_id"], "actual": "DEFAULTED"}, headers=h)
    fetched = c.get(f"/v1/trace/{t1['decision_id']}", headers=h).json()
    assert fetched["params_used"] == t1_params_before
    assert fetched["outcome"]["attribution"]["counterfactual"]["reconstructed_from_snapshot"] is True


def test_concurrent_outcomes_record_exactly_once():
    t = engine.decide(GOOD)
    before_ver = engine.get_params()["version"]

    def submit():
        try:
            feedback.record(t["decision_id"], "REPAID", actor="concurrent")
            return "ok"
        except ValueError:
            return "dup"

    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(lambda _: submit(), range(6)))

    assert results.count("ok") == 1
    assert results.count("dup") == 5
    assert engine.get_params()["version"] == before_ver + 1
    assert audit.verify()["valid"] is True


def test_dataset_validation_single_class_and_empty_db():
    c = TestClient(app)
    h, _ = _register_and_headers(c, "dataadmin")

    # Empty DB checks
    m = c.get("/v1/metrics", headers=h).json()
    assert m["decisions"] == 0 and m["outcomes"] == 0 and m["brier"] is None
    assert c.get("/v1/decisions", headers=h).json() == []
    assert c.get("/v1/audit/ledger", headers=h).json() == []

    # Single-class CSV (all REPAID) with 1 bad line -> AUC is None, no crash, holdout untouched
    header = "applicant_name,requested_amount,tenure_months,stated_income,credit_score,outcome\n"
    good_rows = "".join(f"A{i},200000,36,80000,750,REPAID\n" for i in range(25))
    bad_row = "Bad,notanumber,36,80000,750,REPAID\n"
    rep = dataset.run(header + good_rows + bad_row, holdout=0.2, reset=True, seed=42, actor="dataadmin")
    assert rep["rows_total"] == 25
    assert rep["rows_skipped"] == 1
    assert rep["learned_from"] == 20 and rep["held_out"] == 5
    assert rep["evaluation"]["learned"]["auc"] is None
    # Ledger only has the 20 training decisions + 20 training outcomes = 40 blocks (holdout never added!)
    assert audit.verify()["length"] == 40


def test_llm_fallback_on_failure(monkeypatch):
    monkeypatch.setattr(extractor.config, "GROQ_API_KEY", "gsk_fake_test_key_123456")
    monkeypatch.setattr(extractor.config, "LLM_ENABLED", True)
    monkeypatch.setattr(extractor.config, "LLM_MAX_RETRIES", 0)

    def boom(*_args, **_kwargs):
        raise extractor.httpx.ConnectError("network disabled")

    monkeypatch.setattr(extractor.get_client(), "post", boom)
    res = extractor.extract("Applicant has salary delayed and collateral")
    assert res is not None and res["method"] == "keyword_rules" and res["fallback_used"] is True and len(res["signals"]) == 2
