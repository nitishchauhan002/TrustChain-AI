"""Allowlisted, strictly validated read-only agent tools for TrustBot.
Every tool reuses existing backend services, respects RBAC, minimizes PII, and never mutates state."""
from __future__ import annotations

import re
from typing import Any
from . import audit, config, dataset, engine, graph, metrics, policy, support
from .agent_knowledge import KNOWLEDGE_SECTIONS

_DECISION_ID_RE = re.compile(r"^[A-Za-z0-9._\-]{1,64}$")

ALLOWED_PAGES_ANALYST = {
    "overview": {"path": "/overview", "label": "Open Overview"},
    "decide": {"path": "/decide", "label": "Open New Decision"},
    "ledger": {"path": "/ledger", "label": "Open Audit Ledger"},
    "learning": {"path": "/learning", "label": "Open Learning & Analytics"},
    "evidence": {"path": "/decide", "tab": "evidence", "label": "View Evidence Table"},
    "reasoning": {"path": "/decide", "tab": "reasoning", "label": "View Reasoning Path"},
    "policies": {"path": "/decide", "tab": "policies", "label": "View Policies & Conflicts"},
    "graph": {"path": "/decide", "tab": "graph", "label": "Open Evidence Graph"},
    "whatif": {"path": "/decide", "tab": "whatif", "label": "Open What-If Analysis"},
    "outcome": {"path": "/decide", "tab": "outcome", "label": "Open Outcome & Learning"},
    "trace": {"path": "/decide", "tab": "trace", "label": "View JSON Trace"},
    "support": {"path": "/support", "label": "Open Customer Support"},
    "about": {"path": "/about", "label": "Open About Us"},
    "settings": {"path": "/settings", "label": "Open Profile & Settings"},
}
ALLOWED_PAGES_ADMIN = {
    **ALLOWED_PAGES_ANALYST,
    "dataset": {"path": "/dataset", "label": "Open Dataset Evaluation"},
    "admin_analytics": {"path": "/learning", "tab": "agent_analytics", "label": "Open Agent Monitoring"},
}


def _validate_decision_id(decision_id: Any) -> str:
    if not isinstance(decision_id, str) or not _DECISION_ID_RE.match(decision_id.strip()):
        raise ValueError("Invalid decision_id format")
    return decision_id.strip()


def _load_authorized_trace(decision_id: str, user: dict | None) -> tuple[dict, dict | None]:
    if not user:
        raise PermissionError("Authentication is required to access decision records.")
    did = _validate_decision_id(decision_id)
    dec = audit.get_entry(did, "DECISION")
    if not dec:
        raise LookupError(f"Decision '{did}' was not found.")
    out = audit.get_entry(did, "OUTCOME")
    return dec, out


def _sanitize_applicant(app_data: dict) -> dict:
    """Strip PII like applicant_name before passing context to Groq."""
    return {k: v for k, v in app_data.items() if k != "applicant_name"}


def get_application_guide() -> dict:
    sec = KNOWLEDGE_SECTIONS["application_guide"]
    return {
        "summary": sec["summary"],
        "fields": sec["fields"],
        "sample_scenarios": [
            "Clean applicant",
            "Conflicting evidence",
            "Missing information",
            "Policy violation",
        ],
        "note": "Users must review and explicitly click 'Apply Suggested Values' before any suggested input touches the form; applications are never submitted automatically.",
    }


def get_current_decision(decision_id: str, user: dict | None) -> dict:
    dec, out = _load_authorized_trace(decision_id, user)
    p = dec["payload"]
    conf = p.get("confidence", {})
    pred = p.get("prediction", {})
    return {
        "decision_id": dec["decision_id"],
        "created_at": p.get("created_at"),
        "source_kind": p.get("source_kind", "live"),
        "decision": p.get("decision"),
        "decision_reason": p.get("decision_reason"),
        "summary": p.get("summary"),
        "decision_detail": p.get("decision_detail", {}),
        "repayment_probability": pred.get("p_repay"),
        "default_probability": pred.get("default_probability"),
        "decision_confidence": conf.get("final"),
        "calibration_status": conf.get("calibration", {}).get("calibration_status"),
        "evidence_quality": p.get("evidence_quality", {}),
        "applicant_inputs": _sanitize_applicant(p.get("applicant", {})),
        "param_version": p.get("param_version"),
        "policy_version": p.get("policy_version"),
        "ledger_seq": dec["seq"],
        "has_outcome": out is not None,
        "outcome_actual": out["payload"].get("actual") if out else None,
    }


def explain_decision(decision_id: str, user: dict | None) -> dict:
    dec, out = _load_authorized_trace(decision_id, user)
    p = dec["payload"]
    conf = p.get("confidence", {})
    pred = p.get("prediction", {})
    return {
        "decision_id": dec["decision_id"],
        "decision": p.get("decision"),
        "decision_reason": p.get("decision_reason"),
        "summary": p.get("summary"),
        "decision_detail": p.get("decision_detail", {}),
        "repayment_probability": pred.get("p_repay"),
        "default_probability": pred.get("default_probability"),
        "decision_confidence": conf.get("final"),
        "prediction_certainty": conf.get("prediction_confidence"),
        "heuristic_confidence": conf.get("raw"),
        "calibration": conf.get("calibration", {}),
        "evidence_quality": p.get("evidence_quality", {}),
        "policies": p.get("policies", []),
        "conflicts": p.get("conflicts", []),
        "missing": p.get("missing", []),
        "structured_missing_information": p.get("structured_missing_information", []),
        "additional_verification_suggestions": p.get("additional_verification_suggestions", []),
        "analyst_guidance": p.get("analyst_guidance", []),
        "evidence": [
            {
                "id": e.get("id"),
                "field": e.get("field"),
                "raw_value": e.get("raw_value", e.get("value")),
                "source": e.get("source"),
                "method": e.get("method"),
                "role": e.get("role"),
                "reliability": e.get("reliability"),
                "contribution": e.get("contribution"),
            }
            for e in p.get("evidence", [])
        ],
        "notes_analysis": {
            "method": p.get("notes_analysis", {}).get("extraction_method"),
            "score": p.get("notes_analysis", {}).get("score"),
            "risk_factors": p.get("notes_analysis", {}).get("risk_factors", []),
            "positive_factors": p.get("notes_analysis", {}).get("positive_factors", []),
            "contradictions": p.get("notes_analysis", {}).get("contradictions", []),
        },
        "outcome": (
            {
                "actual": out["payload"].get("actual"),
                "correct": out["payload"].get("correct"),
                "attribution": out["payload"].get("attribution", {}),
            }
            if out
            else None
        ),
    }


def get_policy_rules() -> dict:
    loaded = policy.load()
    return {
        "version": loaded.get("version"),
        "thresholds": loaded.get("thresholds", {}),
        "policies": loaded.get("policies", []),
    }


def get_confidence_breakdown(decision_id: str, user: dict | None) -> dict:
    dec, _ = _load_authorized_trace(decision_id, user)
    p = dec["payload"]
    conf = p.get("confidence", {})
    return {
        "decision_id": dec["decision_id"],
        "prediction_confidence": conf.get("prediction_confidence"),
        "heuristic_raw": conf.get("raw"),
        "calibrated": conf.get("calibrated"),
        "final": conf.get("final"),
        "avg_reliability": conf.get("avg_reliability"),
        "reliability_factor": conf.get("reliability_factor"),
        "conflict_penalty": conf.get("conflict_penalty"),
        "missing_penalty": conf.get("missing_penalty"),
        "calibration": conf.get("calibration", {}),
        "evidence_quality": p.get("evidence_quality", {}),
        "reliability_breakdown": p.get("reliability_breakdown", {}),
    }


def get_evidence_conflicts(decision_id: str, user: dict | None) -> dict:
    dec, _ = _load_authorized_trace(decision_id, user)
    p = dec["payload"]
    return {
        "decision_id": dec["decision_id"],
        "conflicts": p.get("conflicts", []),
        "missing": p.get("missing", []),
        "structured_missing_information": p.get("structured_missing_information", []),
        "additional_verification_suggestions": p.get("additional_verification_suggestions", []),
        "analyst_guidance": p.get("analyst_guidance", []),
    }


def get_evidence_graph_summary(decision_id: str, user: dict | None) -> dict:
    dec, _ = _load_authorized_trace(decision_id, user)
    p = dec["payload"]
    g = p.get("graph") or graph.build(
        p["decision"],
        p["prediction"]["p_repay"],
        p["evidence"],
        p["policies"],
        p["conflicts"],
        p.get("missing"),
    )
    nodes = g.get("nodes", [])
    edges = g.get("edges", [])
    conflict_edges = [e for e in edges if e.get("meta", {}).get("conflict_id")]
    return {
        "decision_id": dec["decision_id"],
        "node_counts_by_kind": {
            k: sum(1 for n in nodes if n.get("kind") == k)
            for k in sorted({n.get("kind", "unknown") for n in nodes})
        },
        "edge_count": len(edges),
        "conflict_edges": [
            {
                "conflict_id": ce["meta"].get("conflict_id"),
                "source": ce.get("source"),
                "target": ce.get("target"),
                "severity": ce["meta"].get("severity"),
                "explanation": ce["meta"].get("explanation"),
                "suggested_action": ce["meta"].get("suggested_action"),
            }
            for ce in conflict_edges
        ],
    }


def get_audit_integrity_status() -> dict:
    return audit.verify()


def get_model_information() -> dict:
    params = engine.get_params()
    return {
        "model_version": config.MODEL_VERSION,
        "algorithm_version": config.ALGORITHM_VERSION,
        "trace_schema_version": config.TRACE_SCHEMA_VERSION,
        "policy_version": policy.load().get("version"),
        "param_version": params.get("version"),
        "weights": params.get("weights"),
        "reliability": params.get("reliability"),
        "notes_llm_enabled": bool(config.LLM_ENABLED and config.GROQ_API_KEY and config.LLM_PROVIDER == "groq"),
        "notes_llm_model": config.LLM_MODEL,
        "agent_llm_model": config.AGENT_MODEL,
    }


def get_analytics_summary() -> dict:
    m = metrics.compute()
    overall = m.get("overall", {})
    return {
        "overall": overall,
        "live": m.get("live", {}),
        "calibration_bins_populated": sum(1 for b in m.get("calibration_bins", []) if b.get("count", 0) > 0),
        "model_param_version": m.get("current_params", {}).get("version"),
    }


def get_dataset_evaluation_summary(user: dict | None) -> dict:
    if not user or user.get("role") != "admin":
        raise PermissionError("Dataset evaluation telemetry is restricted to admin accounts.")
    m = metrics.compute()
    return {
        "sample_dataset_available": dataset.SAMPLE.exists(),
        "imported_metrics": m.get("imported", {}),
        "simulated_metrics": m.get("simulated", {}),
        "note": "Dataset Evaluation runs isolated holdout & 3-seed CV evaluations without calling Groq.",
    }


def get_navigation_help(page: str | None, user: dict | None) -> dict:
    allowed = ALLOWED_PAGES_ADMIN if (user and user.get("role") == "admin") else ALLOWED_PAGES_ANALYST
    norm = (page or "overview").strip().lower()
    target = allowed.get(norm)
    return {
        "requested_page": norm,
        "matched": target,
        "available_destinations": [
            {"key": k, **v} for k, v in allowed.items()
        ],
    }


def search_help_center(query: str = "", category: str = "") -> dict:
    matches = support.search_help(query=query, category=category)
    return {
        "count": len(matches),
        "articles": [
            {"id": a["id"], "category": a["category_label"], "title": a["title"], "summary": a["summary"]}
            for a in matches[:5]
        ],
    }


def get_support_ticket_status(ticket_id: str | None, user: dict | None) -> dict:
    if not user:
        raise PermissionError("Authentication is required to view support tickets.")
    if ticket_id:
        t = support.get_ticket(ticket_id.strip().upper(), user)
        return {
            "ticket_id": t["ticket_id"],
            "subject": t["subject"],
            "status": t["status"],
            "priority": t["priority"],
            "updated_at": t["updated_at"],
            "message_count": len(t.get("messages", [])),
        }
    tickets = support.list_user_tickets(user["username"])
    return {
        "count": len(tickets),
        "tickets": [
            {"ticket_id": t["ticket_id"], "subject": t["subject"], "status": t["status"], "priority": t["priority"], "updated_at": t["updated_at"]}
            for t in tickets[:5]
        ],
    }


def prepare_decision_report(decision_id: str, user: dict | None) -> dict:
    dec, _ = _load_authorized_trace(decision_id, user)
    return {
        "ready": True,
        "decision_id": dec["decision_id"],
        "requires_confirmation": True,
        "download_path": f"/v1/decisions/{dec['decision_id']}/report.pdf",
        "decision": dec["payload"].get("decision"),
    }


def run_confirmed_what_if_analysis(decision_id: str, changes: dict[str, Any], user: dict | None) -> dict:
    """Execute strict dry-run counterfactual using original decision snapshot without mutating ledger or params."""
    dec, _ = _load_authorized_trace(decision_id, user)
    orig_payload = dec["payload"]
    base = dict(orig_payload.get("applicant", {}))
    changed = dict(base)
    allowed_keys = {
        "requested_amount", "tenure_months", "stated_income", "income_source",
        "credit_score", "bank_avg_income", "existing_emi", "employment_years",
        "employment_source", "bounced_cheques", "notes",
    }
    clean_changes: dict[str, Any] = {}
    for k, v in (changes or {}).items():
        if k in allowed_keys:
            changed[k] = v
            clean_changes[k] = v
    params_override = None
    if "params_used" in orig_payload:
        params_override = {**orig_payload["params_used"], "version": orig_payload.get("param_version", 0)}
    notes_override = orig_payload.get("notes_analysis")
    base_res = engine.decide(base, actor=user["username"], dry_run=True, params_override=params_override, notes_override=notes_override)
    mod_res = engine.decide(changed, actor=user["username"], dry_run=True, params_override=params_override, notes_override=notes_override if changed.get("notes") == base.get("notes") else None)
    return {
        "decision_id": dec["decision_id"],
        "dry_run": True,
        "ledger_mutated": False,
        "changes": clean_changes,
        "base": {
            "requested_amount": base.get("requested_amount"),
            "credit_score": base.get("credit_score"),
            "existing_emi": base.get("existing_emi"),
            "p_repay": base_res["prediction"]["p_repay"],
            "confidence": base_res["confidence"]["final"],
            "decision": base_res["decision"],
        },
        "modified": {
            "requested_amount": changed.get("requested_amount"),
            "credit_score": changed.get("credit_score"),
            "existing_emi": changed.get("existing_emi"),
            "p_repay": mod_res["prediction"]["p_repay"],
            "confidence": mod_res["confidence"]["final"],
            "decision": mod_res["decision"],
        },
    }


TOOLS_SCHEMA: list[dict] = [
    {
        "type": "function",
        "function": {
            "name": "get_application_guide",
            "description": "Get official loan application field definitions, ranges, source options, and safe guidance rules.",
            "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_current_decision",
            "description": "Retrieve the high-level summary and inputs of an authorized decision record.",
            "parameters": {
                "type": "object",
                "properties": {"decision_id": {"type": "string", "description": "The decision ID, e.g. D-1a2b3c4d."}},
                "required": ["decision_id"],
                "additionalProperties": False,
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "explain_decision",
            "description": "Retrieve full deterministic verdict, trigger, probability, confidence, policies, conflicts, evidence, and outcome attribution for a decision.",
            "parameters": {
                "type": "object",
                "properties": {"decision_id": {"type": "string"}},
                "required": ["decision_id"],
                "additionalProperties": False,
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_policy_rules",
            "description": "Get all active deterministic hard and soft lending policies and automation confidence thresholds.",
            "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_confidence_breakdown",
            "description": "Get detailed confidence decomposition, calibration status, evidence quality, and source reliability breakdown for a decision.",
            "parameters": {
                "type": "object",
                "properties": {"decision_id": {"type": "string"}},
                "required": ["decision_id"],
                "additionalProperties": False,
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_evidence_conflicts",
            "description": "Get detected evidence conflicts, missing structured fields, and analyst guidance for a decision.",
            "parameters": {
                "type": "object",
                "properties": {"decision_id": {"type": "string"}},
                "required": ["decision_id"],
                "additionalProperties": False,
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_evidence_graph_summary",
            "description": "Get summary of nodes, edges, and conflict edges in the Evidence Provenance Graph for a decision.",
            "parameters": {
                "type": "object",
                "properties": {"decision_id": {"type": "string"}},
                "required": ["decision_id"],
                "additionalProperties": False,
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_audit_integrity_status",
            "description": "Verify the SHA-256 hash-chained audit ledger integrity and block length.",
            "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_model_information",
            "description": "Get model version, current learned weights, source reliabilities, and Groq configuration flags.",
            "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_analytics_summary",
            "description": "Get aggregate prediction metrics, automated coverage, and calibration bin summary.",
            "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_dataset_evaluation_summary",
            "description": "Admin only: get dataset evaluation and sample CSV summary.",
            "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_navigation_help",
            "description": "Get authorized UI navigation destinations for TrustChain AI.",
            "parameters": {
                "type": "object",
                "properties": {"page": {"type": "string"}},
                "additionalProperties": False,
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "search_help_center",
            "description": "Search official TrustChain AI Help Center articles for troubleshooting, voice help, and product guidance.",
            "parameters": {
                "type": "object",
                "properties": {"query": {"type": "string"}, "category": {"type": "string"}},
                "additionalProperties": False,
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_support_ticket_status",
            "description": "Check the authenticated user's own support tickets or a specific ticket ID.",
            "parameters": {
                "type": "object",
                "properties": {"ticket_id": {"type": "string"}},
                "additionalProperties": False,
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "prepare_decision_report",
            "description": "Prepare a downloadable deterministic PDF Decision Intelligence Report confirmation link.",
            "parameters": {
                "type": "object",
                "properties": {"decision_id": {"type": "string"}},
                "required": ["decision_id"],
                "additionalProperties": False,
            },
        },
    },
]


ALLOWED_TOOL_NAMES = {t["function"]["name"] for t in TOOLS_SCHEMA}


def execute_tool(name: str, args: dict[str, Any] | None, *, user: dict | None, default_decision_id: str | None = None) -> dict:
    if name not in ALLOWED_TOOL_NAMES:
        raise ValueError(f"Tool '{name}' is not allowed.")
    params = args if isinstance(args, dict) else {}

    def _did() -> str:
        val = params.get("decision_id") or default_decision_id
        if not val:
            raise ValueError("No decision_id is currently selected.")
        return val

    if name == "get_application_guide":
        return get_application_guide()
    if name == "get_current_decision":
        return get_current_decision(_did(), user)
    if name == "explain_decision":
        return explain_decision(_did(), user)
    if name == "get_policy_rules":
        return get_policy_rules()
    if name == "get_confidence_breakdown":
        return get_confidence_breakdown(_did(), user)
    if name == "get_evidence_conflicts":
        return get_evidence_conflicts(_did(), user)
    if name == "get_evidence_graph_summary":
        return get_evidence_graph_summary(_did(), user)
    if name == "get_audit_integrity_status":
        return get_audit_integrity_status()
    if name == "get_model_information":
        return get_model_information()
    if name == "get_analytics_summary":
        return get_analytics_summary()
    if name == "get_dataset_evaluation_summary":
        return get_dataset_evaluation_summary(user)
    if name == "get_navigation_help":
        return get_navigation_help(params.get("page"), user)
    if name == "search_help_center":
        return search_help_center(str(params.get("query") or ""), str(params.get("category") or ""))
    if name == "get_support_ticket_status":
        return get_support_ticket_status(params.get("ticket_id"), user)
    if name == "prepare_decision_report":
        return prepare_decision_report(_did(), user)
    raise ValueError(f"Unhandled tool: {name}")
