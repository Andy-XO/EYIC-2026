"""Device authentication.

There are no passwords in this system, and that is a product decision as much as
a security one. The user group has good reasons to be wary of registering, and a
password is one more thing to lose. The key pair the phone already generates to
sign handovers is the identity.

Enrolment:   POST /devices/challenge  -> server stores a nonce
             POST /devices/enrol      -> device returns the nonce signed
Re-auth:     the same two calls. The nonce is single use and expires.

The access token is long lived on purpose: a collector may not pass a tower for
days, and forcing a round trip to keep working would defeat the whole offline
design. The token grants nothing beyond submitting evidence signed by that same
key, so a stolen token cannot forge a handover.
"""

from __future__ import annotations

import datetime as dt
import secrets

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.db import get_db
from app.models import Challenge, Device, utcnow
from app.protocol import verify_signature

bearer = HTTPBearer(auto_error=False)


def new_challenge(db: Session, public_key: str) -> Challenge:
    challenge = Challenge(public_key=public_key, nonce=secrets.token_urlsafe(24))
    db.add(challenge)
    db.commit()
    db.refresh(challenge)
    return challenge


def consume_challenge(db: Session, public_key: str, nonce: str, signature: str) -> bool:
    """A nonce is valid once, for the key it was issued to, inside its window."""
    row = db.scalar(select(Challenge).where(Challenge.nonce == nonce))
    if row is None or row.consumed or row.public_key != public_key:
        return False

    issued = row.issued_at
    if issued.tzinfo is None:                     # SQLite returns naive datetimes
        issued = issued.replace(tzinfo=dt.timezone.utc)
    if (utcnow() - issued).total_seconds() > settings().challenge_ttl_seconds:
        return False

    # The signed message pins the nonce to the key, so a nonce captured in
    # transit cannot be replayed by a different device.
    if not verify_signature(public_key, f"kabadichain-enrol:{nonce}", signature):
        return False

    row.consumed = True
    db.commit()
    return True


def issue_token(device: Device) -> str:
    cfg = settings()
    now = utcnow()
    payload = {
        "sub": device.public_key,
        "fp": device.fingerprint,
        "role": device.role,
        "did": device.id,
        "iat": int(now.timestamp()),
        "exp": int((now + dt.timedelta(minutes=cfg.access_token_minutes)).timestamp()),
    }
    return jwt.encode(payload, cfg.jwt_secret, algorithm=cfg.jwt_algorithm)


def current_device(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> Device:
    if creds is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "device token required")
    cfg = settings()
    try:
        payload = jwt.decode(creds.credentials, cfg.jwt_secret, algorithms=[cfg.jwt_algorithm])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "token expired, re-enrol") from None
    except jwt.InvalidTokenError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid token") from None

    device = db.scalar(select(Device).where(Device.public_key == payload["sub"]))
    if device is None or not device.active:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "device not enrolled")

    device.last_seen_at = utcnow()
    db.commit()
    return device


def require_role(*roles: str):
    def dependency(device: Device = Depends(current_device)) -> Device:
        if device.role not in roles:
            raise HTTPException(status.HTTP_403_FORBIDDEN,
                                f"this endpoint is for {' or '.join(roles)} devices")
        return device

    return dependency
