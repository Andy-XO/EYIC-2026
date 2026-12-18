"""The KabadiChain wire protocol.

This module is the specification. The mobile app carries a TypeScript
translation of it in mobile/src/protocol.ts, and the two must agree byte for
byte; tests/test_protocol.py checks that a signature made by the app's library
verifies here.

OFFER   collector -> recycler, as a QR code
  ["KC1",  lot8, material, kg_x10, photo16, lat_e4, lon_e4, ts, seller_pub, seller_sig]

RETURN  recycler -> collector, as a QR code
  ["KC1R", lot8, offer16, meas_kg_x10, price_paise, ts, recycler_pub, recycler_sig]

Four rules make this signable and portable:

1. Fixed-position arrays, never objects. JSON object key order is not guaranteed
   across languages; array order is. The bytes TypeScript signs are the bytes
   Python verifies.
2. Integers only. Floats serialise differently between platforms. Weight travels
   in units of 100 g, price in paise, coordinates scaled by 1e4.
3. Coordinates at 1e4 are about 11 m. That is deliberate: enough to tell two
   localities apart, not enough to record a collector's doorstep.
4. offer16, the digest of the exact offer message that was signed, travels inside
   the return code. A return signature that is cryptographically valid is still
   rejected if it was produced against a different lot. Without this rule a
   recycler could reuse one counter-signature across many lots.
"""

from __future__ import annotations

import base64
import hashlib
import json
from dataclasses import dataclass

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric import utils as asym_utils

CURVE = ec.SECP256R1()
CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"   # no I, L, O or U
MATERIALS = ("PCB", "CABLE", "LION", "PBACID", "CRT", "LCD", "MOTOR", "PLAST")


class ProtocolError(ValueError):
    """The wire string is not a valid KabadiChain record."""


# ---------------------------------------------------------------- encoding


def b64u_decode(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def b64u_encode(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def canonical(parts: list) -> str:
    """The exact string that gets signed. separators matters: JavaScript's
    JSON.stringify emits no spaces, so Python must not either."""
    return json.dumps(parts, separators=(",", ":"), ensure_ascii=False)


def fingerprint(public_key_b64: str) -> str:
    """Six hex characters a human can read aloud to confirm two devices."""
    digest = hashlib.sha256(b64u_decode(public_key_b64)).hexdigest()
    return digest[:6].upper()


# ---------------------------------------------------------------- signatures


def load_public_key(pub_b64: str) -> ec.EllipticCurvePublicKey:
    """The QR carries the uncompressed SEC1 point, 0x04 || X || Y, 65 bytes."""
    raw = b64u_decode(pub_b64)
    if len(raw) != 65 or raw[0] != 0x04:
        raise ProtocolError("public key is not an uncompressed P-256 point")
    return ec.EllipticCurvePublicKey.from_encoded_point(CURVE, raw)


def verify_signature(pub_b64: str, message: str, sig_b64: str) -> bool:
    """WebCrypto and @noble/curves both emit the compact r||s pair, 64 bytes.
    Python's cryptography wants DER, so the pair is re-encoded before checking.
    This is the only place the two ecosystems disagree on convention."""
    try:
        raw = b64u_decode(sig_b64)
    except Exception:
        return False
    if len(raw) != 64:
        return False
    r = int.from_bytes(raw[:32], "big")
    s = int.from_bytes(raw[32:], "big")
    try:
        key = load_public_key(pub_b64)
        key.verify(asym_utils.encode_dss_signature(r, s), message.encode("utf-8"),
                   ec.ECDSA(hashes.SHA256()))
        return True
    except (InvalidSignature, ProtocolError, ValueError):
        return False


# ---------------------------------------------------------------- records


@dataclass(frozen=True)
class Offer:
    lot8: str
    material: str
    est_kg: float
    photo16: str
    lat: float
    lon: float
    ts: int
    public_key: str
    signature: str
    message: str

    @property
    def token(self) -> str:
        """The binding token: 16 hex characters of the digest of the signed
        offer message. 64 bits, ample to make replay infeasible in this setting
        and small enough to keep the return QR scannable."""
        return hashlib.sha256(self.message.encode("utf-8")).hexdigest()[:16]

    def verify(self) -> bool:
        return verify_signature(self.public_key, self.message, self.signature)


@dataclass(frozen=True)
class Return:
    lot8: str
    offer16: str
    measured_kg: float
    price_paise: int
    ts: int
    public_key: str
    signature: str
    message: str

    def verify(self) -> bool:
        return verify_signature(self.public_key, self.message, self.signature)


def parse_offer(wire: str) -> Offer:
    try:
        a = json.loads(wire)
    except json.JSONDecodeError as exc:
        raise ProtocolError("offer is not valid JSON") from exc
    if not isinstance(a, list) or len(a) != 10 or a[0] != "KC1":
        raise ProtocolError("not an offer record")
    if a[2] not in MATERIALS:
        raise ProtocolError(f"unknown material {a[2]!r}")
    return Offer(
        lot8=a[1], material=a[2], est_kg=a[3] / 10, photo16=a[4],
        lat=a[5] / 10000, lon=a[6] / 10000, ts=a[7],
        public_key=a[8], signature=a[9], message=canonical(a[:9]),
    )


def parse_return(wire: str) -> Return:
    try:
        a = json.loads(wire)
    except json.JSONDecodeError as exc:
        raise ProtocolError("return is not valid JSON") from exc
    if not isinstance(a, list) or len(a) != 8 or a[0] != "KC1R":
        raise ProtocolError("not a return record")
    return Return(
        lot8=a[1], offer16=a[2], measured_kg=a[3] / 10, price_paise=a[4],
        ts=a[5], public_key=a[6], signature=a[7], message=canonical(a[:7]),
    )


def reference(offer_sig: str, return_sig: str) -> str:
    """Derived, not allocated.

    The server does not hand out a number from a sequence, it recomputes one
    from the evidence. Two consequences: a device that has been offline for days
    already knows the reference its handover will get, and a retry after a
    dropped connection recomputes the same key rather than inserting a duplicate.

    Crockford base32 omits I, L, O and U, the four characters that get misread
    or misheard as 1 and 0, so a reference survives being read over a phone call.
    """
    digest = hashlib.sha256(f"{offer_sig}|{return_sig}".encode()).digest()
    body = "".join(CROCKFORD[digest[i] % 32] for i in range(6))
    return f"KC-{body[:3]}-{body[3:]}"


def offer_token_of(offer_message: str) -> str:
    """The binding token for a raw offer message, for callers that have the
    message but not a parsed Offer."""
    return hashlib.sha256(offer_message.encode("utf-8")).hexdigest()[:16]


@dataclass(frozen=True)
class VerificationStep:
    name: str
    ok: bool
    note: str = ""


@dataclass
class Verification:
    steps: list[VerificationStep]
    ok: bool = False
    offer: Offer | None = None
    ret: Return | None = None
    reference: str | None = None

    @property
    def failed_step(self) -> str | None:
        for step in self.steps:
            if not step.ok:
                return step.name
        return None


def verify_handover(offer_wire: str, return_wire: str) -> Verification:
    """The whole security argument, in five checks."""
    steps: list[VerificationStep] = []

    try:
        offer = parse_offer(offer_wire)
        steps.append(VerificationStep("offer record readable", True, offer.material))
    except ProtocolError as exc:
        return Verification([VerificationStep("offer record readable", False, str(exc))])

    try:
        ret = parse_return(return_wire)
        steps.append(VerificationStep("return record readable", True))
    except ProtocolError as exc:
        steps.append(VerificationStep("return record readable", False, str(exc)))
        return Verification(steps, offer=offer)

    seller_ok = offer.verify()
    steps.append(VerificationStep("seller signature over lot", seller_ok,
                                  f"key {fingerprint(offer.public_key)}"))

    bound = offer.token == ret.offer16 and offer.lot8 == ret.lot8
    steps.append(VerificationStep(
        "return bound to this exact lot", bound,
        offer.token if bound else f"expected {offer.token}, code carries {ret.offer16}"))

    recycler_ok = ret.verify()
    steps.append(VerificationStep("recycler signature over measured weight", recycler_ok,
                                  f"key {fingerprint(ret.public_key)}"))

    result = Verification(steps, ok=seller_ok and bound and recycler_ok, offer=offer, ret=ret)
    if result.ok:
        result.reference = reference(offer.signature, ret.signature)
    return result
