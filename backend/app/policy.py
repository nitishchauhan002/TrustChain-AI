import yaml
from functools import lru_cache
from . import config


@lru_cache(maxsize=1)
def load() -> dict:
    with open(config.POLICY_PATH, "r", encoding="utf-8") as f:
        return yaml.safe_load(f)


def evaluate(metrics: dict) -> list[dict]:
    """Each policy returns passed / violated / unknown (metric unavailable)."""
    out = []
    for p in load()["policies"]:
        val = metrics.get(p["metric"])
        op_sym = ">=" if p["op"] == "gte" else "<="
        expected = f"{op_sym} {p['value']}"
        if val is None:
            status = "unknown"
            explanation = f"Cannot evaluate {p['id']}: required metric '{p['metric']}' is unavailable."
        elif p["op"] == "gte":
            status = "passed" if val >= p["value"] else "violated"
            cmp_word = "meets" if status == "passed" else "is below"
            explanation = f"Observed {p['metric']} ({val:.3f}) {cmp_word} required minimum {p['value']}."
        else:
            status = "passed" if val <= p["value"] else "violated"
            cmp_word = "is within" if status == "passed" else "exceeds"
            explanation = f"Observed {p['metric']} ({val:.3f}) {cmp_word} maximum allowed {p['value']}."
        out.append({
            "id": p["id"],
            "description": p["description"],
            "type": p["type"],
            "metric": p["metric"],
            "value": None if val is None else round(float(val), 3),
            "threshold": p["value"],
            "op": p["op"],
            "expected": expected,
            "status": status,
            "explanation": explanation,
        })
    return out
