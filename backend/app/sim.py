"""Synthetic portfolio with a hidden ground truth the model does NOT know:
  * bounced cheques matter far more than the model initially believes
  * HR-letter employment claims are often inflated and employment barely matters
Feeding outcomes lets TrustChain discover this. A frozen copy of the starting model is scored on the
same cases so the improvement is measurable."""
import random
from . import config, db, engine, feedback

WIN = 25


def make_case(rng: random.Random):
    income = round(rng.uniform(20000, 150000), -2)
    credit = int(max(400, min(850, rng.gauss(690, 70))))
    emp_true = rng.uniform(0, 10)
    inflated = rng.random() < 0.5
    emp_reported = round(emp_true + (rng.uniform(2, 5) if inflated else 0), 1)
    bounced = rng.choices([0, 1, 2, 3, 4], [0.5, 0.2, 0.15, 0.1, 0.05])[0]
    bank = round(income * rng.uniform(0.6, 1.1), -2) if rng.random() < 0.7 else None
    inp = {
        "applicant_name": f"Sim-{rng.randint(1000, 9999)}",
        "requested_amount": round(income * rng.uniform(6, 40), -3),
        "tenure_months": rng.choice([24, 36, 48, 60]),
        "stated_income": income,
        "income_source": rng.choice(["salary_slip", "self_declared"]),
        "credit_score": credit,
        "bank_avg_income": bank,
        "existing_emi": round(income * rng.uniform(0, 0.25), -2),
        "employment_years": emp_reported,
        "employment_source": "hr_letter" if rng.random() < 0.7 else "self_declared",
        "bounced_cheques": bounced,
        "notes": "",
    }
    true_income = min(income, bank) if bank else income * 0.9
    ratio = (engine.emi(inp["requested_amount"], inp["tenure_months"], 0.12) + inp["existing_emi"]) / true_income
    aff = engine.clip(1 - ratio / 0.6)
    z = 5 * ((credit - 300) / 600 - 0.6) + 2 * (aff - 0.5) - 1.1 * bounced + 1.8
    return inp, engine.sigmoid(z)


def run(n: int, seed: int, reset: bool, actor: str = "simulation") -> dict:
    if reset:
        db.wipe()
    rng = random.Random(seed)
    frozen = {**config.INITIAL_PARAMS}
    rows = []
    for _ in range(n):
        inp, true_p = make_case(rng)
        tr = engine.decide(inp, actor=actor, source_kind="simulation", allow_llm=False)
        ev0, _, _ = engine.build_evidence(inp, frozen, allow_llm=False)
        _, p_frozen = engine.score(ev0, frozen)
        actual = "REPAID" if rng.random() < true_p else "DEFAULTED"
        feedback.record(tr["decision_id"], actual, actor=actor)
        y = 1.0 if actual == "REPAID" else 0.0
        rows.append((tr["prediction"]["p_repay"], p_frozen, y))
    windows = []
    for i in range(0, n - WIN + 1, WIN):
        ch = rows[i:i + WIN]
        windows.append({
            "upto": i + WIN,
            "brier_adaptive": round(sum((a - y) ** 2 for a, _, y in ch) / WIN, 4),
            "brier_frozen": round(sum((f - y) ** 2 for _, f, y in ch) / WIN, 4),
            "acc_adaptive": round(sum((a >= 0.5) == (y >= 0.5) for a, _, y in ch) / WIN, 4),
            "acc_frozen": round(sum((f >= 0.5) == (y >= 0.5) for _, f, y in ch) / WIN, 4),
        })
    half = max(1, n // 2)
    tail = rows[half:]
    summary = {
        "n": n,
        "seed": seed,
        "windows": windows,
        "brier_frozen_last_half": round(sum((f - y) ** 2 for _, f, y in tail) / len(tail), 4),
        "brier_adaptive_last_half": round(sum((a - y) ** 2 for a, _, y in tail) / len(tail), 4),
    }
    db.state_set("last_sim", summary)
    return summary
