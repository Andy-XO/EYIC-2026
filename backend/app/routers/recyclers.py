"""Authorised recycler registry, seeded from the state board register."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.anomaly import haversine_km
from app.db import get_db
from app.models import Device, Recycler
from app.schemas import RecyclerOut
from app.security import current_device

router = APIRouter(prefix="/recyclers", tags=["recyclers"])


@router.get("", response_model=list[RecyclerOut])
def nearby(
    lat: float | None = Query(None, ge=-90, le=90),
    lon: float | None = Query(None, ge=-180, le=180),
    material: str | None = None,
    radius_km: float = Query(50, gt=0, le=500),
    db: Session = Depends(get_db),
    device: Device = Depends(current_device),
) -> list[RecyclerOut]:
    """Ranked by distance. Only active authorisations are ever returned: routing
    a collector to a lapsed facility would produce a worthless record.

    Distance is computed in Python here because the dev database is SQLite. On
    PostgreSQL the same filter runs as ST_DWithin against a GEOGRAPHY column,
    which is the only place in this codebase where the two databases differ.
    """
    rows = db.scalars(select(Recycler).where(Recycler.auth_status == "active")).all()

    out: list[RecyclerOut] = []
    for r in rows:
        if material and material not in (r.materials or []):
            continue
        distance = None
        if lat is not None and lon is not None:
            distance = haversine_km(lat, lon, r.lat, r.lon)
            if distance > radius_km:
                continue
        item = RecyclerOut.model_validate(r)
        item.distance_km = round(distance, 2) if distance is not None else None
        out.append(item)

    out.sort(key=lambda x: (x.distance_km if x.distance_km is not None else 1e9, x.name))
    return out
