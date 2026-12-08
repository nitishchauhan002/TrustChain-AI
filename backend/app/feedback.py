"""Outcome feedback: compare predicted vs actual, attribute prediction errors, and apply bounded online learning."""
import json
from . import audit, config, confidence as conf, db, engine

ACTUAL = {"REPAID": 1.0, "DEFAULTED": 0.0, "LATE": config.LATE_VALUE}


def _param_snapshot(params: dict) -> dict:
    return {
        "version": params["version"],
        "bias": round(params["bias"], 4),
        "weights": {k: round(v, 4) for k, v in params["weights"].items()},
        "reliability": {k: round(v, 4) for k, v in params["reliability"].items()},
    }


def _rescore_with_current(evidence: list[dict], params: dict) -> tuple[list[dict], float]:
    """Re-evaluate historical evidence components against current model parameters for delayed feedback."""
    rescored: list[dict] = []
    z = params["bias"]
    for e in evidence:
        row = dict(e)
        if row["role"] == "scored" and row.get("component") is not None and row.get("feature"):
            f, s = row["feature"], row["source"]
            r = params["reliability"].get(s, row["reliability"])
            w = params["weights"].get(f, row["weight"])
            comp = row["component"]
            eff = 0.5 + (comp - 0.5) * r
            dev = eff - 0.5
            contrib = w * dev
            row["reliability"] = r
            row["effective"] = eff
            row["deviation"] = dev
            row["weight"] = w
            row["contribution"] = contrib
            z += contrib
        rescored.append(row)
    return rescored, engine.sigmoid(z)


def learn(
    params: dict,
    evidence: list[dict],
    p: float,
    y: float,
    *,
    lr_scale: float | None = None,
) -> tuple[dict, dict]:
    """One step of online log-loss gradient ascent with conservative step decay. Pure function."""
    new = json.loads(json.dumps(params))
    scale = lr_scale if lr_scale is not None else (1.0 / (1.0 + config.LR_DECAY * params["version"]))
    err = y - p
    wd, rd = {}, {}
    for e in evidence:
        if e["role"] != "scored":
            continue
        f, s = e["feature"], e["source"]
        dw = (config.LR_WEIGHT * scale) * err * e["deviation"]
        new["weights"][f] = min(config.W_MAX, max(config.W_MIN, new["weights"][f] + dw))
        # d(effective)/d(reliability) = component - 0.5
        dr = (config.LR_RELIABILITY * scale) * err * e["weight"] * (e["component"] - 0.5)
        new["reliability"][s] = min(config.R_MAX, max(config.R_MIN, new["reliability"][s] + dr))
    new["bias"] = params["bias"] + (config.LR_BIAS * scale) * err
    new["version"] = params["version"] + 1
    for f in new["weights"]:
        d = new["weights"][f] - params["weights"][f]
        if abs(d) > 1e-9:
            wd[f] = round(d, 4)
    for s in new["reliability"]:
        d = new["reliability"][s] - params["reliability"][s]
        if abs(d) > 1e-9:
            rd[s] = round(d, 4)
    return new, {
        "weights": wd,
        "reliability": rd,
        "bias": round(new["bias"] - params["bias"], 4),
        "lr_scale": round(scale, 4),
        "algorithm_version": config.ALGORITHM_VERSION,
    }


def attribute(trace: dict, y: float) -> dict:
    """Identify potential contributing evidence, error category, and snapshot counterfactual without claiming real-world causality."""
    decision, p = trace["decision"], trace["prediction"]["p_repay"]
    reason = trace.get("decision_reason", "")
    failed = y < 0.5
    prediction_correct = (p >= 0.5) == (not failed)

    decision_matched = None
    if decision == "APPROVE":
        decision_matched = not failed
    elif decision == "REJECT":
        decision_matched = failed

    # Do not treat a mandatory hard-policy rejection on a positive repayment forecast as a scoring-model failure
    is_policy_override = reason == "HARD_POLICY"
    correct = decision_matched

    scored = [e for e in trace["evidence"] if e["role"] == "scored"]
    blame = []
    # For blame direction: attribute against prediction error direction when model missed (or matched policy rejection)
    wrong_direction = failed if (decision == "APPROVE" or (is_policy_override and not prediction_correct)) else (not failed if decision == "REJECT" else False)
    if (decision == "APPROVE" and failed) or (decision == "REJECT" and not failed and not is_policy_override) or (is_policy_override and not failed and not prediction_correct):
        for e in scored:
            c = e["contribution"]
            b = c if wrong_direction else -c
            blame.append({
                "evidence_id": e["id"],
                "field": e["field"],
                "source": e["source"],
                "feature": e["feature"],
                "contribution": e["contribution"],
                "reliability_at_decision": e["reliability"],
                "blame": round(max(0.0, b), 4),
            })
    else:
        for e in scored:
            blame.append({
                "evidence_id": e["id"],
                "field": e["field"],
                "source": e["source"],
                "feature": e["feature"],
                "contribution": e["contribution"],
                "reliability_at_decision": e["reliability"],
                "blame": 0.0,
            })

    total = sum(b["blame"] for b in blame)
    for b in blame:
        b["share"] = round(b["blame"] / total, 3) if total else 0.0
    blame.sort(key=lambda b: -b["blame"])
    top = blame[0] if blame and blame[0]["blame"] > 0 else None

    if decision_matched is None:
        etype = "referred"
        text = (
            "Decision was referred to a human reviewer, so no automated decision error is attributed. "
            f"Underlying model forecast ({p:.1%} -> {'REPAID' if p >= 0.5 else 'DEFAULTED'}) "
            f"{'matched' if prediction_correct else 'missed'} the observed outcome; the model still updated from this outcome."
        )
    elif decision_matched:
        etype, text = "none", "Decision matched the actual outcome."
    elif is_policy_override and prediction_correct:
        etype = "policy_override_mismatch"
        text = (
            f"Mandatory hard policy enforced REJECT even though the scoring model predicted REPAID ({p:.1%}) "
            "and the borrower repaid. This reflects a strict policy guardrail rather than a model prediction error."
        )
    elif trace["conflicts"]:
        etype = "ignored_conflict"
        text = (
            "Potential contributing context: conflicting evidence existed ("
            + ", ".join(c["id"] for c in trace["conflicts"])
            + ") and the automated decision missed the observed outcome."
        )
    elif any(m["severity"] == "critical" for m in trace["missing"]) or len(trace["missing"]) >= 2:
        etype = "missing_information"
        text = (
            "Potential contributing context: missing inputs ("
            + ", ".join(m["field"] for m in trace["missing"])
            + ") limited evidence completeness."
        )
    elif top and top["share"] >= 0.4:
        etype = "over_trusted_source"
        text = (
            f'Model attribution: {top["source"]} ({top["field"]}) carried {top["share"]:.0%} '
            "of the log-odds signal pushing the prediction toward the incorrect outcome (not proven real-world causality)."
        )
    else:
        etype = "policy_gap"
        text = "Uncertain attribution: no single dominant evidence driver; all evaluated policies passed."

    cf = None
    if top:
        contrib = next(e["contribution"] for e in scored if e["id"] == top["evidence_id"])
        z = trace["prediction"]["logit"] - contrib
        p2 = engine.sigmoid(z)
        score_orig = engine.label_from_p(p)
        score_without = engine.label_from_p(p2)
        scored_without = [e for e in scored if e["id"] != top["evidence_id"]]
        cf_conf = conf.compute(p2, scored_without, trace["conflicts"], trace["missing"])["raw"]
        hard_violated = any(pol["type"] == "hard" and pol["status"] == "violated" for pol in trace.get("policies", []))
        crit_missing = any(m["severity"] == "critical" for m in trace.get("missing", []))
        policy_note = (
            "Score-only counterfactual; original hard policy violation still enforces REJECT."
            if hard_violated
            else (
                "Score-only counterfactual; original critical missing info still enforces REFER_TO_HUMAN."
                if crit_missing
                else "Score-only counterfactual computed against original decision snapshot."
            )
        )
        cf = {
            "neutralized": top["evidence_id"],
            "modified_evidence": top["field"],
            "original_probability": round(p, 4),
            "counterfactual_probability": round(p2, 4),
            "probability_change": round(p2 - p, 4),
            "p_repay_without": round(p2, 4),
            "original_confidence": trace["confidence"]["raw"],
            "counterfactual_confidence": cf_conf,
            "score_decision_original": score_orig,
            "original_score_decision": score_orig,
            "score_decision_without": score_without,
            "counterfactual_score_decision": score_without,
            "original_decision": decision,
            "policy_override_unchanged": hard_violated,
            "would_change_decision": score_without != score_orig,
            "reconstructed_from_snapshot": True,
            "policy_note": policy_note,
            "hypothetical_disclaimer": "Hypothetical model sensitivity only; does not establish real-world causality.",
        }
    return {
        "correct": correct,
        "prediction_correct": prediction_correct,
        "decision_matched_outcome": decision_matched,
        "is_policy_override": is_policy_override,
        "error_type": etype,
        "explanation": text,
        "blame": blame,
        "top_cause": top,
        "counterfactual": cf,
    }


def record(decision_id: str, actual: str, actor: str | None = None) -> dict:
    y = ACTUAL[actual]
    with db.transaction() as c:
        entry = audit.get_entry_tx(c, decision_id, "DECISION")
        if not entry:
            raise KeyError(decision_id)
        if audit.get_entry_tx(c, decision_id, "OUTCOME"):
            raise ValueError("Outcome already recorded for this decision")
        trace = entry["payload"]
        attribution = attribute(trace, y)
        params = engine.get_params_tx(c)

        # Delayed feedback semantics: when params moved since decision time, compute residual error vs current model
        delayed = params["version"] != trace.get("param_version", params["version"])
        if delayed:
            ev_for_learn, p_for_learn = _rescore_with_current(trace["evidence"], params)
        else:
            ev_for_learn, p_for_learn = trace["evidence"], trace["prediction"]["p_repay"]

        new, deltas = learn(params, ev_for_learn, p_for_learn, y)
        db.state_set_tx(c, "params", new)

        phist = db.state_get_tx(c, "param_history", None)
        if phist is None:
            phist = [_param_snapshot(params)]
        phist.append(_param_snapshot(new))
        db.state_set_tx(c, "param_history", phist[-500:])

        # Record prediction calibration ONLY for non-hard-policy decisions so policy overrides do not distort probability calibration
        calibration_recorded = False
        if trace.get("decision_reason") != "HARD_POLICY":
            hist = db.state_get_tx(c, "calib_history", [])
            hist.append([trace["confidence"]["raw"], 1 if attribution["prediction_correct"] else 0])
            db.state_set_tx(c, "calib_history", hist[-2000:])
            calibration_recorded = True

        payload = {
            "decision_id": decision_id,
            "recorded_by": actor or "system",
            "source_kind": trace.get("source_kind", "live"),
            "original_model_version": trace.get("model_version", config.MODEL_VERSION),
            "original_param_version": trace.get("param_version", 0),
            "original_prediction": trace["prediction"]["expected_outcome"],
            "actual": actual,
            "actual_value": y,
            "decision": trace["decision"],
            "decision_reason": trace.get("decision_reason"),
            "predicted_p": trace["prediction"]["p_repay"],
            "prediction_error": round(y - trace["prediction"]["p_repay"], 4),
            "confidence": trace["confidence"],
            "correct": attribution["correct"],
            "prediction_correct": attribution["prediction_correct"],
            "calibration_recorded": calibration_recorded,
            "calibration_error": round(abs(trace["prediction"]["p_repay"] - y), 4),
            "attribution": attribution,
            "learning": {
                "param_version_before": params["version"],
                "param_version_after": new["version"],
                "delayed_feedback": delayed,
                "residual_p_used": round(p_for_learn, 4),
                **deltas,
            },
        }
        block = audit.append_tx(c, "OUTCOME", decision_id, payload)
        return {**payload, "ledger": block}
