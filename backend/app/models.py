"""Database models.

Two rules run through all of them.

Append-only evidence. A handover row is written once and never updated in a way
that changes what was signed. The reference number, the flags and the verified
timestamp are derived facts the server adds; the two wire strings and the two
signatures are the evidence and are immutable. If a correction is needed, a new
row is written and the old one is superseded, never edited.

Natural keys over surrogate ones where the natural key is cryptographic. A
device is identified by its public key, a handover by the digest of its two
signatures. That removes a whole class of duplicate-row bug: a retrying client
cannot create a second record because the primary key is a function of the
evidence it is sending.
"""

from __future__ import annotations

import datetime as dt

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


def utcnow() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


class Device(Base):
    """A phone. The public key is the identity: there is no password anywhere in
    this system, and no phone number is required to enrol."""

    __tablename__ = "devices"

    id: Mapped[int] = mapped_column(primary_key=True)
    public_key: Mapped[str] = mapped_column(String(128), unique=True, index=True)
    fingerprint: Mapped[str] = mapped_column(String(16), index=True)
    role: Mapped[str] = mapped_column(String(16))  # collector | aggregator | recycler
    display_name: Mapped[str | None] = mapped_column(String(80), nullable=True)
    locality: Mapped[str | None] = mapped_column(String(80), nullable=True)
    recycler_id: Mapped[int | None] = mapped_column(ForeignKey("recyclers.id"), nullable=True)
    enrolled_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    last_seen_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)

    recycler: Mapped[Recycler | None] = relationship(back_populates="devices")


class Challenge(Base):
    """A nonce a device must sign to prove it holds the private key behind the
    public key it claims. Single use, short lived."""

    __tablename__ = "challenges"

    id: Mapped[int] = mapped_column(primary_key=True)
    public_key: Mapped[str] = mapped_column(String(128), index=True)
    nonce: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    issued_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    consumed: Mapped[bool] = mapped_column(Boolean, default=False)


class Recycler(Base):
    """An authorised recycling facility. Seeded from the state pollution control
    board register and re-verified on a schedule."""

    __tablename__ = "recyclers"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    registration_no: Mapped[str] = mapped_column(String(80), unique=True)
    authority: Mapped[str] = mapped_column(String(40), default="MPCB")
    auth_status: Mapped[str] = mapped_column(String(20), default="active")
    auth_expires_on: Mapped[dt.date | None] = mapped_column(nullable=True)
    materials: Mapped[list] = mapped_column(JSON, default=list)
    lat: Mapped[float] = mapped_column(Float)
    lon: Mapped[float] = mapped_column(Float)
    locality: Mapped[str] = mapped_column(String(80), index=True)
    verified_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    devices: Mapped[list[Device]] = relationship(back_populates="recycler")
    rate_cards: Mapped[list[RateCard]] = relationship(back_populates="recycler")


class RateCard(Base):
    """What a recycler says it pays, per material, per locality. One input to the
    price band; accepted handovers are the other and the more trustworthy one."""

    __tablename__ = "rate_cards"
    __table_args__ = (UniqueConstraint("recycler_id", "material", name="uq_rate_recycler_material"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    recycler_id: Mapped[int] = mapped_column(ForeignKey("recyclers.id"), index=True)
    material: Mapped[str] = mapped_column(String(16), index=True)
    price_paise: Mapped[int] = mapped_column(Integer)  # paise per kg, integers only
    updated_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    recycler: Mapped[Recycler] = relationship(back_populates="rate_cards")


class PriceObservation(Base):
    """Every price point the band engine has ever seen, with its provenance.
    `source` matters: a desk-research number and a recycler-confirmed handover
    are not the same evidence and the API reports the mix."""

    __tablename__ = "price_observations"

    id: Mapped[int] = mapped_column(primary_key=True)
    material: Mapped[str] = mapped_column(String(16), index=True)
    locality: Mapped[str] = mapped_column(String(80), index=True)
    price_paise: Mapped[int] = mapped_column(Integer)
    source: Mapped[str] = mapped_column(String(24))  # seed | rate_card | handover | price_walk
    observed_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    handover_id: Mapped[int | None] = mapped_column(ForeignKey("handovers.id"), nullable=True)


Index("ix_price_material_locality", PriceObservation.material, PriceObservation.locality)


class Lot(Base):
    """A lot raised by a collector. Uploaded on sync; it may arrive after the
    handover that references it, so nothing here is a foreign key requirement."""

    __tablename__ = "lots"

    id: Mapped[int] = mapped_column(primary_key=True)
    lot_uid: Mapped[str] = mapped_column(String(36), unique=True, index=True)
    lot8: Mapped[str] = mapped_column(String(8), index=True)
    seller_key: Mapped[str] = mapped_column(String(128), index=True)
    material: Mapped[str] = mapped_column(String(16), index=True)
    est_kg: Mapped[float] = mapped_column(Float)
    photo_sha256: Mapped[str] = mapped_column(String(64), index=True)
    lat: Mapped[float] = mapped_column(Float)
    lon: Mapped[float] = mapped_column(Float)
    locality: Mapped[str | None] = mapped_column(String(80), index=True, nullable=True)
    created_ts: Mapped[int] = mapped_column(Integer)
    uploaded_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Handover(Base):
    """The evidence record. `reference` is the primary natural key: it is derived
    from the two signatures, so re-submitting the same handover is a no-op rather
    than a duplicate."""

    __tablename__ = "handovers"

    id: Mapped[int] = mapped_column(primary_key=True)
    reference: Mapped[str] = mapped_column(String(16), unique=True, index=True)

    lot8: Mapped[str] = mapped_column(String(8), index=True)
    material: Mapped[str] = mapped_column(String(16), index=True)

    # the signed evidence, stored verbatim and never rewritten
    offer_wire: Mapped[str] = mapped_column(Text)
    return_wire: Mapped[str] = mapped_column(Text)
    seller_key: Mapped[str] = mapped_column(String(128), index=True)
    recycler_key: Mapped[str] = mapped_column(String(128), index=True)

    est_kg: Mapped[float] = mapped_column(Float)
    measured_kg: Mapped[float] = mapped_column(Float)
    price_paise: Mapped[int] = mapped_column(Integer)
    amount_paise: Mapped[int] = mapped_column(Integer)
    photo16: Mapped[str] = mapped_column(String(16), index=True)
    lat: Mapped[float] = mapped_column(Float)
    lon: Mapped[float] = mapped_column(Float)
    locality: Mapped[str | None] = mapped_column(String(80), index=True, nullable=True)
    handed_ts: Mapped[int] = mapped_column(Integer)

    verified_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    flags: Mapped[list] = mapped_column(JSON, default=list)
    superseded_by: Mapped[str | None] = mapped_column(String(16), nullable=True)


class AuditEvent(Base):
    """Append-only log of everything the server did that a regulator might ask
    about. Never updated, never deleted."""

    __tablename__ = "audit_events"

    id: Mapped[int] = mapped_column(primary_key=True)
    at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    kind: Mapped[str] = mapped_column(String(32), index=True)
    actor_key: Mapped[str | None] = mapped_column(String(128), nullable=True, index=True)
    subject: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    detail: Mapped[dict] = mapped_column(JSON, default=dict)
