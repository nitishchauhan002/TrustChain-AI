# TrustChain AI 3.0 — Self-Auditing AI Decision Intelligence Platform

> **"Conversational Intelligence. Transparent Decisions. Accountable AI."**  
> **Hackathon:** SpectoV National Hackathon (SNH'26) · **Problem Statement ID:** SNH-AI-05 · **Domain:** Loan Approval & Financial Decision Intelligence  
> **Live App:** https://trust-chain-ai-gamma.vercel.app · **Live API & Docs:** https://trustchain-ai-production-99d4dc89.up.railway.app/docs · **Pitch Deck:** [TrustChain-AI-Pitch-Deck.pptx](DOC/TrustChain-AI-Pitch-Deck.pptx)  
> **Architecture & Security:** [AGENT_ARCHITECTURE.md](AGENT_ARCHITECTURE.md) · [SECURITY.md](SECURITY.md) · [FINAL_VERIFICATION.md](FINAL_VERIFICATION.md) · [HACKATHON_DEMO.md](HACKATHON_DEMO.md)

> [!IMPORTANT]
> **Prototype Disclaimer:** TrustChain AI is an educational and hackathon decision-support prototype. It is **not** a validated, regulatory-certified, or authorized real-world lending or underwriting system.

---

## 1. Problem Statement & Core Solution

Traditional AI loan decision systems often behave as opaque black boxes, returning bare verdicts (`APPROVE` / `REJECT`) without exposing evidence provenance, conflicting signals, uncertainty estimates, policy overrides, or feedback loops.

TrustChain AI implements a complete, deterministic, auditable decision lifecycle:

```
Evidence Collection → Source Provenance → Evidence Evaluation → Conflict Detection
  → Missing Information Detection → Risk Prediction → Confidence Estimation
  → Policy Evaluation → Final Decision → Hash-Chained Audit Trail
  → Actual Outcome → Error Attribution → Online Learning
```

Every decision explains:
1. **What** was decided (`APPROVE`, `REJECT`, or `REFER_TO_HUMAN`) and **why**.
2. **Which evidence** influenced the prediction, its **originating source**, and whether it was **observed** or **inferred**.
3. **How reliable** each source is, and how reliability discounts low-trust signals.
4. **What conflicts** or **missing information** reduced decision confidence.
5. **Which policy rules** (`hard` or `soft`) passed, violated, or were `unknown`.
6. **Whether the prediction was right** after the real outcome arrived, which evidence misled the model, and **how the model updated itself**.

---

## 2. System Architecture & Technology Stack

| Layer | Technologies |
|---|---|
| **Backend API** | Python 3.10+, FastAPI, Pydantic v2, PyYAML, `httpx`, `pypdf`, `reportlab`, `Pillow`, `python-multipart`, SQLite (WAL mode) |
| **Decision & Learning** | Deterministic logistic scoring model, bin-wise confidence calibration, online log-loss gradient ascent, optional Groq LLM note extraction (`openai/gpt-oss-120b`) + TrustBot 3.0 conversational agent with automatic deterministic fallback |
| **Authentication & Security** | Scrypt password hashing, HMAC-SHA256 signed tokens, `HttpOnly` session cookies + double-submit CSRF protection (`X-CSRF-Token`), Bearer & optional `X-API-Key` support, login brute-force lockout, RBAC (`admin`, `analyst`) |
| **Frontend** | React 18.3, TypeScript 5.5, Vite 7.3, CSS design system, custom SVG charts & interactive SVG evidence graph |
| **Deployment** | Vercel (SPA + `/api/*` rewrite), Railway (Docker on port `8000` + optional persistent `/srv/data` volume), Docker Compose, Nginx |

---

## 3. Core Decision Engine Mathematics

### 3.1 Evidence & Source Provenance
Supported evidence sources and initial reliability weights (`backend/app/config.py`):

| Source | Initial Reliability | Method |
|---|---|---|
| `credit_bureau` | `0.95` | `observed` |
| `bank_statement` | `0.90` | `observed` |
| `salary_slip` | `0.85` | `observed` |
| `hr_letter` | `0.60` | `observed` |
| `self_declared` | `0.50` | `observed` |
| `notes_inferred` | `0.50` | `inferred` |

When both `stated_income` and `bank_avg_income` are provided, affordability conservatively uses the lower figure while retaining the higher figure as `role: "cross_check"` (never double-counted in scoring).

### 3.2 Logistic Scoring & EMI Calculation
- **Monthly EMI (12% p.a. assumed interest rate):**
  $$r = \frac{0.12}{12}, \quad \text{EMI} = \text{amount} \cdot \frac{r (1 + r)^m}{(1 + r)^m - 1}$$
- **Reliability-Weighted Effective Component:**
  $$\text{effective}_f = 0.5 + (\text{component}_f - 0.5) \times \text{reliability}_{\text{source}}$$
- **Logit & Repayment Probability:**
  $$z = \text{bias} + \sum_f w_f \cdot (\text{effective}_f - 0.5), \quad p(\text{repay}) = \sigma(z)$$
- **Initial Parameters:** `bias = 0.2`, weights: `credit = 3.0`, `affordability = 2.4`, `employment = 1.6`, `banking = 0.8`, `notes = 0.4`.

### 3.3 Conflict & Missing Information Detection
- **Conflicts (`detect_conflicts`):**
  - `C-INCOME`: Stated vs. bank-statement income differs by `> 25%` (works safely even if one value is `0`).
  - `C-SCORE-BEHAVIOUR`: `credit_score >= 700` while `bounced_cheques >= 2`.
  - `C-TENURE-INCOME`: `employment_years < 1` while `stated_income >= 100,000`.
- **Missing Information (`detect_missing`):**
  - **Critical (`-0.25` confidence each):** Missing `credit_score`, or missing both income figures.
  - **Important (`-0.06` confidence each):** Missing `existing_emi`, `employment_years`, `bounced_cheques`, or `bank_avg_income`.

### 3.4 Confidence Estimation vs. Repayment Probability
- `p(repay)` answers: *"How likely is this applicant to repay?"*
- `confidence` answers: *"How sure is the system in this assessment?"*
- **Raw Confidence:**
  $$\text{base} = 0.5 + 0.5 \cdot |p - 0.5| \cdot 2$$
  $$\text{raw} = \text{clamp}_{[0.05, 0.99]}\big(\text{base} \cdot (0.5 + 0.5 \cdot \overline{\text{reliability}}) - \text{conflict\_pen} - \text{missing\_pen}\big)$$
  where `conflict_pen = min(0.30, sum(severity) * 0.10)`.
- **Calibration:** Bin-wise shrinkage toward observed model prediction accuracy once at least **8 eligible (non-hard-override) outcomes** exist in that 10% bin; otherwise explicitly reported as `Insufficient historical outcomes` (never masquerading heuristic scores as statistical calibration).
- **Confidence Separation:** Distinguishes **Prediction Certainty** (`max(p, 1-p)`), **Evidence Quality** (completeness, reliability, conflicts, missingness), **Heuristic Score**, **Calibrated Confidence**, **Policy Certainty**, and **Decision Confidence** (hard rule rejections apply a `0.85` action certainty floor without altering prediction certainty).

### 3.5 Policy Evaluation & Decision Priority (`backend/app/policies.yaml`)
Rules:
- `P-CREDIT-MIN` (`hard`): `credit_score >= 600`
- `P-INCOME-MIN` (`hard`): `income >= 15,000`
- `P-EMI-RATIO` (`hard`): `emi_ratio <= 0.50`
- `P-LOAN-MULTIPLE` (`soft`): `loan_multiple <= 60`
- `P-BOUNCES` (`soft`): `bounced_cheques <= 3`

Unavailable metrics evaluate to `unknown` (never an artificial `passed`).

**Decision Priority:**
1. Hard policy violation → `REJECT` (`HARD_POLICY`)
2. Critical missing info → `REFER_TO_HUMAN` (`CRITICAL_MISSING`)
3. Calibrated confidence `< 0.55` → `REFER_TO_HUMAN` (`LOW_CONFIDENCE`)
4. Soft policy violation → `REFER_TO_HUMAN` (`SOFT_POLICY`)
5. `p(repay) >= 0.62` → `APPROVE` (`SCORE_HIGH`)
6. `p(repay) <= 0.40` → `REJECT` (`SCORE_LOW`)
7. Otherwise → `REFER_TO_HUMAN` (`SCORE_BORDERLINE`)

---

## 4. Outcome Feedback, Attribution & Online Learning

- **Targets:** `REPAID = 1.0`, `DEFAULTED = 0.0`, `LATE = 0.3` (fractional target).
- **One outcome per decision:** Duplicate submissions return `409 Conflict`. Outcome recording, parameter updates, calibration updates, and ledger append run inside a single serialized SQLite transaction (`BEGIN IMMEDIATE`).
- **Online Gradient Update (`feedback.learn`):**
  - `err = y - p`
  - `weight_f += 0.8 * err * deviation_f` (clamped `[0.05, 8.0]`)
  - `bias += 0.3 * err`
  - `reliability_source += 0.05 * err * weight_f * (component_f - 0.5)` (clamped `[0.20, 0.99]`)
- **Historical Immutability:** Original decision traces (`params_used`, predictions, evidence) are immutable; counterfactuals reconstruct `p_repay_without` from the original snapshot and distinguish score-only counterfactuals from policy overrides.

---

## 5. Tamper-Evident Audit Ledger

Every `DECISION` and `OUTCOME` appends a SHA-256 hash-chained block (`prev_hash | entry_type | decision_id | canonical_payload | created_at`). `GET /v1/audit/verify` recomputes every block from genesis (`0` * 64) and reports the first broken sequence number on tampering.

> **Security Note:** This is a **tamper-evident** hash chain, not a decentralized blockchain. An attacker with full write access to the SQLite database file could rewrite the entire chain unless the head hash is periodically anchored externally.

---

## 6. Dataset Evaluation & Measured Results

### Bundled Benchmarks

#### 1. Bundled 400-Row Synthetic Portfolio (`backend/app/data/sample_loans.csv`)
Generated deterministically via `backend/scripts/generate_sample_loans.py --n 400 --seed 2026` using a non-linear hidden ground truth (banking bounce distress interacting with EMI ratio, inflated HR employment claims, stated-vs-bank income fraud penalty, missingness, and ~8% `LATE` outcomes).

Measured 3-seed isolated aggregate (`seeds=[42, 7, 101]`, `holdout=0.20`, `320` train / `80` holdout):

| Model | Brier ↓ | Log Loss ↓ | Pred Acc ↑ | Bal Acc ↑ | ROC-AUC ↑ | ECE ↓ |
|---|---:|---:|---:|---:|---:|---:|
| **TrustChain Learned (`online-logit-decay-v1`)** | **0.1789 ± 0.0102** | **0.5566 ± 0.0223** | **69.2% ± 6.2%** | **69.0% ± 6.3%** | **0.8104 ± 0.0556** | **0.1588 ± 0.0123** |
| **Frozen Initial Model** | 0.2121 ± 0.0175 | 0.6531 ± 0.0482 | 62.1% ± 5.1% | 64.1% ± 4.6% | 0.7096 ± 0.0704 | 0.1777 ± 0.0538 |
| **Trivial Training Baseline** | 0.2307 ± 0.0062 | 0.6880 ± 0.0023 | 59.6% ± 7.4% | 50.0% ± 0.0% | 0.5000 ± 0.0000 | 0.0697 ± 0.0849 |

#### 2. UCI German Credit Proxy Benchmark (`backend/german_trustchain.csv`)
Converted from UCI Statlog German Credit (`backend/scripts/convert_german_credit.py`) using documented proxy mappings (`A3` → proxy credit score, `A1` → proxy bounced cheques, `A7` → proxy employment years, `installment / rate` → proxy income). **These are proxy-derived benchmark features, not verified bureau/bank statements.**

Measured holdout results after fixing calibration isolation (excluding `HARD_POLICY` overrides from prediction-calibration history) and adding conservative step-size decay (`LR_DECAY = 0.005`, deterministic batch mode without LLM calls):

| Scope / Model | Brier ↓ | Log Loss ↓ | Pred Acc ↑ | Bal Acc ↑ | ROC-AUC ↑ | ECE ↓ | Auto Coverage | Outcome Agreement | Referral Rate |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Seed 42 — TrustChain Learned** | **0.1838** | **0.5473** | 71.5% (`143/200`) | **58.9%** | **0.6906** | **0.0697** | 74.0% (`148: 86 model / 62 policy`) | 48.6% (`72/148`; **`74.4%` model**) | 26.0% (`52`) |
| **Seed 42 — Frozen Initial** | 0.2080 | 0.6093 | 72.0% (`144/200`) | 50.2% | 0.4907 | 0.0908 | 63.5% (`127: 65 model / 62 policy`) | 44.1% (`56/127`; `73.8%` model) | 36.5% (`73`) |
| **Seed 42 — Trivial Baseline** | 0.2004 | 0.5905 | 72.5% (`145/200`) | 50.0% | 0.5000 | 0.0313 | 100% | – | 0.0% |
| **3-Seed Avg (42, 7, 101) — Learned** | **0.1914 ± 0.0054** | **0.5624 ± 0.0107** | 68.8% | **57.1%** | **0.7058 ± 0.0138** | **0.0778 ± 0.0067** | 73.0% | 52.5% | 27.0% |
| **3-Seed Avg (42, 7, 101) — Frozen** | 0.2205 ± 0.0088 | 0.6378 ± 0.0202 | 69.3% | 50.2% | 0.5127 ± 0.0212 | 0.1086 ± 0.0163 | 61.2% | 46.2% | 38.8% |

*Interpretation:*
- Excluding `HARD_POLICY` overrides from `calib_history` and applying `LR_DECAY = 0.005` resolved the previous ECE deterioration (`0.1173 → 0.0697` on `seed=42`, `0.0778` 3-seed avg vs `0.1086` frozen) and restored model-based automation (`0 → 86` automated model calls at `74.4%` agreement on `seed=42`).
- Hard policy `P-CREDIT-MIN` (`A34 → 540`) still flags 62 holdout cases as `REJECT` where only `8/62 (12.9%)` defaulted under UCI historical labels, demonstrating why policy compliance and repayment likelihood are separated throughout traces and dashboards.

---

## 7. Authentication & Role Permissions

| Role | Capabilities |
|---|---|
| **Analyst** | Create decisions, view traces, run dry-run what-if comparisons, record outcomes, inspect & verify audit ledger, view learning analytics |
| **Admin** | All Analyst capabilities + sample dataset download, CSV dataset import & holdout evaluation, synthetic portfolio simulation, system reset |

- In `development` mode (`TRUSTCHAIN_ENV=development`), open signup is enabled and the first registered user becomes `admin`.
- In `production` mode (`TRUSTCHAIN_ENV=production`), set `TRUSTCHAIN_SECRET`, `TRUSTCHAIN_CORS_ORIGINS`, `TRUSTCHAIN_ADMIN_USERNAME`, `TRUSTCHAIN_ADMIN_PASSWORD`, and keep `TRUSTCHAIN_ALLOW_FIRST_ADMIN=false` and `TRUSTCHAIN_OPEN_SIGNUP=false` (unless open analyst registration is intended).

---

## 8. API Endpoints

- `GET /` — Public service banner (`name`, `version`, `status`, `health_endpoint`, `docs_url`)
- `GET /health` · `GET /v1/public/meta` — Engine status, feature flags, product metadata
- `POST /v1/llm/check` — Explicit admin-only live Groq API connectivity check
- `POST /v1/auth/register` · `POST /v1/auth/login` · `POST /v1/auth/logout` · `GET /v1/auth/me`
- `POST /v1/decide` · `POST /v1/whatif` · `POST /v1/outcome` · `GET /v1/decisions/{id}/report.pdf`
- `POST /v1/documents/extract` — Validated PDF/image evidence preview (temp files deleted immediately)
- `GET /v1/trace/{id}` · `GET /v1/decisions` · `GET /v1/policies`
- `GET /v1/audit/ledger` · `GET /v1/audit/verify` · `GET /v1/audit/checkpoint` · `GET /v1/metrics`
- `GET /v1/dataset/sample` · `POST /v1/dataset/import` · `POST /v1/dataset/benchmark` · `POST /v1/simulate` · `POST /v1/reset` *(Admin only)*
- `GET /v1/agent/status` · `POST /v1/agent/chat` · `POST /v1/agent/chat/stream` · `POST /v1/agent/whatif-confirm` · `GET/POST/PATCH/DELETE /v1/agent/conversations` · `GET/DELETE /v1/agent/history` · `POST /v1/agent/feedback` · `POST /v1/agent/public-help`
- `GET /v1/admin/agent/analytics` · `GET/PUT /v1/admin/agent/config` *(Admin only)*
- `GET /v1/help/articles` · `POST /v1/support/contact` · `GET/POST /v1/support/tickets` · `GET /v1/support/tickets/{id}` · `POST /v1/support/tickets/{id}/messages` · `PATCH /v1/support/tickets/{id}/status` · `GET /v1/admin/support/tickets`
- `GET /v1/notifications` · `POST /v1/notifications/read` · `GET/PUT /v1/profile/preferences` · `PUT /v1/profile` · `POST /v1/profile/change-password`

---

## 9. Recent Reliability, UX & Production Updates

### Explainability, Data Precision & Decision Trace UX
- **Note vs. Structured Gap Reconciliation:** `reconcile_notes_gaps()` separates true missing structured fields (`structured_missing_information`) from qualitative `additional_verification_suggestions`, preventing false missing-data penalties.
- **Complementary Probability Alignment:** Preserves exact floating-point forecast complements (`raw_repayment_probability` + `raw_default_probability = 1.0`) paired with `complementaryPctPair()` so displayed 1-decimal percentages always total `100.0%`.
- **Fractional Employment Duration Precision & Hydration (`TC7-01`):** `employment_years` uses a decimal-safe input (`inputMode="decimal"`, wheel-scroll guard across numeric inputs, live `0.5 years — 6 months` conversion hint) and restores historical trace values accurately into both the application form and What-If comparisons.
- **Trigger-Exact Decision Wording & Guidance (`TC7-02`):** `_evaluate_trace()` emits `decision_basis`, `primary_trigger`, `hard_policy_violations`, `soft_policy_violations`, trigger-exact `model_vs_decision_note`, and conflict/rule-specific analyst actions.
- **Evidence Quality & Reliability Breakdowns (`TC7-03` – `TC7-05`):** Surfaces `evidence_consistency`, `quality_reason`, rating rules, responsive `₹` INR evidence table with Role & Provenance Legend, clickable Evidence Graph conflict edge details, and an explicit **Source Reliability Breakdown** showing `role == "scored"` weighted trust (`0.84`) while distinguishing excluded `cross_check` and `input` rows.

### Vercel ↔ Railway Production Architecture
- **Centralized API Configuration:** `frontend/src/config/api.ts` resolves `VITE_API_URL` (fallback `http://localhost:8000` locally), with `vercel.json` / `frontend/vercel.json` routing `/api/:path*` to Railway and SPA routes to `/index.html`.
- **Cross-Origin Auth & CSRF:** `frontend/src/api.ts` + `backend/app/auth.py` pair `sessionStorage` `Authorization: Bearer` tokens and `X-CSRF-Token` headers with `HttpOnly` `SameSite=None; Secure` cookies (in HTTPS production), enforced against explicit `TRUSTCHAIN_CORS_ORIGINS` without wildcards.
- **Railway Container & Persistent Storage:** `backend/Dockerfile` binds `uvicorn app.main:app --host 0.0.0.0 --port 8000`, `backend/railway.toml` configures the `/health` check, and `backend/app/config.py` automatically targets `RAILWAY_VOLUME_MOUNT_PATH/trustchain.db` when a Railway Volume is attached (overrideable via `TRUSTCHAIN_DB`).

See [`.env.example`](.env.example), [`backend/.env.example`](backend/.env.example), and [`frontend/.env.example`](frontend/.env.example) for environment variable templates.

### TrustChain AI 3.0 Platform & Agentic Capabilities
- **Public SaaS Website:** Responsive Landing Page (`/`), About Us (`/about`), Customer Support & searchable 11-category Help Center (`/support`, `/help`, `/faq`), and draft Privacy Policy (`/privacy`) & Terms of Use (`/terms`) pages.
- **TrustBot 3.0 Upgraded UX (`frontend/src/components/TrustBot.tsx`):** Secure custom JSX Markdown rendering (`MarkdownText.tsx`), SSE response streaming (`/v1/agent/chat/stream`), stop generation, concise/detailed mode, docked sidebar or floating resizable view, conversation list/create/rename/search/delete, 👍/👎 feedback, and expandable **Agent Activity** panel showing executed tools and measured latency.
- **Continuous Voice Conversation & Application Copilot:** Turn-based Web Speech API voice loop with live animated waveform, mute/unmute, pause/resume, speech rate slider, and echo-loop prevention. Understands conversational English/Hindi/Hinglish numbers (`three lakh`, `85 hazaar`) into an editable confirmation preview card (`Apply to Form`, `Edit Details`, `Cancel`)—never auto-submitting.
- **Conversational What-If & PDF Decision Reports:** Prepares and executes confirmed dry-run What-If comparisons inline and generates deterministic downloadable PDF Decision Intelligence Reports (`reportlab`) + Print views without relying on LLMs for financial math.
- **Document Intelligence (`backend/app/documents.py`):** Validates PDF/PNG/JPG/JPEG magic bytes, page limits, and size caps; parses native PDF text locally with page citations; labels extracted values `document_extracted_unverified` for manual review; and immediately cleans temporary files.
- **Support Tickets, Notifications, Tour & Settings:** User-isolated support tickets with Admin queue filters & replies, in-app notification bell, 13-step interactive onboarding tour, password change, and light/dark theme preferences.
- **Admin Agent Telemetry:** Measures real request counts, p50/p95 latencies, Groq token usage, tool execution counts, guardrail blocks, fallback rates, and runtime feature flags.

---

## 10. Running Locally (Windows PowerShell & Linux/macOS)

### Backend
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1   # Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
python -m uvicorn app.main:app --port 8000
```

### Frontend
```powershell
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173`. Vite proxies `/api/*` to `http://localhost:8000`.

### Docker Compose
```powershell
docker compose up --build
```
Open `http://localhost:8080`.

### Tests & Verification
```powershell
# Backend tests (51 tests across core, reconciliation, Groq safety, lifecycle, Test 7 regressions, deployment, TrustBot agent & TrustChain v3.0 platform)
cd backend
python -m pytest -v

# Frontend typecheck & production build
cd frontend
npm run build
```

### Groq LLM Configuration (`.env`)
Copy `.env.example` to `.env` at the project root and set `GROQ_API_KEY`:
- Default provider: `TRUSTCHAIN_LLM_PROVIDER=groq` (`https://api.groq.com/openai/v1/chat/completions`)
- Default configurable model: `TRUSTCHAIN_LLM_MODEL=openai/gpt-oss-120b` (selected after live `/v1/models` verification showed `llama-3.3-70b-versatile` returned `404 model_not_found` on the target Groq account; switchable anytime via `TRUSTCHAIN_LLM_MODEL` in `.env`).
- Leave `GROQ_API_KEY=` empty or set `TRUSTCHAIN_LLM_ENABLED=false` to run 100% offline with deterministic keyword rules.

---

## 11. Hackathon Demo Sequence (2–3 Minutes)

1. **Sign In / Register:** Show the TrustChain AI login/setup flow and Overview dashboard.
2. **Clean Applicant (`APPROVE`):** Submit "Clean applicant" — walk through Verdict, Confidence vs. Repayment Probability, Evidence & Provenance table, and Reasoning Path.
3. **Conflicting Evidence (`REFER_TO_HUMAN`):** Submit "Conflicting evidence" — inspect `C-INCOME` & `C-SCORE-BEHAVIOUR`, confidence penalty, and the Evidence Graph showing contradiction edges and `inferred` notes.
4. **Missing Information (`REFER_TO_HUMAN`):** Submit "Missing information" — show critical gap referral (`credit_score`, `income`).
5. **Policy Violation (`REJECT`) + What-If Dry Run:** Submit "Policy violation" (`credit_score=540`), then open **What-If Analysis**, raise score to `780` & reduce amount to `300000`, and show the hypothetical approval flip while ledger block count stays unchanged.
6. **Outcome & Learning:** Record `Defaulted` (with confirmation dialog), inspect Error Attribution, Counterfactual, and `v0 → v1` parameter update.
7. **Audit Ledger & Dataset Evaluation:** Verify the SHA-256 chain on Audit Ledger, then run Dataset Evaluation (Admin) with `sample_loans.csv` and inspect Learning & Analytics curves.

---

## 12. Known Limitations & Scalability

- **Single-Node SQLite:** WAL mode + `BEGIN IMMEDIATE` + `threading.RLock` provide safe concurrency for single-instance hackathon/prototype deployments, not multi-node horizontal scaling (migrate to PostgreSQL + row-level locking for multi-worker deployments).
- **In-Memory Login Rate Limiter:** Failed-login lockout tracking (`_fails`) is process-local.
- **Calibration Cold Start:** Bin-wise shrinkage requires at least 8 automated outcomes per 10% confidence bin; earlier predictions explicitly display uncalibrated raw confidence.
- **Optional Groq LLM:** Only sanitized `notes` text (wrapped in `<applicant_notes>` delimiters, max 2,000 chars) is sent to Groq when `GROQ_API_KEY` is configured and `TRUSTCHAIN_LLM_ENABLED=true`; `applicant_name` and structured financial numbers are never sent, batch CSV/simulation runs skip LLM calls completely, and any API/schema error cleanly activates deterministic keyword fallback without overriding core policies or scoring.
