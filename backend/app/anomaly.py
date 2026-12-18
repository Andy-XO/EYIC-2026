"""Phase 1 anomaly rules.

Rules, not a model, and deliberately. With no transaction history an Isolation
Forest has nothing to fit. More to the point, a flagged recycler will ask why,
and a rule can be explained in one sentence where a model cannot. Phase 2
replaces the thresholds once the pilot produces enough data to fit something
honestly.

Flags never block a handover. The platform does not get to stand between two
people and a transaction; blocking a sale at the gate guarantees the next sale
happens off platform. It records, verifies, and flags for audit.
"""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.models import Handover, Recycler
from app.pricing import compute_band
from app.protocol import Offer, Return


@dataclass(frozen=True)
class Flag:
    code: str
    severity: str
    detail: str

    def as_dict(self) -> dict:
        return asdict(self)


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    radius = 6371.0
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = (math.sin(dlat / 2) ** 2
         + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(dlon / 2) ** 2)
    return 2 * radius * math.asin(math.sqrt(a))


def evaluate(db: Session, offer: Offer, ret: Return, locality: str,
             recycler: Recycler | None) -> list[Flag]:
    cfg = settings()
    flags: list[Flag] = []

    # 1. Weight gap. The collector's figure is an estimate, so the threshold is
    # generous. Below half is not a bad guess, it is a dispute.
    if ret.measured_kg < cfg.weight_gap_ratio * offer.est_kg:
        flags.append(Flag(
            "WEIGHT_GAP", "high",
            f"measured {ret.measured_kg:.1f} kg against an estimate of "
            f"{offer.est_kg:.1f} kg, below the "
            f"{int(cfg.weight_gap_ratio * 100)} percent threshold"))

    # 2. Price outside the local band for this material.
    band = compute_band(db, offer.material, locality)
    if band is not None and band.is_outlier(ret.price_paise):
        flags.append(Flag(
            "PRICE_OUTLIER", "medium",
            f"Rs {ret.price_paise / 100:.2f}/kg against a local band of "
            f"Rs {band.low_paise / 100:.0f} to Rs {band.high_paise / 100:.0f}, "
            f"robust z {band.robust_z(ret.price_paise):.1f}"))

    # 3. Duplicate lot photograph. Reusing one picture is the cheapest way to
    # manufacture a handover that never physically happened.
    prior = db.scalar(
        select(Handover).where(Handover.photo16 == offer.photo16,
                               Handover.lot8 != offer.lot8).limit(1))
    if prior is not None:
        flags.append(Flag("DUPLICATE_PHOTO", "high",
                          f"this photo digest already appears on handover {prior.reference}"))

    # 4. The lot was raised a long way from the facility that signed for it.
    if recycler is not None:
        km = haversine_km(offer.lat, offer.lon, recycler.lat, recycler.lon)
        if km > cfg.gps_mismatch_km:
            flags.append(Flag("GPS_MISMATCH", "medium",
                              f"raised {km:.1f} km from {recycler.name}"))

    return flags
