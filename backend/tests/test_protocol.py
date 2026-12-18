"""Protocol-level tests. These are the ones that matter if the app and the
server ever disagree."""

from __future__ import annotations

import json

import pytest

from app.protocol import (
    ProtocolError,
    canonical,
    fingerprint,
    parse_offer,
    parse_return,
    reference,
    verify_handover,
)
from tests.conftest import Signer


def test_canonical_matches_javascript_json_stringify():
    # JSON.stringify(["KC1","ab",12,"x"]) in a browser produces exactly this.
    assert canonical(["KC1", "ab", 12, "x"]) == '["KC1","ab",12,"x"]'


def test_offer_round_trips_and_verifies(collector: Signer):
    wire, _ = collector.offer()
    offer = parse_offer(wire)
    assert offer.material == "PCB"
    assert offer.est_kg == pytest.approx(12.4)
    assert offer.verify()


def test_editing_the_weight_breaks_the_signature(collector: Signer):
    wire, _ = collector.offer()
    tampered = json.loads(wire)
    tampered[3] = 40                       # claim 4.0 kg instead of 12.4
    assert not parse_offer(json.dumps(tampered, separators=(",", ":"))).verify()


def test_swapping_the_public_key_breaks_the_signature(collector: Signer,
                                                      recycler: Signer):
    wire, _ = collector.offer()
    swapped = json.loads(wire)
    swapped[8] = recycler.public_key
    assert not parse_offer(json.dumps(swapped, separators=(",", ":"))).verify()


def test_unknown_material_is_rejected(collector: Signer):
    wire, _ = collector.offer()
    bad = json.loads(wire)
    bad[2] = "GOLD"
    with pytest.raises(ProtocolError):
        parse_offer(json.dumps(bad, separators=(",", ":")))


def test_full_handover_verifies(collector: Signer, recycler: Signer):
    offer_wire, offer_msg = collector.offer()
    return_wire = recycler.counter_sign(offer_msg)
    result = verify_handover(offer_wire, return_wire)
    assert result.ok, result.failed_step
    assert result.reference.startswith("KC-")
    assert len(result.steps) == 5


def test_return_replayed_against_another_lot_is_rejected(collector: Signer,
                                                         recycler: Signer):
    """The single most important test in this file. The recycler's signature is
    cryptographically valid; the record is still rejected because it was signed
    against a different offer."""
    offer_a, msg_a = collector.offer(lot8="aaaaaaaa")
    offer_b, _ = collector.offer(lot8="bbbbbbbb", photo="a different lot")
    return_for_a = recycler.counter_sign(msg_a, lot8="aaaaaaaa")

    assert parse_return(return_for_a).verify()          # signature itself is fine
    result = verify_handover(offer_b, return_for_a)
    assert not result.ok
    assert result.failed_step == "return bound to this exact lot"


def test_reference_is_derived_not_random(collector: Signer, recycler: Signer):
    offer_wire, offer_msg = collector.offer()
    return_wire = recycler.counter_sign(offer_msg)
    first = verify_handover(offer_wire, return_wire).reference
    second = verify_handover(offer_wire, return_wire).reference
    assert first == second


def test_reference_omits_the_confusable_characters(collector: Signer,
                                                   recycler: Signer):
    """Crockford base32 drops I, L, O and U, the four that get misheard or
    misread as 1 and 0, so a reference can be read aloud over a phone call."""
    offer_wire, offer_msg = collector.offer()
    ref = verify_handover(offer_wire, recycler.counter_sign(offer_msg)).reference
    assert not set("ILOU") & set(ref.replace("KC-", "", 1))


def test_different_signatures_give_different_references():
    assert reference("sigA", "sigB") != reference("sigB", "sigA")


def test_fingerprint_is_stable(collector: Signer):
    assert fingerprint(collector.public_key) == fingerprint(collector.public_key)
    assert len(fingerprint(collector.public_key)) == 6


def test_garbage_is_rejected_cleanly():
    result = verify_handover("not json at all", "[]")
    assert not result.ok
    assert result.steps[0].name == "offer record readable"


def test_coordinates_are_rounded_to_about_eleven_metres(collector: Signer):
    """A deliberate privacy limit: enough to tell localities apart, not enough
    to record a collector's doorstep."""
    wire, _ = collector.offer(lat=18.629812345, lon=73.799787654)
    offer = parse_offer(wire)
    assert offer.lat == pytest.approx(18.6298, abs=1e-4)
    assert offer.lon == pytest.approx(73.7998, abs=1e-4)
