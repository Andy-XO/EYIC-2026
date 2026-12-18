"""Request and response shapes. Pydantic v2.

Money is always paise and weight is always in units of 100 g on the wire. The
app converts for display. Floats are never used for money anywhere in this
system.
"""

from __future__ import annotations

import datetime as dt

from pydantic import BaseModel, ConfigDict, Field


class ChallengeRequest(BaseModel):
    public_key: str = Field(..., description="base64url, uncompressed P-256 point, 65 bytes")


class ChallengeResponse(BaseModel):
    nonce: str
    expires_in: int
    sign_this: str = Field(..., description="the exact string the device must sign")


class EnrolRequest(BaseModel):
    public_key: str
    nonce: str
    signature: str = Field(..., description="base64url r||s over sign_this")
    role: str = Field("collector", pattern="^(collector|aggregator|recycler)$")
    display_name: str | None = None
    locality: str | None = None
    recycler_registration_no: str | None = None


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    fingerprint: str
    role: str


class BandOut(BaseModel):
    material: str
    locality: str
    median_paise: int
    low_paise: int
    high_paise: int
    n: int
    confirmed: int
    sources: list[str]
    evidence: str = Field(..., description="field | mixed | desk-research")


class PriceBoardOut(BaseModel):
    locality: str
    generated_at: dt.datetime
    bands: list[BandOut]
    notice: str | None = None


class LotIn(BaseModel):
    lot_uid: str
    lot8: str
    material: str
    est_kg: float
    photo_sha256: str
    lat: float
    lon: float
    locality: str | None = None
    created_ts: int


class LotBatchIn(BaseModel):
    lots: list[LotIn] = Field(..., max_length=200)


class HandoverIn(BaseModel):
    offer_wire: str
    return_wire: str
    locality: str | None = None


class HandoverBatchIn(BaseModel):
    handovers: list[HandoverIn] = Field(..., max_length=100)


class StepOut(BaseModel):
    name: str
    ok: bool
    note: str = ""


class FlagOut(BaseModel):
    code: str
    severity: str
    detail: str


class HandoverOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    reference: str
    lot8: str
    material: str
    measured_kg: float
    price_paise: int
    amount_paise: int
    verified_at: dt.datetime
    flags: list[FlagOut] = []


class HandoverResult(BaseModel):
    accepted: bool
    reference: str | None = None
    duplicate: bool = False
    steps: list[StepOut]
    flags: list[FlagOut] = []
    amount_paise: int | None = None
    error: str | None = None


class SyncResult(BaseModel):
    submitted: int
    accepted: int
    duplicates: int
    rejected: int
    results: list[HandoverResult]


class RecyclerOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    registration_no: str
    authority: str
    auth_status: str
    materials: list[str]
    lat: float
    lon: float
    locality: str
    distance_km: float | None = None


class LedgerOut(BaseModel):
    total_paise: int
    count: int
    handovers: list[HandoverOut]
