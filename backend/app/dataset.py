"""CSV import with honest evaluation.
Rows are shuffled deterministically; training rows are processed like live traffic (decide -> outcome -> learn).
Held-out rows are NEVER learned from or used to fit calibration: they are evaluated by the learned model,
a frozen copy of the starting model, and a base-rate baseline across separate prediction and policy-decision metrics."""
import csv
import io
import math
import random
from pathlib import Path
from pydantic import ValidationError
from . import config, db, engine, feedback
from .models import ApplicantIn

SAMPLE = Path(__file__).parent / "data" / "sample_loans.csv"
MAX_ROWS = 2000
OUTCOMES = {
    "repaid": "REPAID",
    "good": "REPAID",
    "1": "REPAID",
    "paid": "REPAID",
    "defaulted": "DEFAULTED",
    "default": "DEFAULTED",
    "bad": "DEFAULTED",
    "0": "DEFAULTED",
    "late": "LATE",
}
INT_FIELDS = {"tenure_months", "credit_score", "bounced_cheques"}
FLOAT_FIELDS = {"requested_amount", "stated_income", "bank_avg_income", "existing_emi", "employment_years"}
TEXT_FIELDS = {"applicant_name", "income_source", "employment_source", "notes"}


def parse(text: str) -> tuple[list[tuple[dict, str]], list[str]]:
    reader = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
    cols = [(h or "").strip().lower() for h in (reader.fieldnames or [])]
    if "outcome" not in cols:
        raise ValueError("The CSV needs an 'outcome' column (REPAID, DEFAULTED, LATE or 1/0).")
    if "requested_amount" not in cols or "tenure_months" not in cols:
        raise ValueError("The CSV needs at least 'requested_amount' and 'tenure_months' columns.")
    rows, errors = [], []
    seen_sigs: set[str] = set()
    duplicate_count = 0
    for i, raw in enumerate(reader, start=2):
        if len(rows) + len(errors) >= MAX_ROWS:
            errors.append(f"Stopped at {MAX_ROWS} rows (limit).")
            break
        rec = {(k or "").strip().lower(): (v or "").strip() for k, v in raw.items()}
        try:
            actual = OUTCOMES.get(rec.get("outcome", "").lower())
            if not actual:
                raise ValueError(f"unknown outcome '{rec.get('outcome', '')}'")
            inp: dict = {"applicant_name": rec.get("applicant_name") or f"Row-{i}"}
            for k, v in rec.items():
                if v == "" or k in ("outcome", "applicant_name"):
                    continue
                if k in INT_FIELDS:
                    val = float(v)
                    if not math.isfinite(val):
                        raise ValueError(f"non-finite value for {k}")
                    inp[k] = int(round(val))
                elif k in FLOAT_FIELDS:
                    val = float(v)
                    if not math.isfinite(val):
                        raise ValueError(f"non-finite value for {k}")
                    inp[k] = val
                elif k in TEXT_FIELDS:
                    inp[k] = v
            validated = ApplicantIn(**inp).model_dump()
            sig = "|".join(str(validated.get(k)) for k in sorted(validated) if k != "applicant_name") + f"|{actual}"
            if sig in seen_sigs:
                duplicate_count += 1
            seen_sigs.add(sig)
            rows.append((validated, actual))
        except (ValueError, ValidationError) as e:
            msg = str(e).splitlines()[0] if isinstance(e, ValidationError) else str(e)
            errors.append(f"Line {i}: {msg}")
    if duplicate_count:
        errors.append(f"Note: {duplicate_count} duplicate feature/outcome row(s) detected in CSV.")
    return rows, errors


def auc(pairs: list[tuple[float, int]]) -> float | None:
    pos = [s for s, y in pairs if y == 1]
    neg = [s for s, y in pairs if y == 0]
    if not pos or not neg:
        return None
    wins = sum(1.0 if p > n else 0.5 if p == n else 0.0 for p in pos for n in neg)
    return wins / (len(pos) * len(neg))


def _ece(preds: list[float], ys: list[float]) -> float:
    n = len(ys)
    if not n:
        return 0.0
    total = 0.0
    for i in range(10):
        pts = [(p, 1.0 if y >= 0.5 else 0.0) for p, y in zip(preds, ys) if min(int(p * 10), 9) == i]
        if pts:
            avg_p = sum(p for p, _ in pts) / len(pts)
            avg_y = sum(y for _, y in pts) / len(pts)
            total += len(pts) * abs(avg_p - avg_y)
    return total / n


def _log_loss(preds: list[float], ys: list[float]) -> float:
    n = len(ys)
    if not n:
        return 0.0
    eps = 1e-6
    total = 0.0
    for p, y in zip(preds, ys):
        pc = max(eps, min(1.0 - eps, p))
        yb = 1.0 if y >= 0.5 else 0.0
        total -= yb * math.log(pc) + (1.0 - yb) * math.log(1.0 - pc)
    return total / n


def _metrics(
    preds: list[float],
    ys: list[float],
    policy_decisions: list[str] | None = None,
    decision_reasons: list[str] | None = None,
) -> dict:
    n = len(ys)
    yb_list = [1 if y >= 0.5 else 0 for y in ys]
    pb_list = [1 if p >= 0.5 else 0 for p in preds]
    tp = sum(1 for p, y in zip(pb_list, yb_list) if p == 1 and y == 1)
    fp = sum(1 for p, y in zip(pb_list, yb_list) if p == 1 and y == 0)
    tn = sum(1 for p, y in zip(pb_list, yb_list) if p == 0 and y == 0)
    fn = sum(1 for p, y in zip(pb_list, yb_list) if p == 0 and y == 1)

    prec = tp / (tp + fp) if (tp + fp) else None
    rec = tp / (tp + fn) if (tp + fn) else None
    f1 = (2 * prec * rec / (prec + rec)) if (prec is not None and rec is not None and (prec + rec) > 0) else None
    tnr = tn / (tn + fp) if (tn + fp) else None
    bal_acc = ((rec + tnr) / 2) if (rec is not None and tnr is not None) else None
    a = auc(list(zip(preds, yb_list)))

    out: dict = {
        "n": n,
        "brier": round(sum((p - y) ** 2 for p, y in zip(preds, ys)) / n, 4),
        "log_loss": round(_log_loss(preds, ys), 4),
        "accuracy": round((tp + tn) / n, 4),
        "prediction_correct_n": tp + tn,
        "precision": None if prec is None else round(prec, 4),
        "recall": None if rec is None else round(rec, 4),
        "f1": None if f1 is None else round(f1, 4),
        "balanced_accuracy": None if bal_acc is None else round(bal_acc, 4),
        "auc": None if a is None else round(a, 4),
        "ece": round(_ece(preds, ys), 4),
        "confusion_matrix": {"tp": tp, "fp": fp, "tn": tn, "fn": fn},
    }
    if policy_decisions is not None:
        reasons = decision_reasons or [""] * n
        automated = [(d, y, r) for d, y, r in zip(policy_decisions, ys, reasons) if d != "REFER_TO_HUMAN"]
        referred_n = sum(1 for d in policy_decisions if d == "REFER_TO_HUMAN")
        approved_n = sum(1 for d in policy_decisions if d == "APPROVE")
        rejected_n = sum(1 for d in policy_decisions if d == "REJECT")
        hard_rej = [(d, y) for d, y, r in automated if r == "HARD_POLICY"]
        model_auto = [(d, y) for d, y, r in automated if r != "HARD_POLICY"]

        def _agree_counts(pairs: list[tuple[str, float]]) -> tuple[int, int, float | None]:
            if not pairs:
                return 0, 0, None
            num = sum(1 for d, y in pairs if (d == "APPROVE" and y >= 0.5) or (d == "REJECT" and y < 0.5))
            return num, len(pairs), round(num / len(pairs), 4)

        ag_num, ag_den, agreement = _agree_counts([(d, y) for d, y, _ in automated])
        hp_num, hp_den, hp_agree = _agree_counts(hard_rej)
        ma_num, ma_den, ma_agree = _agree_counts(model_auto)

        out["referral_rate"] = round(referred_n / n, 4)
        out["refer_n"] = referred_n
        out["automated_coverage"] = round(len(automated) / n, 4)
        out["automated_n"] = len(automated)
        out["automated_accuracy"] = agreement  # backward compatibility alias
        out["observed_outcome_agreement"] = agreement
        out["observed_outcome_agreement_num"] = ag_num
        out["observed_outcome_agreement_den"] = ag_den
        out["approval_rate"] = round(approved_n / n, 4)
        out["approve_n"] = approved_n
        out["rejection_rate"] = round(rejected_n / n, 4)
        out["reject_n"] = rejected_n
        out["hard_policy_n"] = hp_den
        out["hard_policy_agreement"] = hp_agree
        out["hard_policy_agreement_num"] = hp_num
        out["model_automated_n"] = ma_den
        out["model_automated_agreement"] = ma_agree
        out["model_automated_agreement_num"] = ma_num
        out["soft_policy_refer_n"] = sum(1 for r in reasons if r == "SOFT_POLICY")
        out["critical_missing_refer_n"] = sum(1 for r in reasons if r == "CRITICAL_MISSING")
        out["low_confidence_refer_n"] = sum(1 for r in reasons if r == "LOW_CONFIDENCE")
        out["model_score_borderline_n"] = sum(1 for r in reasons if r == "SCORE_BORDERLINE")
    return out


def _eval_holdout_split(train: list[tuple[dict, str]], test: list[tuple[dict, str]], learned: dict, frozen: dict, history: list[list[float]], actor: str) -> dict:
    ys = [feedback.ACTUAL[a] for _, a in test]
    p_l, p_f, dec_l, dec_f, rsn_l, rsn_f = [], [], [], [], [], []
    for inp, _ in test:
        tr_l = engine.decide(inp, actor=actor, dry_run=True, params_override=learned, history_override=history, source_kind="dataset_import", allow_llm=False)
        p_l.append(tr_l["prediction"]["p_repay"])
        dec_l.append(tr_l["decision"])
        rsn_l.append(tr_l["decision_reason"])
        tr_f = engine.decide(inp, actor=actor, dry_run=True, params_override=frozen, history_override=[], source_kind="dataset_import", allow_llm=False)
        p_f.append(tr_f["prediction"]["p_repay"])
        dec_f.append(tr_f["decision"])
        rsn_f.append(tr_f["decision_reason"])
    base = sum(feedback.ACTUAL[a] for _, a in train) / max(1, len(train))
    return {
        "learned": _metrics(p_l, ys, dec_l, rsn_l),
        "frozen": _metrics(p_f, ys, dec_f, rsn_f),
        "baseline": _metrics([base] * len(ys), ys, None, None),
        "n": len(test),
        "calib_samples_n": len(history),
        "train_repay_rate": round(base, 4),
        "holdout_repay_rate": round(sum(y >= 0.5 for y in ys) / len(ys), 4),
    }


def run(text: str, holdout: float, reset: bool, seed: int, actor: str) -> dict:
    rows, errors = parse(text)
    if len(rows) < 20:
        raise ValueError(f"Only {len(rows)} valid rows found. Need at least 20.")
    random.Random(seed).shuffle(rows)
    if reset:
        db.wipe()
    k = int(len(rows) * (1 - holdout)) if holdout > 0 else len(rows)
    train, test = rows[:k], rows[k:]
    initial_snapshot = engine._copy(engine.get_params())
    for inp, actual in train:
        tr = engine.decide(inp, actor=actor, source_kind="dataset_import", allow_llm=False)
        feedback.record(tr["decision_id"], actual, actor=actor)

    learned = engine.get_params()
    history = db.state_get("calib_history", [])
    report: dict = {
        "rows_total": len(rows),
        "rows_skipped": len([e for e in errors if e.startswith("Line ") or e.startswith("Stopped ")]),
        "skipped_examples": errors[:5],
        "learned_from": len(train),
        "calib_samples_n": len(history),
        "held_out": len(test),
        "seed": seed,
        "holdout": holdout,
        "param_version": learned["version"],
        "initial_params": initial_snapshot,
        "final_params": learned,
        "repay_rate": round(sum(a == "REPAID" for _, a in rows) / len(rows), 3),
        "class_distribution": {
            "REPAID": sum(a == "REPAID" for _, a in rows),
            "DEFAULTED": sum(a == "DEFAULTED" for _, a in rows),
            "LATE": sum(a == "LATE" for _, a in rows),
        },
        "evaluation": None,
    }
    if test:
        report["evaluation"] = _eval_holdout_split(train, test, learned, config.INITIAL_PARAMS, history, actor)
    db.state_set("last_import", report)
    return report


def benchmark_multiseed(text: str, holdout: float = 0.2, seeds: list[int] | None = None, actor: str = "benchmark") -> dict:
    """Isolated in-memory multi-seed benchmark without mutating the live database or ledger."""
    rows, errors = parse(text)
    if len(rows) < 20:
        raise ValueError(f"Only {len(rows)} valid rows found. Need at least 20.")
    seed_list = seeds or [42, 7, 101]
    per_seed = []
    for seed in seed_list:
        r_copy = list(rows)
        random.Random(seed).shuffle(r_copy)
        k = int(len(r_copy) * (1 - holdout)) if holdout > 0 else len(r_copy)
        train, test = r_copy[:k], r_copy[k:]
        if not test:
            raise ValueError("Holdout split must be > 0 for multi-seed benchmark.")
        params = engine._copy(config.INITIAL_PARAMS)
        hist: list[list[float]] = []
        for inp, actual in train:
            tr = engine._evaluate_trace(inp, params, hist, actor, dry_run=True, source_kind="dataset_import", allow_llm=False)
            y = feedback.ACTUAL[actual]
            params, _ = feedback.learn(params, tr["evidence"], tr["prediction"]["p_repay"], y)
            if tr["decision_reason"] != "HARD_POLICY":
                pred_ok = (tr["prediction"]["p_repay"] >= 0.5) == (y >= 0.5)
                hist.append([tr["confidence"]["raw"], 1 if pred_ok else 0])
        ev = _eval_holdout_split(train, test, params, config.INITIAL_PARAMS, hist, actor)
        per_seed.append({"seed": seed, "train_n": len(train), "holdout_n": len(test), "calib_n": len(hist), "final_version": params["version"], "evaluation": ev})

    def _agg(model_key: str, metric_key: str) -> dict | None:
        vals = [s["evaluation"][model_key][metric_key] for s in per_seed if s["evaluation"][model_key].get(metric_key) is not None]
        if not vals:
            return None
        mean = sum(vals) / len(vals)
        var = sum((v - mean) ** 2 for v in vals) / len(vals)
        return {"mean": round(mean, 4), "std": round(math.sqrt(var), 4), "min": round(min(vals), 4), "max": round(max(vals), 4)}

    return {
        "rows_total": len(rows),
        "rows_skipped": len([e for e in errors if e.startswith("Line ") or e.startswith("Stopped ")]),
        "holdout": holdout,
        "seeds": seed_list,
        "aggregate": {
            "learned": {k: _agg("learned", k) for k in ("brier", "log_loss", "accuracy", "balanced_accuracy", "auc", "ece", "automated_coverage", "observed_outcome_agreement", "referral_rate")},
            "frozen": {k: _agg("frozen", k) for k in ("brier", "log_loss", "accuracy", "balanced_accuracy", "auc", "ece", "automated_coverage", "observed_outcome_agreement", "referral_rate")},
            "baseline": {k: _agg("baseline", k) for k in ("brier", "log_loss", "accuracy", "balanced_accuracy", "auc", "ece")},
        },
        "per_seed": per_seed,
    }
