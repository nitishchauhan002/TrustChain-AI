# TrustChain AI 3.0 — Security Architecture & Controls

## Authentication & Authorization
- **Password Hashing:** `scrypt` (`n=16384, r=8, p=1`) with per-user 16-byte random salts and constant-time comparison (`hmac.compare_digest`). Password changes verify the current password first.
- **Session Handling:** HMAC-SHA256 signed bearer tokens (`Authorization: Bearer`) paired with `HttpOnly` `SameSite=None; Secure` cookies (HTTPS production) and double-submit `X-CSRF-Token` validation on mutating cookie requests.
- **RBAC Enforcement:** Backend decorators (`current_user`, `require_admin`) enforce access controls on dataset import, benchmarking, simulation, system reset, admin agent telemetry, runtime flags, and support ticket queues. Users cannot self-elevate roles.
- **Brute-Force Protection:** Process-local failed-login lockout (`MAX_FAILS=5`, `LOCK_SECONDS=300`) plus sliding-window rate limits on TrustBot chat and public contact forms.

## Agent & LLM Safeguards
- **PII Minimization:** `applicant_name` and full financial dossiers are stripped before sending note analysis or chat context to Groq (`openai/gpt-oss-120b`).
- **Prompt Injection Defense:** `<applicant_notes>` and `<user_message>` delimiters neutralize tag breakout, explicit instruction-override phrases trigger deterministic `security_guardrail` blocks, and deterministic YAML policy gates cannot be overridden by any LLM output.
- **Key & Secret Hygiene:** `_redact()` strips `gsk_*` keys, `GROQ_API_KEY`, and `TRUSTCHAIN_SECRET` from responses. Zero secrets are stored in `VITE_*` frontend variables.
- **Safe Rendering:** Frontend Markdown uses custom JSX parsing (`MarkdownText.tsx`) without `dangerouslySetInnerHTML`, eliminating XSS injection vectors in chat output.

## Document Intelligence Security
- Allowed extensions strictly limited to `.pdf`, `.png`, `.jpg`, `.jpeg` with magic-byte signature verification (`%PDF-`, PNG header, JPEG SOI).
- Configurable size limit (`5 MB` default) and PDF page limit (`10 pages` default).
- Temporary files created via `tempfile.mkstemp` are deleted immediately inside `finally` blocks.
- Extracted figures are labeled `document_extracted_unverified` and never automatically raise source reliability.

## Scope & Disclaimer
TrustChain AI is an educational/hackathon prototype decision-support system. It is **not** a bank or regulated lender and makes **no** claim of SOC 2, ISO 27001, GDPR, DPDP Act, or RBI certification.
