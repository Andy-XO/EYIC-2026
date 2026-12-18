"""Seed the database for local work and for the pilot.

Everything written here is labelled with its provenance. The price observations
go in with source="seed", which is what makes the API report those bands as
desk-research and the app label the screen. When the Pimpri-Chinchwad and
Hadapsar price walk happens, its rows go in with source="price_walk" and the
bands shift to field evidence without a line of code changing.

    python seed.py
"""

from __future__ import annotations

import datetime as dt

from sqlalchemy import select

from app.db import Base, SessionLocal, engine
from app.models import PriceObservation, RateCard, Recycler

LOCALITIES = ["Pimpri-Chinchwad", "Hadapsar"]

# Indicative rupees per kg from published scrap-trade listings and secondary
# research. NOT field data. Replaced by the price walk.
DESK_PRICES: dict[str, list[int]] = {
    "PCB":    [210, 245, 190, 260, 230, 310, 205, 240],
    "CABLE":  [96, 112, 104, 128, 99, 118, 107, 135],
    "LION":   [102, 118, 96, 140, 110, 125, 99, 148],
    "PBACID": [74, 82, 78, 88, 71, 85, 80, 92],
    "CRT":    [9, 12, 8, 14, 10, 11, 9, 13],
    "LCD":    [28, 36, 31, 44, 27, 39, 33, 41],
    "MOTOR":  [44, 56, 48, 68, 51, 59, 46, 63],
    "PLAST":  [9, 13, 10, 16, 8, 14, 11, 12],
}

# Sample facilities. Structure is real, these specific entries are placeholders
# until the registry is seeded from the MPCB register.
FACILITIES = [
    {
        "name": "Sample Authorised Recycler, Pimpri",
        "registration_no": "MPCB-EW-SAMPLE-001",
        "lat": 18.6298, "lon": 73.7997, "locality": "Pimpri-Chinchwad",
        "materials": ["PCB", "CABLE", "LION", "PBACID", "LCD", "MOTOR"],
    },
    {
        "name": "Sample Authorised Recycler, Hadapsar",
        "registration_no": "MPCB-EW-SAMPLE-002",
        "lat": 18.5089, "lon": 73.9260, "locality": "Hadapsar",
        "materials": ["PCB", "CABLE", "CRT", "LCD", "PLAST"],
    },
]


def run() -> None:
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        for spec in FACILITIES:
            if db.scalar(select(Recycler).where(
                    Recycler.registration_no == spec["registration_no"])):
                continue
            facility = Recycler(
                name=spec["name"], registration_no=spec["registration_no"],
                authority="MPCB", auth_status="active",
                auth_expires_on=dt.date.today() + dt.timedelta(days=365),
                materials=spec["materials"], lat=spec["lat"], lon=spec["lon"],
                locality=spec["locality"],
                verified_at=dt.datetime.now(dt.timezone.utc),
            )
            db.add(facility)
            db.flush()
            for material in spec["materials"]:
                median = sorted(DESK_PRICES[material])[len(DESK_PRICES[material]) // 2]
                db.add(RateCard(recycler_id=facility.id, material=material,
                                price_paise=median * 100))

        existing = db.scalar(select(PriceObservation).limit(1))
        if existing is None:
            for locality in LOCALITIES:
                for material, prices in DESK_PRICES.items():
                    for rupees in prices:
                        db.add(PriceObservation(
                            material=material, locality=locality,
                            price_paise=rupees * 100, source="seed"))

        db.commit()
        facilities = db.scalar(select(Recycler).limit(1))
        print(f"seeded. facilities present: {bool(facilities)}, "
              f"localities: {', '.join(LOCALITIES)}, materials: {len(DESK_PRICES)}")
        print("price observations are tagged source='seed', so the API reports "
              "those bands as desk-research until the price walk replaces them.")
    finally:
        db.close()


if __name__ == "__main__":
    run()
