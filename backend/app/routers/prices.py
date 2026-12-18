"""Price board. The one endpoint the collector app hits most, and the one that
has to be cacheable offline."""

from __future__ import annotations

import datetime as dt

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Device, utcnow
from app.pricing import compute_band
from app.protocol import MATERIALS
from app.schemas import BandOut, PriceBoardOut
from app.security import current_device

router = APIRouter(prefix="/prices", tags=["prices"])

DESK_NOTICE = ("Some bands on this board still rest on desk research rather than "
               "observed transactions. The app labels those materials.")


def _evidence(confirmed: int, n: int) -> str:
    if confirmed == 0:
        return "desk-research"
    if confirmed >= 6:
        return "field"
    return "mixed"


@router.get("/board", response_model=PriceBoardOut)
def board(
    locality: str = Query(..., min_length=2, max_length=80),
    db: Session = Depends(get_db),
    device: Device = Depends(current_device),
) -> PriceBoardOut:
    """Every material for one locality, in one call. The app stores the whole
    response and reads from that store until the next sync, so a collector who
    has not seen a tower for three days still has a board."""
    bands: list[BandOut] = []
    any_desk = False

    for material in MATERIALS:
        band = compute_band(db, material, locality)
        if band is None:
            continue
        evidence = _evidence(band.confirmed, band.n)
        any_desk = any_desk or evidence == "desk-research"
        bands.append(BandOut(
            material=band.material, locality=band.locality,
            median_paise=band.median_paise, low_paise=band.low_paise,
            high_paise=band.high_paise, n=band.n, confirmed=band.confirmed,
            sources=list(band.sources), evidence=evidence,
        ))

    return PriceBoardOut(
        locality=locality,
        generated_at=utcnow().astimezone(dt.timezone.utc),
        bands=bands,
        notice=DESK_NOTICE if any_desk else None,
    )
