def build(
    decision: str,
    p: float,
    evidence: list[dict],
    policies: list[dict],
    conflicts: list[dict],
    missing: list[dict] | None = None,
    prediction_verdict: str | None = None,
) -> dict:
    """Build a traceable evidence graph linked directly to the backend trace.
    Preserves existing node/edge kinds while attaching semantic relation labels and full provenance."""
    nodes, edges = [], []
    lean = 1 if decision == "APPROVE" else -1 if decision == "REJECT" else (1 if p >= 0.5 else -1)
    nodes.append({
        "id": "DECISION",
        "kind": "decision",
        "label": decision.replace("_", " ").title(),
        "meta": {
            "decision": decision,
            "p_repay": round(p, 3),
            "default_probability": round(1.0 - p, 3),
            "predicted_outcome": prediction_verdict or ("REPAID" if p >= 0.5 else "DEFAULTED"),
        },
    })

    conflict_ids_by_ev: dict[str, list[str]] = {}
    for c in conflicts:
        for eid in c["evidence"]:
            conflict_ids_by_ev.setdefault(eid, []).append(c["id"])

    seen = set()
    for e in evidence:
        sid = f'S-{e["source"]}'
        if sid not in seen:
            seen.add(sid)
            s_meta = {"reliability": e["reliability"]}
            if e.get("extraction_method"):
                s_meta["extraction_method"] = e["extraction_method"]
            if e.get("provider"):
                s_meta["provider"] = e["provider"]
            nodes.append({"id": sid, "kind": "source", "label": e["source"].replace("_", " "), "meta": s_meta})

        ev_meta = {
            "field": e["field"],
            "source": e["source"],
            "reliability": e["reliability"],
            "method": e["method"],
            "role": e["role"],
            "raw_value": e.get("raw_value", e["value"]),
            "normalized_value": e.get("normalized_value", e.get("component")),
            "effective_value": e.get("effective_value", e.get("effective")),
            "weight": e.get("weight", 0.0),
            "contribution": e["contribution"],
            "associated_conflicts": conflict_ids_by_ev.get(e["id"], []),
            "note": e.get("note", ""),
        }
        if e.get("extraction_method"):
            ev_meta["extraction_method"] = e["extraction_method"]
        if e.get("provider"):
            ev_meta["provider"] = e["provider"]
        if e.get("model"):
            ev_meta["model"] = e["model"]
        if "fallback_used" in e:
            ev_meta["fallback_used"] = e["fallback_used"]
        nodes.append({"id": e["id"], "kind": "evidence", "label": f'{e["field"]} = {e["value"]}', "meta": ev_meta})

        edges.append({
            "source": sid,
            "target": e["id"],
            "kind": "derived_from",
            "relation": "PROVIDES",
            "weight": e["reliability"],
            "label": "",
        })
        if e["role"] == "scored" and e["contribution"] != 0:
            kind = "supports" if e["contribution"] * lean > 0 else "contradicts"
            edges.append({
                "source": e["id"],
                "target": "DECISION",
                "kind": kind,
                "relation": "SUPPORTS" if kind == "supports" else "CONTRADICTS",
                "weight": abs(e["contribution"]),
                "label": f'{e["contribution"]:+.2f}',
            })

    for c in conflicts:
        a, b = c["evidence"][0], c["evidence"][1]
        edges.append({
            "source": a,
            "target": b,
            "kind": "contradicts",
            "relation": "CONTRADICTS",
            "weight": c["severity"],
            "label": c["id"],
            "meta": {
                "conflict_id": c["id"],
                "description": c["description"],
                "explanation": c.get("explanation", c["description"]),
                "actual_values": c.get("actual_values", {}),
                "severity": c["severity"],
                "confidence_impact": c.get("confidence_impact"),
                "recommended_verification": c.get("recommended_verification"),
            },
        })

    for m in (missing or []):
        mid = f'M-{m["field"]}'
        pen = float(m.get("confidence_impact", 0.25 if m["severity"] == "critical" else 0.06))
        nodes.append({
            "id": mid,
            "kind": "missing",
            "label": f'Missing: {m["field"]}',
            "meta": {
                "field": m["field"],
                "severity": m["severity"],
                "reason": m["reason"],
                "confidence_impact": pen,
                "blocks_automation": bool(m.get("blocks_automation", m["severity"] == "critical")),
            },
        })
        edges.append({
            "source": mid,
            "target": "DECISION",
            "kind": "reduces_confidence",
            "relation": "REDUCES_CONFIDENCE",
            "weight": pen,
            "label": f'-{pen:.2f}',
        })

    for pol in policies:
        if pol["status"] == "unknown":
            continue
        nodes.append({
            "id": pol["id"],
            "kind": "policy",
            "label": pol["id"],
            "meta": {
                "type": pol["type"],
                "status": pol["status"],
                "description": pol.get("description", ""),
                "explanation": pol.get("explanation", ""),
                "expected": pol.get("expected", ""),
                "value": pol.get("value"),
            },
        })
        edges.append({
            "source": pol["id"],
            "target": "DECISION",
            "kind": "violates" if pol["status"] == "violated" else "satisfies",
            "relation": "CONSTRAINS",
            "weight": 1.0,
            "label": pol["status"] if pol["status"] == "violated" else "",
        })
    return {"nodes": nodes, "edges": edges}
