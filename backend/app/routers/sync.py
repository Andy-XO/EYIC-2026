"""Sync: upload what happened offline, download what changed.

The app batches because a collector who reconnects may have a week of records
and one request per record on a 2G connection is not a plan.
"""

from __future__ import annotations

import csv
import io

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Device, Handover, Lot
from app.schemas import (
    HandoverBatchIn,
    HandoverOut,
    LedgerOut,
    LotBatchIn,
    SyncResult,
)
from app.security import current_device
from app.services import submit_handover

router = APIRouter(tags=["sync"])


@router.post("/lots/batch")
def upload_lots(body: LotBatchIn, db: Session = Depends(get_db),
                device: Device = Depends(current_device)) -> dict:
    """Lots are context, not evidence: the handover carries everything the
    verification needs. They are uploaded so the server can report flows and
    resolve localities, and an already-known lot is skipped silently."""
    known = {
        row for row in db.scalars(
            select(Lot.lot_uid).where(Lot.lot_uid.in_([lot.lot_uid for lot in body.lots]))
        ).all()
    }
    added = 0
    for lot in body.lots:
        if lot.lot_uid in known:
            continue
        db.add(Lot(lot_uid=lot.lot_uid, lot8=lot.lot8, seller_key=device.public_key,
                   material=lot.material, est_kg=lot.est_kg,
                   photo_sha256=lot.photo_sha256, lat=lot.lat, lon=lot.lon,
                   locality=lot.locality, created_ts=lot.created_ts))
        added += 1
    db.commit()
    return {"received": len(body.lots), "stored": added, "already_known": len(body.lots) - added}


@router.post("/handovers/batch", response_model=SyncResult)
def upload_handovers(body: HandoverBatchIn, db: Session = Depends(get_db),
                     device: Device = Depends(current_device)) -> SyncResult:
    results = [submit_handover(db, device, h.offer_wire, h.return_wire, h.locality)
               for h in body.handovers]
    return SyncResult(
        submitted=len(results),
        accepted=sum(1 for r in results if r.accepted and not r.duplicate),
        duplicates=sum(1 for r in results if r.duplicate),
        rejected=sum(1 for r in results if not r.accepted),
        results=results,
    )


@router.get("/handovers", response_model=LedgerOut)
def ledger(limit: int = Query(100, le=500), db: Session = Depends(get_db),
           device: Device = Depends(current_device)) -> LedgerOut:
    """A device sees the handovers it signed, on either side, and nothing else."""
    condition = or_(Handover.seller_key == device.public_key,
                    Handover.recycler_key == device.public_key)

    total = db.scalar(select(func.coalesce(func.sum(Handover.amount_paise), 0))
                      .where(condition)) or 0
    count = db.scalar(select(func.count()).select_from(Handover).where(condition)) or 0
    rows = db.scalars(select(Handover).where(condition)
                      .order_by(Handover.verified_at.desc()).limit(limit)).all()

    return LedgerOut(total_paise=int(total), count=int(count),
                     handovers=[HandoverOut.model_validate(r) for r in rows])


@router.get("/reports/traceability.csv")
def traceability_csv(db: Session = Depends(get_db),
                     device: Device = Depends(current_device)) -> StreamingResponse:
    """Audit-ready first-mile export. One row per verified handover, with both
    key fingerprints and the reference an auditor can re-derive from the stored
    signatures. This file is the thing a recycler is actually paying for."""
    from app.protocol import fingerprint

    condition = or_(Handover.seller_key == device.public_key,
                    Handover.recycler_key == device.public_key)
    rows = db.scalars(select(Handover).where(condition)
                      .order_by(Handover.verified_at.asc())).all()

    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["reference", "verified_at_utc", "material", "estimated_kg",
                     "measured_kg", "rate_rs_per_kg", "amount_rs", "locality",
                     "seller_fingerprint", "recycler_fingerprint",
                     "photo_digest16", "flags"])
    for r in rows:
        writer.writerow([
            r.reference, r.verified_at.isoformat(), r.material,
            f"{r.est_kg:.1f}", f"{r.measured_kg:.1f}",
            f"{r.price_paise / 100:.2f}", f"{r.amount_paise / 100:.2f}",
            r.locality or "", fingerprint(r.seller_key), fingerprint(r.recycler_key),
            r.photo16, "|".join(f["code"] for f in (r.flags or [])),
        ])

    buffer.seek(0)
    return StreamingResponse(
        iter([buffer.getvalue()]), media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="traceability.csv"'})
