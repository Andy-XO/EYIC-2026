"""Handover ingestion.

The one function that matters is submit_handover. Its contract: verify, derive
the reference, and insert exactly once. Re-submitting the same evidence is a
success that creates nothing, because the primary key is a function of the
signatures, not of when the request arrived.
"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.anomaly import evaluate
from app.models import AuditEvent, Device, Handover, Lot, Recycler
from app.pricing import record_observation
from app.protocol import ProtocolError, verify_handover
from app.schemas import FlagOut, HandoverResult, StepOut

UNKNOWN_LOCALITY = "unknown"


def _locality_for(db: Session, offer_lot8: str, given: str | None,
                  recycler: Recycler | None) -> str:
    if given:
        return given
    lot = db.scalar(select(Lot).where(Lot.lot8 == offer_lot8))
    if lot is not None and lot.locality:
        return lot.locality
    if recycler is not None:
        return recycler.locality
    return UNKNOWN_LOCALITY


def submit_handover(db: Session, device: Device, offer_wire: str,
                    return_wire: str, locality: str | None) -> HandoverResult:
    try:
        result = verify_handover(offer_wire, return_wire)
    except ProtocolError as exc:
        return HandoverResult(accepted=False, steps=[], error=str(exc))

    steps = [StepOut(name=s.name, ok=s.ok, note=s.note) for s in result.steps]

    if not result.ok:
        db.add(AuditEvent(kind="handover_rejected", actor_key=device.public_key,
                          subject=result.offer.lot8 if result.offer else None,
                          detail={"failed_step": result.failed_step}))
        db.commit()
        return HandoverResult(accepted=False, steps=steps,
                              error=f"failed check: {result.failed_step}")

    offer, ret, ref = result.offer, result.ret, result.reference
    assert offer and ret and ref

    existing = db.scalar(select(Handover).where(Handover.reference == ref))
    if existing is not None:
        # Idempotent by construction. A device that retried after a dropped
        # connection gets the same answer, not a second record.
        return HandoverResult(
            accepted=True, duplicate=True, reference=ref, steps=steps,
            amount_paise=existing.amount_paise,
            flags=[FlagOut(**f) for f in existing.flags])

    recycler = db.scalar(select(Recycler).where(Recycler.id == device.recycler_id)) \
        if device.recycler_id else None
    where = _locality_for(db, offer.lot8, locality, recycler)

    flags = evaluate(db, offer, ret, where, recycler)
    amount_paise = int(round(ret.measured_kg * ret.price_paise))

    handover = Handover(
        reference=ref, lot8=offer.lot8, material=offer.material,
        offer_wire=offer_wire, return_wire=return_wire,
        seller_key=offer.public_key, recycler_key=ret.public_key,
        est_kg=offer.est_kg, measured_kg=ret.measured_kg,
        price_paise=ret.price_paise, amount_paise=amount_paise,
        photo16=offer.photo16, lat=offer.lat, lon=offer.lon,
        locality=where, handed_ts=ret.ts,
        flags=[f.as_dict() for f in flags],
    )
    db.add(handover)
    db.flush()                                  # need the id for the observation

    # A price a recycler actually paid is the best evidence the band engine gets.
    # An outlier is still recorded: suppressing it would hide the market moving.
    record_observation(db, offer.material, where, ret.price_paise,
                       source="handover", handover_id=handover.id)

    db.add(AuditEvent(kind="handover_verified", actor_key=device.public_key,
                      subject=ref,
                      detail={"material": offer.material, "locality": where,
                              "amount_paise": amount_paise,
                              "flags": [f.code for f in flags]}))
    db.commit()

    return HandoverResult(accepted=True, reference=ref, steps=steps,
                          amount_paise=amount_paise,
                          flags=[FlagOut(**f.as_dict()) for f in flags])
