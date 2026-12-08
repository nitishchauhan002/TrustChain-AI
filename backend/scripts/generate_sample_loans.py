#!/usr/bin/env python3
"""Reproducible 400-row synthetic labelled loan dataset generator for TrustChain AI.

Hidden ground truth intentionally differs from TrustChain's initial weights:
  - Bounced cheques carry severe non-linear banking distress risk (especially when EMI ratio > 0.35).
  - HR-letter employment claims are often inflated (+2 to +5 yrs) and weakly predictive.
  - Large mismatch between stated_income and bank_avg_income carries hidden fraud/misstatement risk.
  - Missing fields and qualitative notes add realistic uncertainty and LATE (~8%) outcomes.

Usage:
  python backend/scripts/generate_sample_loans.py [--n 400] [--seed 2026]
"""
import argparse
import csv
import math
import pathlib
import random

COLS = [
    "applicant_name",
    "requested_amount",
    "tenure_months",
    "stated_income",
    "income_source",
    "credit_score",
    "bank_avg_income",
    "existing_emi",
    "employment_years",
    "employment_source",
    "bounced_cheques",
    "notes",
    "outcome",
]


def _emi(amount: float, months: int, rate_pa: float = 0.12) -> float:
    r = rate_pa / 12.0
    return amount * r * ((1 + r) ** months) / (((1 + r) ** months) - 1)


def _sigmoid(z: float) -> float:
    return 1.0 / (1.0 + math.exp(-max(-25.0, min(25.0, z))))


def generate_rows(n: int = 400, seed: int = 2026) -> list[list]:
    rng = random.Random(seed)
    rows: list[list] = []
    neg_notes = [("salary delayed", -0.5), ("irregular income", -0.5), ("overdue", -0.55), ("litigation", -0.6)]
    pos_notes = [("collateral", 0.45), ("stable income", 0.3), ("co-applicant", 0.4), ("long-term customer", 0.35)]

    for i in range(1, n + 1):
        true_income = round(rng.uniform(22000, 145000), -2)
        inflated_income = rng.random() < 0.22
        stated = round(true_income * (rng.uniform(1.35, 2.1) if inflated_income else rng.uniform(0.92, 1.15)), -2)
        income_source = "salary_slip" if (not inflated_income and rng.random() < 0.65) else "self_declared"

        has_bank = rng.random() < 0.78
        bank = round(true_income * rng.uniform(0.90, 1.08), -2) if has_bank else None

        credit_true = int(max(430, min(860, rng.gauss(685, 85))))
        has_credit = rng.random() < 0.93
        credit_obs = credit_true if has_credit else None

        tenure = rng.choice([24, 36, 48, 60])
        amount = round(true_income * rng.uniform(5.0, 42.0), -3)
        ex_emi_true = round(true_income * rng.uniform(0.0, 0.28), -2)
        ex_emi_obs = ex_emi_true if rng.random() < 0.88 else None

        emp_true = round(rng.uniform(0.2, 11.0), 1)
        emp_source = "hr_letter" if rng.random() < 0.60 else "self_declared"
        emp_obs = round(emp_true + (rng.uniform(2.0, 5.0) if (emp_source == "hr_letter" and rng.random() < 0.5) else 0.0), 1)
        if rng.random() < 0.08:
            emp_obs = None

        bounced_true = rng.choices([0, 1, 2, 3, 4], [0.54, 0.20, 0.13, 0.08, 0.05])[0]
        bounced_obs = bounced_true if rng.random() < 0.92 else None

        note_text = ""
        note_effect = 0.0
        r_note = rng.random()
        if r_note < 0.22:
            note_text, note_effect = rng.choice(neg_notes)
        elif r_note < 0.42:
            note_text, note_effect = rng.choice(pos_notes)

        # Non-linear hidden repayment probability
        total_emi = _emi(amount, tenure) + ex_emi_true
        emi_ratio = total_emi / max(1000.0, true_income)
        credit_term = 3.2 * ((credit_true - 300) / 600.0 - 0.58)
        afford_term = 2.6 * (max(0.0, 1.0 - emi_ratio / 0.55) - 0.45)
        bounce_term = -0.78 * bounced_true - (0.65 * bounced_true if emi_ratio > 0.35 else 0.0)
        inflation_penalty = -0.85 if inflated_income else 0.0
        emp_term = 0.20 * (min(emp_true, 6.0) / 6.0 - 0.5)  # HR claims barely help
        z_true = 1.45 + credit_term + afford_term + bounce_term + inflation_penalty + emp_term + note_effect
        p_true = _sigmoid(z_true)

        u = rng.random()
        if u < p_true:
            outcome = "REPAID"
        elif u < p_true + 0.09 * (1.0 - p_true + 0.35):
            outcome = "LATE"
        else:
            outcome = "DEFAULTED"

        rows.append([
            f"Sample-{i:03d}",
            amount,
            tenure,
            stated,
            income_source,
            "" if credit_obs is None else credit_obs,
            "" if bank is None else bank,
            "" if ex_emi_obs is None else ex_emi_obs,
            "" if emp_obs is None else emp_obs,
            emp_source,
            "" if bounced_obs is None else bounced_obs,
            note_text,
            outcome,
        ])
    return rows


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=400)
    ap.add_argument("--seed", type=int, default=2026)
    ap.add_argument(
        "--out",
        default=str(pathlib.Path(__file__).resolve().parents[1] / "app" / "data" / "sample_loans.csv"),
    )
    args = ap.parse_args()
    rows = generate_rows(args.n, args.seed)
    out_path = pathlib.Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(COLS)
        w.writerows(rows)
    print(f"Generated {len(rows)} rows (seed={args.seed}) at {out_path}")


if __name__ == "__main__":
    main()
