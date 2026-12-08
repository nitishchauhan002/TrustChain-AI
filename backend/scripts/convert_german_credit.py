#!/usr/bin/env python3
"""Convert the UCI Statlog (German Credit Data) file `german.data` into TrustChain's CSV format.

Usage:  python scripts/convert_german_credit.py german.data german_trustchain.csv [--scale 40]

German Credit has no credit score, income or bounced-cheque columns, so these are PROXIES:
  credit_score     <- A3 credit history       (A30 760, A31 720, A32 680, A33 600, A34 540)
  bounced_cheques  <- A1 checking account     (A11 -> 2, A12 -> 1, A13/A14 -> 0)
  employment_years <- A7 employment since     (A71 0, A72 0.5, A73 2.5, A74 5.5, A75 8)
  stated_income    <- monthly installment / (A8 installment rate % of disposable income)
  requested_amount <- A5 credit amount, tenure_months <- A2 duration
  outcome          <- class 1 = REPAID, class 2 = DEFAULTED
Money values are multiplied by --scale (default 40, roughly DM -> INR).
"""
import argparse
import csv

HISTORY = {"A30": 760, "A31": 720, "A32": 680, "A33": 600, "A34": 540}
CHECKING = {"A11": 2, "A12": 1, "A13": 0, "A14": 0}
EMPLOY = {"A71": 0.0, "A72": 0.5, "A73": 2.5, "A74": 5.5, "A75": 8.0}
COLS = ["applicant_name", "requested_amount", "tenure_months", "stated_income", "income_source", "credit_score",
        "employment_years", "employment_source", "bounced_cheques", "outcome"]


def convert_line(line: str, idx: int, scale: float) -> list | None:
    t = line.split()
    if len(t) != 21:
        return None
    amount, months, rate = float(t[4]) * scale, int(t[1]), max(1, int(t[7]))
    installment = amount / months
    income = round(installment / (rate / 100.0), -2)
    return [f"German-{idx:04d}", round(amount, -2), months, income, "self_declared", HISTORY[t[2]],
            EMPLOY[t[6]], "self_declared", CHECKING[t[0]], "REPAID" if t[20] == "1" else "DEFAULTED"]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("dst")
    ap.add_argument("--scale", type=float, default=40.0)
    a = ap.parse_args()
    n = 0
    with open(a.src, encoding="utf-8") as f, open(a.dst, "w", newline="", encoding="utf-8") as out:
        w = csv.writer(out)
        w.writerow(COLS)
        for i, line in enumerate(f, start=1):
            row = convert_line(line, i, a.scale)
            if row:
                w.writerow(row)
                n += 1
    print(f"Wrote {n} rows to {a.dst}")


if __name__ == "__main__":
    main()
