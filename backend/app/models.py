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
