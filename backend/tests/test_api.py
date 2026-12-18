"""End-to-end API tests: enrolment, price board, sync, idempotency, flags."""

from __future__ import annotations

import pytest

from tests.conftest import Signer, auth, enrol

REG_PIMPRI = "MPCB-EW-SAMPLE-001"


# ----------------------------------------------------------------- enrolment


def test_health(client):
    body = client.get("/health").json()
    assert body["curve"] == "P-256"


def test_enrolment_round_trip(client, collector: Signer):
    token = enrol(client, collector)
    me = client.get("/devices/me", headers=auth(token)).json()
    assert me["role"] == "collector"
    assert len(me["fingerprint"]) == 6


def test_enrolment_requires_a_valid_signature(client, collector: Signer,
                                              recycler: Signer):
    nonce = client.post("/devices/challenge",
                        json={"public_key": collector.public_key}).json()
    # signed by the wrong device
    r = client.post("/devices/enrol", json={
        "public_key": collector.public_key,
        "nonce": nonce["nonce"],
        "signature": recycler.sign(nonce["sign_this"]),
        "role": "collector",
    })
    assert r.status_code == 401


def test_a_nonce_cannot_be_used_twice(client, collector: Signer):
    nonce = client.post("/devices/challenge",
                        json={"public_key": collector.public_key}).json()
    payload = {
        "public_key": collector.public_key,
        "nonce": nonce["nonce"],
        "signature": collector.sign(nonce["sign_this"]),
        "role": "collector",
    }
    assert client.post("/devices/enrol", json=payload).status_code == 200
    assert client.post("/devices/enrol", json=payload).status_code == 401


def test_endpoints_reject_an_unenrolled_device(client):
    assert client.get("/handovers").status_code == 401
    assert client.get("/prices/board?locality=Hadapsar").status_code == 401


def test_recycler_enrolment_binds_to_a_registered_facility(client, recycler: Signer):
    token = enrol(client, recycler, role="recycler", registration_no=REG_PIMPRI)
    assert client.get("/devices/me", headers=auth(token)).json()["recycler_id"]


def test_unknown_facility_is_refused(client, recycler: Signer):
    nonce = client.post("/devices/challenge",
                        json={"public_key": recycler.public_key}).json()
    r = client.post("/devices/enrol", json={
        "public_key": recycler.public_key, "nonce": nonce["nonce"],
        "signature": recycler.sign(nonce["sign_this"]), "role": "recycler",
        "recycler_registration_no": "MPCB-EW-DOES-NOT-EXIST",
    })
    assert r.status_code == 404


# ----------------------------------------------------------------- prices


def test_price_board_is_labelled_desk_research_before_any_handovers(
        client, collector: Signer):
    token = enrol(client, collector)
    board = client.get("/prices/board?locality=Hadapsar", headers=auth(token)).json()
    assert len(board["bands"]) == 8
    pcb = next(b for b in board["bands"] if b["material"] == "PCB")
    assert pcb["evidence"] == "desk-research"
    assert pcb["confirmed"] == 0
    assert pcb["low_paise"] < pcb["median_paise"] < pcb["high_paise"]
    assert board["notice"]


def test_band_is_robust_to_one_absurd_observation(client, collector: Signer):
    """A mean would be dragged a long way by a single wrong quote. The median
    and MAD should barely move."""
    from app.db import SessionLocal
    from app.models import PriceObservation
    from app.pricing import compute_band

    db = SessionLocal()
    try:
        before = compute_band(db, "CRT", "Hadapsar")
        db.add(PriceObservation(material="CRT", locality="Hadapsar",
                                price_paise=900_000, source="seed"))
        db.commit()
        after = compute_band(db, "CRT", "Hadapsar")
        assert abs(after.median_paise - before.median_paise) < 200
        assert after.is_outlier(900_000)
    finally:
        db.close()


# ----------------------------------------------------------------- handovers


def _submit(client, token, offer_wire, return_wire, locality="Pimpri-Chinchwad"):
    return client.post("/handovers/batch", headers=auth(token), json={
        "handovers": [{"offer_wire": offer_wire, "return_wire": return_wire,
                       "locality": locality}]})


def test_clean_handover_is_accepted_and_flagless(client, collector: Signer,
                                                 recycler: Signer):
    rec_token = enrol(client, recycler, role="recycler", registration_no=REG_PIMPRI)
    offer_wire, offer_msg = collector.offer(lot8="c1000001")
    return_wire = recycler.counter_sign(offer_msg, lot8="c1000001")

    body = _submit(client, rec_token, offer_wire, return_wire).json()
    assert body["accepted"] == 1
    result = body["results"][0]
    assert result["accepted"] and not result["duplicate"]
    assert result["reference"].startswith("KC-")
    assert result["flags"] == []
    # 11.8 kg at Rs 235.00 -> 277300 paise
    assert result["amount_paise"] == 277_300


def test_resubmitting_the_same_handover_is_idempotent(client, collector: Signer,
                                                      recycler: Signer):
    rec_token = enrol(client, recycler, role="recycler", registration_no=REG_PIMPRI)
    offer_wire, offer_msg = collector.offer(lot8="c1000002", photo="lot two")
    return_wire = recycler.counter_sign(offer_msg, lot8="c1000002")

    first = _submit(client, rec_token, offer_wire, return_wire).json()["results"][0]
    second = _submit(client, rec_token, offer_wire, return_wire).json()
    assert second["duplicates"] == 1
    assert second["accepted"] == 0
    assert second["results"][0]["reference"] == first["reference"]


def test_underweight_handover_is_accepted_but_flagged(client, collector: Signer,
                                                      recycler: Signer):
    """Flags never block. The platform records and flags; blocking a sale at the
    gate would push the next one off platform."""
    rec_token = enrol(client, recycler, role="recycler", registration_no=REG_PIMPRI)
    offer_wire, offer_msg = collector.offer(lot8="c1000003", est_kg=12.4,
                                            photo="lot three")
    return_wire = recycler.counter_sign(offer_msg, lot8="c1000003", measured_kg=4.0)

    result = _submit(client, rec_token, offer_wire, return_wire).json()["results"][0]
    assert result["accepted"]
    assert [f["code"] for f in result["flags"]] == ["WEIGHT_GAP"]


def test_reused_photograph_is_flagged(client, collector: Signer, recycler: Signer):
    rec_token = enrol(client, recycler, role="recycler", registration_no=REG_PIMPRI)
    shared = "the very same photograph"

    offer_a, msg_a = collector.offer(lot8="c1000004", photo=shared)
    _submit(client, rec_token, offer_a, recycler.counter_sign(msg_a, lot8="c1000004"))

    offer_b, msg_b = collector.offer(lot8="c1000005", photo=shared)
    result = _submit(client, rec_token, offer_b,
                     recycler.counter_sign(msg_b, lot8="c1000005")).json()["results"][0]
    assert "DUPLICATE_PHOTO" in [f["code"] for f in result["flags"]]


def test_distant_handover_is_flagged(client, collector: Signer, recycler: Signer):
    rec_token = enrol(client, recycler, role="recycler", registration_no=REG_PIMPRI)
    # Chhatrapati Sambhajinagar, far from the Pimpri facility
    offer_wire, offer_msg = collector.offer(lot8="c1000006", photo="far away lot",
                                            lat=19.8762, lon=75.3433)
    result = _submit(client, rec_token, offer_wire,
                     recycler.counter_sign(offer_msg, lot8="c1000006")).json()["results"][0]
    assert "GPS_MISMATCH" in [f["code"] for f in result["flags"]]


def test_tampered_handover_is_rejected(client, collector: Signer, recycler: Signer):
    rec_token = enrol(client, recycler, role="recycler", registration_no=REG_PIMPRI)
    offer_a, msg_a = collector.offer(lot8="c1000007", photo="lot seven")
    offer_b, _ = collector.offer(lot8="c1000008", photo="lot eight")
    return_for_a = recycler.counter_sign(msg_a, lot8="c1000007")

    body = _submit(client, rec_token, offer_b, return_for_a).json()
    assert body["rejected"] == 1
    assert "return bound to this exact lot" in body["results"][0]["error"]


# ----------------------------------------------------------------- ledger


def test_ledger_shows_only_your_own_handovers(client, collector: Signer,
                                              recycler: Signer):
    col_token = enrol(client, collector)
    rec_token = enrol(client, recycler, role="recycler", registration_no=REG_PIMPRI)
    offer_wire, offer_msg = collector.offer(lot8="c1000009", photo="lot nine")
    _submit(client, rec_token, offer_wire,
            recycler.counter_sign(offer_msg, lot8="c1000009"))

    mine = client.get("/handovers", headers=auth(col_token)).json()
    assert mine["count"] >= 1
    assert all(h["reference"].startswith("KC-") for h in mine["handovers"])

    stranger = Signer()
    other_token = enrol(client, stranger)
    assert client.get("/handovers", headers=auth(other_token)).json()["count"] == 0


def test_traceability_export_is_a_csv_with_fingerprints(client, collector: Signer,
                                                        recycler: Signer):
    rec_token = enrol(client, recycler, role="recycler", registration_no=REG_PIMPRI)
    offer_wire, offer_msg = collector.offer(lot8="c1000010", photo="lot ten")
    _submit(client, rec_token, offer_wire,
            recycler.counter_sign(offer_msg, lot8="c1000010"))

    r = client.get("/reports/traceability.csv", headers=auth(rec_token))
    assert r.status_code == 200
    assert "text/csv" in r.headers["content-type"]
    header, *rows = r.text.strip().splitlines()
    assert "seller_fingerprint" in header and "recycler_fingerprint" in header
    assert len(rows) >= 1


# ----------------------------------------------------------------- recyclers


def test_recycler_lookup_is_ranked_by_distance(client, collector: Signer):
    token = enrol(client, collector)
    rows = client.get("/recyclers?lat=18.6298&lon=73.7997&material=PCB",
                      headers=auth(token)).json()
    assert rows
    assert rows[0]["distance_km"] < 1
    assert all(r["auth_status"] == "active" for r in rows)
    distances = [r["distance_km"] for r in rows]
    assert distances == sorted(distances)


def test_lot_upload_is_idempotent(client, collector: Signer):
    token = enrol(client, collector)
    lot = {"lot_uid": "11111111-2222-3333-4444-555555555555", "lot8": "11111111",
           "material": "CABLE", "est_kg": 8.0,
           "photo_sha256": "ab" * 32, "lat": 18.63, "lon": 73.80,
           "locality": "Pimpri-Chinchwad", "created_ts": 1_767_000_000}
    first = client.post("/lots/batch", headers=auth(token), json={"lots": [lot]}).json()
    second = client.post("/lots/batch", headers=auth(token), json={"lots": [lot]}).json()
    assert first["stored"] == 1
    assert second["stored"] == 0 and second["already_known"] == 1
