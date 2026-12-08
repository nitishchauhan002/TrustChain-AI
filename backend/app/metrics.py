from . import audit, config, dataset, db, engine

WINDOW = 25


def _subset_metrics(outs: list[dict], decs: list[dict]) -> dict:
    n_dec = len(decs)
    n = len(outs)
    dec_counts = {"APPROVE": 0, "REJECT": 0, "REFER_TO_HUMAN": 0}
    for d in decs:
        v = d.get("decision")
        if v in dec_counts:
            dec_counts[v] += 1

    if not n:
        return {
            "decisions": n_dec,
            "outcomes": 0,
            "pending": n_dec,
            "accuracy": None,
            "balanced_accuracy": None,
            "precision": None,
            "recall": None,
            "f1": None,
            "auc": None,
            "brier": None,
            "log_loss": None,
            "ece": None,
            "observed_outcome_agreement": None,
            "agreement_num": 0,
            "agreement_den": 0,
            "referral_rate": round(dec_counts["REFER_TO_HUMAN"] / n_dec, 4) if n_dec else None,
            "approval_rate": round(dec_counts["APPROVE"] / n_dec, 4) if n_dec else None,
            "rejection_rate": round(dec_counts["REJECT"] / n_dec, 4) if n_dec else None,
            "automated_coverage": round((dec_counts["APPROVE"] + dec_counts["REJECT"]) / n_dec, 4) if n_dec else None,
            "decision_counts": dec_counts,
        }

    preds = [o["predicted_p"] for o in outs]
    ys = [o["actual_value"] for o in outs]
    pred_summary = dataset._metrics(preds, ys)
    decided = [o for o in outs if o["correct"] is not None]
    ag_num = sum(1 for o in decided if o["correct"])
    ag_den = len(decided)
    agreement = round(ag_num / ag_den, 4) if ag_den else None

    return {
        "decisions": n_dec,
        "outcomes": n,
        "pending": n_dec - n,
        "accuracy": pred_summary["accuracy"],
        "balanced_accuracy": pred_summary["balanced_accuracy"],
        "precision": pred_summary["precision"],
        "recall": pred_summary["recall"],
        "f1": pred_summary["f1"],
        "auc": pred_summary["auc"],
        "brier": pred_summary["brier"],
        "log_loss": pred_summary["log_loss"],
        "ece": pred_summary["ece"],
        "confusion_matrix": pred_summary["confusion_matrix"],
        "observed_outcome_agreement": agreement,
        "agreement_num": ag_num,
        "agreement_den": ag_den,
        "referral_rate": round(dec_counts["REFER_TO_HUMAN"] / n_dec, 4) if n_dec else None,
        "approval_rate": round(dec_counts["APPROVE"] / n_dec, 4) if n_dec else None,
        "rejection_rate": round(dec_counts["REJECT"] / n_dec, 4) if n_dec else None,
        "automated_coverage": round((dec_counts["APPROVE"] + dec_counts["REJECT"]) / n_dec, 4) if n_dec else None,
        "decision_counts": dec_counts,
    }


def compute() -> dict:
    outs = [e["payload"] for e in audit.entries("OUTCOME")]
    decs = [e["payload"] for e in audit.entries("DECISION")]
    n_dec = len(decs)
    n = len(outs)
    overall = _subset_metrics(outs, decs)

    # Confidence calibration bins based on eligible (non-hard-policy) prediction correctness
    eligible = [o for o in outs if o.get("decision_reason") != "HARD_POLICY"]
    bins = []
    for i in range(10):
        pts = [o for o in eligible if min(int(o["confidence"]["raw"] * 10), 9) == i]
        if pts:
            pred_ok_count = sum(
                1
                for o in pts
                if o.get("prediction_correct", (o["predicted_p"] >= 0.5) == (o["actual_value"] >= 0.5))
            )
            bins.append({
                "lo": i / 10,
                "hi": (i + 1) / 10,
                "n": len(pts),
                "avg_confidence": round(sum(o["confidence"]["raw"] for o in pts) / len(pts), 3),
                "accuracy": round(pred_ok_count / len(pts), 3),
            })
    bin_ece = (
        round(sum(b["n"] * abs(b["avg_confidence"] - b["accuracy"]) for b in bins) / len(eligible), 4)
        if eligible
        else None
    )

    types, src_blame = {}, {}
    for o in outs:
        t = o["attribution"]["error_type"]
        types[t] = types.get(t, 0) + 1
        if o["correct"] is False:
            for b in o["attribution"]["blame"]:
                if b["blame"] > 0:
                    src_blame[b["source"]] = round(src_blame.get(b["source"], 0) + b["blame"], 3)

    windows = []
    for i in range(0, n - WINDOW + 1, WINDOW):
        ch = outs[i : i + WINDOW]
        windows.append({
            "upto": i + WINDOW,
            "brier": round(sum((o["predicted_p"] - o["actual_value"]) ** 2 for o in ch) / WINDOW, 4),
            "accuracy": round(sum(1 for o in ch if (o["predicted_p"] >= 0.5) == (o["actual_value"] >= 0.5)) / WINDOW, 4),
        })

    source_counts = {"live": 0, "simulation": 0, "dataset_import": 0}
    by_source = {}
    for sk in ("live", "simulation", "dataset_import"):
        d_sub = [d for d in decs if d.get("source_kind", "live") == sk]
        o_sub = [o for o in outs if o.get("source_kind", "live") == sk]
        source_counts[sk] = len(d_sub)
        by_source[sk] = _subset_metrics(o_sub, d_sub)

    params = engine.get_params()
    calib_hist = db.state_get("calib_history", [])
    return {
        "decisions": n_dec,
        "outcomes": n,
        "pending": n_dec - n,
        # Preserve top-level keys while clarifying accuracy vs agreement cleanly
        "accuracy": overall["accuracy"],
        "prediction_accuracy": overall["accuracy"],
        "balanced_accuracy": overall["balanced_accuracy"],
        "precision": overall["precision"],
        "recall": overall["recall"],
        "f1": overall["f1"],
        "auc": overall["auc"],
        "brier": overall["brier"],
        "log_loss": overall["log_loss"],
        "ece": overall["ece"],
        "bin_ece": bin_ece,
        "observed_outcome_agreement": overall["observed_outcome_agreement"],
        "agreement_num": overall["agreement_num"],
        "agreement_den": overall["agreement_den"],
        "approval_rate": overall["approval_rate"],
        "rejection_rate": overall["rejection_rate"],
        "automated_coverage": overall["automated_coverage"],
        "referral_rate": overall["referral_rate"],
        "calibration_bins": bins,
        "calibration_eligible_outcomes": len(eligible),
        "calibration_samples": len(calib_hist),
        "error_types": types,
        "blame_by_source": src_blame,
        "windows": windows,
        "decision_counts": overall["decision_counts"],
        "source_counts": source_counts,
        "by_source": by_source,
        "params": params,
        "initial_params": config.INITIAL_PARAMS,
        "param_history": db.state_get("param_history", []),
        "simulation": db.state_get("last_sim"),
        "last_import": db.state_get("last_import"),
    }
