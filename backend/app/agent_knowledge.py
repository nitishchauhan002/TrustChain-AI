"""Structured, factual TrustChain AI knowledge base for TrustBot.
All facts match the actual backend engine, policy YAML, audit ledger, and UI."""
from __future__ import annotations

KNOWLEDGE_SECTIONS: dict[str, dict] = {
    "overview": {
        "title": "What TrustChain AI Does",
        "keywords": ["what is", "project", "trustchain", "overview", "how does", "work", "feature", "prototype", "kaise kaam"],
        "summary": (
            "TrustChain AI is a Self-Auditing AI Decision Engine prototype for loan assessment (SNH-AI-05). "
            "Every application flows through a deterministic 6-stage lifecycle: evidence collection with source provenance, "
            "conflict and missing-information detection, reliability-weighted logistic risk prediction, calibrated confidence estimation, "
            "hard/soft YAML policy evaluation, and an immutable SHA-256 hash-chained audit block—followed by post-outcome error attribution and online learning."
        ),
        "facts": [
            "Three possible verdicts: APPROVE, REJECT, or REFER_TO_HUMAN (Human Review Required).",
            "TrustChain AI is an educational/hackathon decision-support prototype, not a regulatory-certified underwriting system.",
            "Groq LLM (default openai/gpt-oss-120b) only analyzes free-text underwriter notes and is strictly tagged 'inferred' at 0.50 reliability; it cannot override rules or set scores directly.",
        ],
    },
    "application_guide": {
        "title": "How to Submit a Loan Application",
        "keywords": ["apply", "application", "form", "fill", "submit", "loan amount", "tenure", "bharna", "madad", "guide", "lakh", "salary", "income"],
        "summary": (
            "Open 'New Decision' to enter applicant details or test one of four built-in sample scenarios "
            "(Clean applicant, Conflicting evidence, Missing information, Policy violation). Zero is preserved as a valid value; blank optional fields are treated as missing."
        ),
        "fields": {
            "applicant_name": "Required full name (1–80 chars; never sent to Groq).",
            "requested_amount": "Required loan amount in INR (> 0, e.g., 300000 for 3 lakh).",
            "tenure_months": "Required repayment duration in whole months (3–360, default 36).",
            "stated_income": "Optional monthly income in INR (>= 0) paired with Income Proof Type (Salary Slip 0.85 or Self-Declared 0.50).",
            "bank_avg_income": "Optional average monthly bank deposits in INR (>= 0, Bank Statement reliability 0.90).",
            "existing_emi": "Optional existing monthly EMI obligations in INR (>= 0).",
            "credit_score": "Optional integer credit bureau score (300–900, Credit Bureau reliability 0.95).",
            "employment_years": "Optional employment duration in decimal years (0–50; e.g., 0.5 equals 6 months) paired with HR Letter (0.60) or Self-Declared (0.50).",
            "bounced_cheques": "Optional integer count of recent cheque failures (0–100, Bank Statement reliability 0.90).",
            "notes": "Optional free-text underwriter observations (up to 2,000 chars) analyzed by Groq LLM or deterministic keyword fallback.",
        },
    },
    "scoring_math": {
        "title": "Repayment Probability & Scoring Formula",
        "keywords": ["repayment", "probability", "score", "emi", "logit", "calculate", "math", "formula", "p_repay", "affordability", "kyun", "kya"],
        "summary": (
            "The model computes monthly EMI at an assumed 12% annual interest rate, evaluates normalized feature components "
            "(credit, affordability, employment, banking, notes), pulls each raw component toward neutral 0.5 proportionally to source reliability, "
            "and combines them via weighted log-odds z = bias + sum(weight_f * (effective_f - 0.5)) passed through sigmoid(z)."
        ),
        "facts": [
            "Initial parameters (v0): bias=0.2; weights: credit=3.0, affordability=2.4, employment=1.6, banking=0.8, notes=0.4.",
            "When both stated_income and bank_avg_income are supplied, affordability uses the conservative minimum while retaining the higher claim as role='cross_check' so it is never double-counted.",
            "Approval probability threshold >= 0.62 (SCORE_HIGH); rejection threshold <= 0.40 (SCORE_LOW); 0.40 < p < 0.62 refers as SCORE_BORDERLINE.",
        ],
    },
    "confidence_vs_probability": {
        "title": "Decision Confidence vs. Repayment Probability & Calibration",
        "keywords": ["confidence", "repayment", "calibrated", "uncalibrated", "uncertainty", "threshold", "55%", "bharosa", "percent"],
        "summary": (
            "Repayment probability answers 'How likely is the borrower to repay?', whereas Decision Confidence answers "
            "'How sure is the system in taking an automated decision?' Raw confidence multiplies prediction certainty max(p, 1-p) "
            "by the Reliability Adjustment Factor (0.5 + 0.5 * avg_reliability), then subtracts conflict and missing-information penalties."
        ),
        "facts": [
            "Minimum confidence required for automation is 55% (0.55); below 55% triggers REFER_TO_HUMAN (LOW_CONFIDENCE).",
            "Statistical calibration uses bin-wise shrinkage toward observed accuracy only once >= 8 non-hard-policy outcomes exist in that 10% bin; otherwise status explicitly shows 'Insufficient historical outcomes' (Uncalibrated).",
            "Evidence Quality (High / Moderate / Low) evaluates data completeness, scored trust, and conflicts separately from policy rules.",
        ],
    },
    "source_reliability": {
        "title": "Source Reliability & Provenance Aggregation",
        "keywords": ["reliability", "trust", "source", "provenance", "salary slip", "hr letter", "bureau", "self declared", "0.84", "breakdown"],
        "summary": (
            "Initial source reliabilities: credit_bureau=0.95, bank_statement=0.90, salary_slip=0.85, hr_letter=0.60, self_declared=0.50, notes_inferred=0.50. "
            "Average Source Reliability averages trust weighted by feature weight across role='scored' evidence only; role='cross_check' and role='input' fields are transparently listed as excluded in the Source Reliability Breakdown."
        ),
        "facts": [
            "Declared proof types (Salary Slip, HR Letter) represent recorded document trust weights—not independent authentication.",
            "Source reliabilities update online after real outcomes arrive (clamped within [0.20, 0.99]).",
        ],
    },
    "conflicts_and_missing": {
        "title": "Evidence Conflicts & Missing Information",
        "keywords": ["conflict", "mismatch", "contradiction", "missing", "penalty", "gap", "bounced", "cheque", "income mismatch"],
        "summary": (
            "Three deterministic conflict rules run on structured evidence: C-INCOME (stated vs. bank income differs by > 25%), "
            "C-SCORE-BEHAVIOUR (credit_score >= 700 with bounced_cheques >= 2), and C-TENURE-INCOME (employment_years < 1 with stated_income >= 100,000). "
            "Conflict penalty equals min(0.30, sum(severity) * 0.10)."
        ),
        "facts": [
            "Critical missing fields (-0.25 confidence each): missing credit_score or missing both income figures; critical missing triggers REFER_TO_HUMAN (CRITICAL_MISSING).",
            "Important missing fields (-0.06 confidence each): missing existing_emi, employment_years, bounced_cheques, or bank_avg_income.",
            "reconcile_notes_gaps() separates structured missing fields from Groq note-level verification suggestions.",
        ],
    },
    "policies": {
        "title": "Lending Policy Rules (Hard vs. Soft)",
        "keywords": ["policy", "policies", "hard", "soft", "reject", "rule", "violation", "minimum", "emi ratio", "credit score"],
        "summary": (
            "Policies are defined deterministically in backend/app/policies.yaml (version 2026.12). "
            "Hard violations always trigger REJECT (HARD_POLICY) regardless of score; soft violations trigger REFER_TO_HUMAN (SOFT_POLICY). Unavailable metrics evaluate to 'unknown'."
        ),
        "facts": [
            "Hard rules: P-CREDIT-MIN (credit_score >= 600), P-INCOME-MIN (income >= 15,000), P-EMI-RATIO (emi_ratio <= 0.50).",
            "Soft rules: P-LOAN-MULTIPLE (loan_multiple <= 60), P-BOUNCES (bounced_cheques <= 3).",
            "Decision priority order: 1) Hard Policy -> 2) Critical Missing -> 3) Low Confidence (<0.55) -> 4) Soft Policy -> 5) High/Low/Borderline Score.",
        ],
    },
    "evidence_graph": {
        "title": "Interactive Evidence Provenance Graph",
        "keywords": ["graph", "node", "edge", "visual", "diagram", "evidence graph"],
        "summary": (
            "The Evidence Graph maps Source nodes -> Evidence nodes -> Policy & Decision nodes, plus dashed contradiction edges between conflicting evidence. "
            "Every node and conflict edge is clickable in the UI to inspect raw/effective values, weights, severities, and verification actions."
        ),
    },
    "whatif": {
        "title": "What-If Dry-Run Counterfactual Analysis",
        "keywords": ["what if", "what-if", "whatif", "hypothetical", "change", "increase", "reduce", "improve", "agar", "badha"],
        "summary": (
            "POST /v1/whatif evaluates hypothetical changes in a strict dry run using the original decision's model snapshot (params_used) "
            "when a decision_id is attached. It never writes to SQLite, never modifies the audit ledger, and never updates model weights."
        ),
    },
    "audit_ledger": {
        "title": "Tamper-Evident SHA-256 Audit Ledger",
        "keywords": ["audit", "ledger", "hash", "chain", "tamper", "blockchain", "block", "verify"],
        "summary": (
            "Every DECISION and OUTCOME appends an immutable block chaining prev_hash | entry_type | decision_id | canonical_payload | created_at with SHA-256 from genesis (64 zeros). "
            "GET /v1/audit/verify recomputes the entire chain and identifies the exact sequence number if tampered."
        ),
    },
    "outcome_learning": {
        "title": "Outcome Feedback, Error Attribution & Online Learning",
        "keywords": ["outcome", "feedback", "attribution", "learning", "blame", "counterfactual", "repaid", "default", "late"],
        "summary": (
            "Analysts record actual outcomes (REPAID=1.0, LATE=0.3, DEFAULTED=0.0) once per decision inside an atomic SQLite transaction. "
            "The system attributes prediction error proportionally across score-pushing evidence, computes counterfactual sensitivity, and updates weights/bias/source reliability with inverse-step decay (LR_DECAY=0.005)."
        ),
    },
    "analytics_and_dataset": {
        "title": "Learning Analytics & Dataset Evaluation",
        "keywords": ["analytics", "dataset", "benchmark", "metrics", "roc", "auc", "brier", "ece", "csv", "sample"],
        "summary": (
            "Learning & Analytics tracks rolling accuracy, Brier score, log loss, ROC-AUC, ECE calibration reliability bins, and automated coverage separately from hard-policy overrides. "
            "Admin Dataset Evaluation runs CSV holdout evaluations and 3-seed isolated benchmarks while automatically bypassing Groq LLM calls."
        ),
    },
    "navigation": {
        "title": "Application Pages & Navigation",
        "keywords": ["where", "navigate", "page", "tab", "open", "kahan", "kaha", "menu", "section", "dashboard"],
        "summary": (
            "Primary sidebar pages: Overview (/overview), New Decision (/decide, with Overview, Evidence, Reasoning Path, Policies & Conflicts, Evidence Graph, What-If Analysis, Outcome & Learning, and Raw JSON Trace tabs), "
            "Audit Ledger (/ledger), Learning & Analytics (/learning), and Dataset Evaluation (/dataset, Admin only)."
        ),
    },
}


def retrieve_knowledge(query: str, page: str = "overview", max_sections: int = 4) -> list[dict]:
    """Select relevant grounded knowledge sections by word-aware keyword & page match."""
    import re
    q = (query or "").lower()
    words = set(re.findall(r"[a-z0-9_]+", q))
    scored: list[tuple[int, str, dict]] = []
    page_boost = {
        "overview": "overview",
        "decide": "application_guide",
        "ledger": "audit_ledger",
        "learning": "analytics_and_dataset",
        "dataset": "analytics_and_dataset",
        "login": "overview",
        "register": "overview",
    }
    boosted = page_boost.get(page, "overview")
    for key, sec in KNOWLEDGE_SECTIONS.items():
        score = 1 if key == boosted else 0
        for kw in sec["keywords"]:
            matched = (kw in q) if (" " in kw or len(kw) >= 7) else (kw in words)
            if matched:
                score += 4 if key == "overview" and kw in ("trustchain", "how does", "what is", "work") else (3 if len(kw) > 5 else 2)
        if score > 0:
            scored.append((score, key, sec))
    scored.sort(key=lambda x: x[0], reverse=True)
    selected = [{"id": k, **s} for _, k, s in scored[:max_sections]]
    if not any(item["id"] == "overview" for item in selected) and len(selected) < max_sections:
        selected.append({"id": "overview", **KNOWLEDGE_SECTIONS["overview"]})
    return selected
