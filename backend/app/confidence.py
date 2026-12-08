"""Confidence, evidence-quality, and source-reliability estimation.
Clearly separates:
  - prediction_confidence: raw certainty of the model's binary repayment forecast (max(p, 1-p))
  - evidence_quality: deterministic completeness, reliability, consistency, and conflict summary
  - reliability_breakdown: exact weight-averaged source reliability aggregation over scored evidence
  - raw (heuristic_score): evidence-adjusted confidence prior to statistical calibration
  - calibrated_confidence: statistically shrunk accuracy only when >= MIN_BIN_SAMPLES non-policy outcomes exist
  - decision_confidence: final action confidence (including policy override floor when hard rules trigger)
"""
from . import policy

MIN_BIN_SAMPLES = 8
CORE_EVIDENCE_FIELDS = 5  # credit_score, income, existing_emi, employment_years, bounced_cheques


def compute(p: float, scored: list[dict], conflicts: list[dict], missing: list[dict]) -> dict:
    th = policy.load()["thresholds"]
    margin = abs(p - 0.5) * 2  # 0 = coin flip, 1 = certain
    base = 0.5 + 0.5 * margin  # equals max(p, 1 - p)
    wsum = sum(abs(e["weight"]) for e in scored) or 1.0
    raw_avg_rel = sum(e["reliability"] * abs(e["weight"]) for e in scored) / wsum if scored else 0.0
    avg_rel = raw_avg_rel
    reliability_factor = 0.5 + 0.5 * avg_rel
    conflict_pen = min(0.30, sum(c["severity"] for c in conflicts) * th["conflict_penalty"])
    missing_pen = sum(th["missing_critical"] if m["severity"] == "critical" else th["missing_important"] for m in missing)
    raw = max(0.05, min(0.99, base * reliability_factor - conflict_pen - missing_pen))

    critical_missing = sum(1 for m in missing if m["severity"] == "critical")
    important_missing = sum(1 for m in missing if m["severity"] == "important")
    missing_core_penalty = critical_missing + 0.5 * important_missing
    completeness = max(0.0, min(1.0, 1.0 - missing_core_penalty / CORE_EVIDENCE_FIELDS))

    if conflict_pen >= 0.15 or len(conflicts) >= 2:
        evidence_consistency = "low"
    elif conflicts:
        evidence_consistency = "moderate"
    else:
        evidence_consistency = "high"

    if critical_missing > 0:
        quality_tier = "low"
        quality_reason = (
            f"Critical structured information is missing ({critical_missing} critical field(s)), "
            "preventing high-confidence automated assessment."
        )
    elif conflict_pen >= 0.15:
        quality_tier = "low"
        quality_reason = (
            f"All required structured fields are supplied ({completeness:.0%} completeness), "
            f"but {len(conflicts)} conflicting evidence signals (penalty {conflict_pen * 100:.1f} pp >= 15.0 pp) "
            "classify evidence quality as Low until reconciled."
        )
    elif completeness < 0.5:
        quality_tier = "low"
        quality_reason = f"Low application completeness ({completeness:.0%}) across core evidence fields."
    elif conflicts or missing or avg_rel < 0.75:
        quality_tier = "moderate"
        parts = []
        if conflicts:
            parts.append(f"{len(conflicts)} evidence conflict(s)")
        if missing:
            parts.append(f"{len(missing)} important missing field(s)")
        if avg_rel < 0.75:
            parts.append(f"moderate average source reliability ({avg_rel:.2f})")
        quality_reason = "Evidence quality is Moderate due to " + ", ".join(parts) + "."
    else:
        quality_tier = "high"
        quality_reason = (
            f"Application is {completeness:.0%} complete with consistent evidence and "
            f"high average source reliability ({avg_rel:.2f})."
        )

    evidence_quality = {
        "completeness": round(completeness, 3),
        "avg_reliability": round(avg_rel, 4),
        "raw_avg_reliability": raw_avg_rel,
        "reliability_factor": round(reliability_factor, 4),
        "conflict_penalty": round(conflict_pen, 4),
        "missing_penalty": round(missing_pen, 4),
        "conflicts_count": len(conflicts),
        "missing_count": len(missing),
        "critical_missing_count": critical_missing,
        "evidence_consistency": evidence_consistency,
        "quality_tier": quality_tier,
        "quality_reason": quality_reason,
        "methodology": {
            "factors": ["completeness", "avg_reliability", "conflict_severity", "missing_information"],
            "low_rule": "critical_missing > 0 or conflict_penalty >= 0.15 or completeness < 0.50",
            "moderate_rule": "any non-critical conflict, missing field, or avg_reliability < 0.75",
            "high_rule": "no conflicts, no missing fields, and avg_reliability >= 0.75",
            "note": "Evidence Quality evaluates data completeness, trust, and consistency separately from repayment probability and policy rules.",
        },
    }

    return {
        "prediction_confidence": round(base, 4),
        "raw": round(raw, 4),
        "heuristic_score": round(raw, 4),
        "base": round(base, 4),
        "reliability_factor": round(reliability_factor, 4),
        "conflict_penalty": round(conflict_pen, 4),
        "missing_penalty": round(missing_pen, 4),
        "avg_reliability": round(avg_rel, 4),
        "raw_avg_reliability": raw_avg_rel,
        "evidence_quality": evidence_quality,
    }


def calibrate_with_meta(raw: float, history: list[list[float]]) -> tuple[float, dict]:
    """Bin-wise shrinkage toward observed prediction accuracy once >= 8 eligible outcomes exist in that 10% bin.
    Hard-policy overrides are excluded from calibration history so policy rules do not distort probability calibration."""
    idx = min(int(raw * 10), 9)
    pts = [h[1] for h in history if min(int(h[0] * 10), 9) == idx]
    n = len(pts)
    lo, hi = round(idx / 10, 1), round((idx + 1) / 10, 1)
    if n < MIN_BIN_SAMPLES:
        return raw, {
            "bin_lo": lo,
            "bin_hi": hi,
            "bin_count": n,
            "min_required": MIN_BIN_SAMPLES,
            "total_eligible_outcomes": len(history),
            "calibrated_applied": False,
            "calibrated_confidence": None,
            "calibration_status": "Insufficient historical outcomes",
            "observed_accuracy": round(sum(pts) / n, 4) if n else None,
            "note": (
                f"Calibration Status: Insufficient historical outcomes in {int(lo * 100)}–{int(hi * 100)}% bin "
                f"({n}/{MIN_BIN_SAMPLES}); gating uses uncalibrated heuristic score."
            ),
        }
    acc = sum(pts) / n
    cal = round((acc * n + raw * 5) / (n + 5), 4)
    return cal, {
        "bin_lo": lo,
        "bin_hi": hi,
        "bin_count": n,
        "min_required": MIN_BIN_SAMPLES,
        "total_eligible_outcomes": len(history),
        "calibrated_applied": True,
        "calibrated_confidence": cal,
        "calibration_status": "Calibrated (smoothed bin shrinkage)",
        "observed_accuracy": round(acc, 4),
        "note": f"Shrunk toward {acc:.1%} observed model accuracy across {n} past non-override outcomes in {int(lo * 100)}–{int(hi * 100)}% bin.",
    }


def calibrate(raw: float, history: list[list[float]]) -> float:
    val, _ = calibrate_with_meta(raw, history)
    return val
