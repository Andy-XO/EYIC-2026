"""Test fixtures.

The `signer` fixture is the important one: it is a minimal, independent
implementation of the client side of the protocol. It builds and signs records
the way the phone does, so every test below exercises real signatures rather
than mocks.
"""

from __future__ import annotations

import hashlib
import json
import os
import tempfile

import pytest
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric import utils as asym_utils
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

_tmp = tempfile.mkdtemp(prefix="kc-test-")
os.environ["KC_DATABASE_URL"] = f"sqlite:///{_tmp}/test.db"
os.environ["KC_JWT_SECRET"] = "test-secret-at-least-32-bytes-long-for-hs256"

from app.db import Base, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.protocol import b64u_encode, canonical  # noqa: E402


class Signer:
    """A stand-in for one phone."""

    def __init__(self) -> None:
        self._key = ec.generate_private_key(ec.SECP256R1())
        raw = self._key.public_key().public_bytes(Encoding.X962,
                                                  PublicFormat.UncompressedPoint)
        self.public_key = b64u_encode(raw)

    def sign(self, message: str) -> str:
        """Emit the compact r||s pair, which is what WebCrypto and
        @noble/curves produce, not DER."""
        der = self._key.sign(message.encode("utf-8"), ec.ECDSA(hashes.SHA256()))
        r, s = asym_utils.decode_dss_signature(der)
        return b64u_encode(r.to_bytes(32, "big") + s.to_bytes(32, "big"))

    def offer(self, *, lot8="a1b2c3d4", material="PCB", est_kg=12.4,
              photo="a photograph of a lot", lat=18.6298, lon=73.7997, ts=1_767_000_000):
        photo16 = hashlib.sha256(photo.encode()).hexdigest()[:16]
        body = ["KC1", lot8, material, round(est_kg * 10), photo16,
                round(lat * 10000), round(lon * 10000), ts, self.public_key]
        message = canonical(body)
        return json.dumps(body + [self.sign(message)], separators=(",", ":")), message

    def counter_sign(self, offer_message: str, *, lot8="a1b2c3d4", measured_kg=11.8,
                     rupees_per_kg=235.0, ts=1_767_000_300):
        token = hashlib.sha256(offer_message.encode()).hexdigest()[:16]
        body = ["KC1R", lot8, token, round(measured_kg * 10),
                round(rupees_per_kg * 100), ts, self.public_key]
        message = canonical(body)
        return json.dumps(body + [self.sign(message)], separators=(",", ":"))


@pytest.fixture(scope="session", autouse=True)
def _schema():
    Base.metadata.create_all(bind=engine)
    import seed
    seed.run()
    yield


@pytest.fixture
def client():
    from fastapi.testclient import TestClient
    with TestClient(app) as c:
        yield c


@pytest.fixture
def collector() -> Signer:
    return Signer()


@pytest.fixture
def recycler() -> Signer:
    return Signer()


def enrol(client, signer: Signer, role="collector", registration_no=None) -> str:
    """Full challenge-response enrolment, returning a bearer token."""
    r = client.post("/devices/challenge", json={"public_key": signer.public_key})
    assert r.status_code == 200, r.text
    body = r.json()
    payload = {
        "public_key": signer.public_key,
        "nonce": body["nonce"],
        "signature": signer.sign(body["sign_this"]),
        "role": role,
        "locality": "Pimpri-Chinchwad",
    }
    if registration_no:
        payload["recycler_registration_no"] = registration_no
    r = client.post("/devices/enrol", json=payload)
    assert r.status_code == 200, r.text
    return r.json()["access_token"]


def auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}
