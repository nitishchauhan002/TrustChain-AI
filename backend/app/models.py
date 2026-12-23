import math
from typing import Literal, Optional
from pydantic import BaseModel, Field, field_validator


def _check_finite(v: Optional[float]) -> Optional[float]:
    if v is not None and not math.isfinite(v):
        raise ValueError("Value must be a finite number")
    return v


class ApplicantIn(BaseModel):
    applicant_name: str = Field(min_length=1, max_length=80)
    requested_amount: float = Field(gt=0, le=1e9, allow_inf_nan=False)
    tenure_months: int = Field(ge=3, le=360)
    stated_income: Optional[float] = Field(default=None, ge=0, le=1e8, allow_inf_nan=False)
    income_source: Literal["salary_slip", "self_declared"] = "self_declared"
    credit_score: Optional[int] = Field(default=None, ge=300, le=900)
    bank_avg_income: Optional[float] = Field(default=None, ge=0, le=1e8, allow_inf_nan=False)
    existing_emi: Optional[float] = Field(default=None, ge=0, le=1e8, allow_inf_nan=False)
    employment_years: Optional[float] = Field(default=None, ge=0, le=50, allow_inf_nan=False)
    employment_source: Literal["hr_letter", "self_declared"] = "self_declared"
    bounced_cheques: Optional[int] = Field(default=None, ge=0, le=100)
    notes: str = Field(default="", max_length=2000)

    @field_validator("applicant_name")
    @classmethod
    def clean_name(cls, v: str) -> str:
        s = v.strip()
        if not s:
            raise ValueError("Applicant name cannot be blank")
        return s

    @field_validator("requested_amount", "stated_income", "bank_avg_income", "existing_emi", "employment_years")
    @classmethod
    def finite_float(cls, v: Optional[float]) -> Optional[float]:
        return _check_finite(v)


class OutcomeIn(BaseModel):
    decision_id: str = Field(min_length=1, max_length=64)
    actual: Literal["REPAID", "DEFAULTED", "LATE"]


class SimulateIn(BaseModel):
    n: int = Field(default=200, ge=10, le=1000)
    seed: int = Field(default=7, ge=0, le=10_000_000)
    reset: bool = True


class RegisterIn(BaseModel):
    username: str = Field(min_length=3, max_length=40)
    password: str = Field(min_length=8, max_length=128)
    display_name: str = Field(default="", max_length=60)

    @field_validator("password")
    @classmethod
    def strong_password(cls, v: str) -> str:
        if v.strip() != v and not v.strip():
            raise ValueError("Password cannot be blank")
        if not any(ch.isalpha() for ch in v) or not any(ch.isdigit() for ch in v):
            raise ValueError("Password must include at least one letter and one number")
        return v


class LoginIn(BaseModel):
    username: str = Field(min_length=1, max_length=40)
    password: str = Field(min_length=1, max_length=128)


class ImportIn(BaseModel):
    csv: str = Field(min_length=10, max_length=5_000_000)
    holdout: float = Field(default=0.2, ge=0.0, le=0.5, allow_inf_nan=False)
    reset: bool = True
    seed: int = Field(default=42, ge=0, le=10_000_000)


class WhatIfIn(BaseModel):
    applicant: ApplicantIn
    changes: dict[str, float | int | str | None]
    decision_id: Optional[str] = Field(default=None, max_length=64)


class ResetIn(BaseModel):
    confirm: bool = True


class AgentContextIn(BaseModel):
    page: str = Field(default="overview", max_length=40)
    decision_id: Optional[str] = Field(default=None, max_length=64)
    active_tab: Optional[str] = Field(default=None, max_length=40)


class AgentChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    conversation_id: Optional[str] = Field(default=None, max_length=64)
    context: AgentContextIn = Field(default_factory=AgentContextIn)
    language: Literal["auto", "en", "hi", "hinglish"] = "auto"
    voice_used: bool = False
    concise: bool = True

    @field_validator("message")
    @classmethod
    def clean_message(cls, v: str) -> str:
        s = v.strip()
        if not s:
            raise ValueError("Message cannot be blank")
        return s


class AgentPublicHelpIn(BaseModel):
    message: str = Field(min_length=1, max_length=1000)
    language: Literal["auto", "en", "hi", "hinglish"] = "auto"

    @field_validator("message")
    @classmethod
    def clean_public_message(cls, v: str) -> str:
        s = v.strip()
        if not s:
            raise ValueError("Message cannot be blank")
        return s


class AgentConversationRenameIn(BaseModel):
    title: str = Field(min_length=1, max_length=100)


class AgentFeedbackIn(BaseModel):
    conversation_id: str = Field(min_length=1, max_length=64)
    message_id: Optional[int] = None
    request_id: Optional[str] = Field(default=None, max_length=64)
    feedback: Literal["up", "down"]


class AgentRuntimeConfigIn(BaseModel):
    agent_enabled: bool = True
    agent_streaming: bool = True
    voice_enabled: bool = True
    documents_enabled: bool = True
    support_enabled: bool = True
    reports_enabled: bool = True
    max_history: int = Field(default=10, ge=2, le=40)
    rate_limit_per_min: int = Field(default=30, ge=5, le=300)


class SupportTicketIn(BaseModel):
    subject: str = Field(min_length=3, max_length=120)
    category: Literal[
        "getting_started",
        "account_auth",
        "loan_application",
        "decision_explanation",
        "evidence_documents",
        "trustbot_assistant",
        "voice_troubleshooting",
        "audit_ledger",
        "analytics",
        "technical_issue",
        "privacy_security",
    ] = "technical_issue"
    description: str = Field(min_length=10, max_length=4000)
    priority: Literal["low", "medium", "high", "urgent"] = "medium"
    contact_email: str = Field(default="", max_length=120)
    attachment_name: Optional[str] = Field(default=None, max_length=120)


class SupportMessageIn(BaseModel):
    message: str = Field(min_length=1, max_length=3000)


class SupportTicketStatusIn(BaseModel):
    status: Literal["open", "in_progress", "awaiting_user", "resolved", "closed"]
    assigned_to: Optional[str] = Field(default=None, max_length=40)


class PublicContactIn(BaseModel):
    full_name: str = Field(min_length=2, max_length=80)
    email: str = Field(min_length=5, max_length=120)
    subject: str = Field(min_length=3, max_length=120)
    message: str = Field(min_length=10, max_length=3000)


class UserPreferencesIn(BaseModel):
    language: Literal["auto", "en", "hi", "hinglish"] = "auto"
    voice_rate: float = Field(default=1.0, ge=0.7, le=1.6)
    voice_name: str = Field(default="", max_length=120)
    auto_speak: bool = False
    theme: Literal["light", "dark"] = "light"
    notifications_enabled: bool = True
    tour_completed: bool = False
    save_history: bool = True


class ChangePasswordIn(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)

    @field_validator("new_password")
    @classmethod
    def check_new_pw(cls, v: str) -> str:
        if not any(ch.isalpha() for ch in v) or not any(ch.isdigit() for ch in v):
            raise ValueError("New password must include at least one letter and one number")
        return v


class ProfileUpdateIn(BaseModel):
    display_name: str = Field(min_length=1, max_length=60)
