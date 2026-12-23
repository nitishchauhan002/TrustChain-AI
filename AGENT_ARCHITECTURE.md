# TrustChain AI 3.0 — Agent Architecture (`TrustBot`)

## Overview
`TrustBot` is a context-aware, multilingual, tool-grounded AI assistant integrated across both public help pages and the authenticated decision intelligence workspace.

```text
User (Text / Web Speech Voice)
  │
  ▼
Frontend TrustBot (MarkdownText · Voice Waveform · Streaming SSE)
  │  POST /v1/agent/chat/stream (Auth + X-CSRF-Token)
  │  POST /v1/agent/public-help (Restricted Logged-Out Mode)
  ▼
FastAPI Rate Limiter & Role Validator
  │
  ▼
Context Manager (backend/app/agent.py)
  ├── Curated Knowledge Base (backend/app/agent_knowledge.py)
  ├── Authorized Decision Trace & Confidence Breakdown
  ├── Bounded User-Isolated Memory (agent_conversations / agent_messages)
  └── 15 Allowlisted Read-Only Tools (backend/app/agent_tools.py)
        │
        ▼
  Groq API (openai/gpt-oss-120b) ──► Automatic Backend-Routed / Deterministic Fallback
        │
        ▼
  Validated Response: message · Markdown · navigation · form_draft · whatif · activity
```

## Key Design Boundaries
- **Separation of Concerns:** Underwriter note signal extraction (`backend/app/extractor.py`) and deterministic risk scoring (`backend/app/engine.py`) remain isolated from conversational TrustBot (`backend/app/agent.py`).
- **No Unchecked Tool Execution:** Every tool is explicitly allowlisted, schema-validated, RBAC-checked (`admin` vs `analyst`), and read-only except confirmed hypothetical dry-run What-If comparisons (`POST /v1/agent/whatif-confirm`).
- **Zero Auto-Submission:** Conversational form drafts and Document Intelligence extractions always render an editable confirmation preview before touching loan form inputs.
- **Voice Processing:** Uses browser-native Web Speech API (`SpeechRecognition` & `speechSynthesis`) with echo-loop prevention (microphone automatically pauses during TrustBot speech output) and no audio storage.
