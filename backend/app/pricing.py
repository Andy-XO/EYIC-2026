"""Price band engine.

A single number would be a lie the collector finds out about at the gate, so the
API returns a band and the app shows a band.

    median m  = middle observation
    MAD       = median(|x - m|)
    sigma     = 1.4826 * MAD        (makes MAD comparable to a standard deviation)
    band      = [m - 1.5*sigma, m + 1.5*sigma]
    outlier   = |x - m| / sigma > 2

Why not a mean and a standard deviation: scrap quotes are skewed and contain the
occasional nonsense entry, and one bad number drags a mean a long way. The median
and MAD both survive up to half the observations being wrong, which is the right
assumption for prices collected from scrap shops.

Observations are weighted by provenance in one respect only: handover-derived
observations are preferred when there are enough of them, because a price a
recycler actually paid is better evidence than a price anyone quoted. The seed
numbers are desk research and the API says so in every response, so the app can
label the screen.
"""

from __future__ import annotations

import statistics
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import PriceObservation

MIN_CONFIRMED = 6          # below this, fall back to all sources
MIN_FOR_OUTLIER = 4        # below this, do not call anything an outlier


@dataclass(frozen=True)
class Band:
    material: str
    locality: str
    median_paise: int
    low_paise: int
    high_paise: int
    sigma_paise: float
    n: int
    confirmed: int          # how many came from completed handovers
    sources: tuple[str, ...]

    @property
    def is_seed_only(self) -> bool:
        return self.confirmed == 0

    def robust_z(self, price_paise: int) -> float:
        if self.sigma_paise <= 0:
            return 0.0
        return abs(price_paise - self.median_paise) / self.sigma_paise

    def is_outlier(self, price_paise: int) -> bool:
        from app.config import settings
        if self.n < MIN_FOR_OUTLIER:
            return False
        return self.robust_z(price_paise) > settings().price_outlier_z


def band_from(values: list[int], material: str, locality: str,
              confirmed: int, sources: tuple[str, ...]) -> Band:
    median = statistics.median(values)
    mad = statistics.median([abs(v - median) for v in values])
    sigma = 1.4826 * mad
    if sigma <= 0:                       # every observation identical
        sigma = max(100.0, median * 0.05)
    return Band(
        material=material, locality=locality,
        median_paise=int(round(median)),
        low_paise=max(0, int(round(median - 1.5 * sigma))),
        high_paise=int(round(median + 1.5 * sigma)),
        sigma_paise=sigma, n=len(values), confirmed=confirmed, sources=sources,
    )


def compute_band(db: Session, material: str, locality: str) -> Band | None:
    rows = db.execute(
        select(PriceObservation.price_paise, PriceObservation.source)
        .where(PriceObservation.material == material,
               PriceObservation.locality == locality)
        .order_by(PriceObservation.observed_at.desc())
        .limit(200)
    ).all()
    if not rows:
        return None

    confirmed = [r.price_paise for r in rows if r.source == "handover"]
    if len(confirmed) >= MIN_CONFIRMED:
        return band_from(confirmed, material, locality, len(confirmed), ("handover",))

    values = [r.price_paise for r in rows]
    sources = tuple(sorted({r.source for r in rows}))
    return band_from(values, material, locality, len(confirmed), sources)


def record_observation(db: Session, material: str, locality: str, price_paise: int,
                       source: str, handover_id: int | None = None) -> None:
    """Every recycler-confirmed price becomes a new observation. This is the loop
    that turns the platform into its own price source: nobody maintains a rate
    card, the band moves because transactions happened."""
    db.add(PriceObservation(material=material, locality=locality,
                            price_paise=price_paise, source=source,
                            handover_id=handover_id))
