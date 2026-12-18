"""Device enrolment: challenge, sign, token."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.db import get_db
from app.models import AuditEvent, Device, Recycler
from app.protocol import ProtocolError, fingerprint, load_public_key
from app.schemas import ChallengeRequest, ChallengeResponse, EnrolRequest, TokenResponse
from app.security import consume_challenge, current_device, issue_token, new_challenge

router = APIRouter(prefix="/devices", tags=["devices"])


@router.post("/challenge", response_model=ChallengeResponse)
def challenge(body: ChallengeRequest, db: Session = Depends(get_db)) -> ChallengeResponse:
    """Step one of enrolment. The device asks for a nonce; the response tells it
    the exact string to sign, so the client never has to guess the format."""
    try:
        load_public_key(body.public_key)
    except ProtocolError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from None

    row = new_challenge(db, body.public_key)
    return ChallengeResponse(
        nonce=row.nonce,
        expires_in=settings().challenge_ttl_seconds,
        sign_this=f"kabadichain-enrol:{row.nonce}",
    )


@router.post("/enrol", response_model=TokenResponse)
def enrol(body: EnrolRequest, db: Session = Depends(get_db)) -> TokenResponse:
    """Step two. A valid signature over the nonce proves the device holds the
    private key, which is the only credential this system has."""
    if not consume_challenge(db, body.public_key, body.nonce, body.signature):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED,
                            "challenge invalid, expired, already used, or signature does not verify")

    device = db.scalar(select(Device).where(Device.public_key == body.public_key))
    if device is None:
        device = Device(
            public_key=body.public_key,
            fingerprint=fingerprint(body.public_key),
            role=body.role,
            display_name=body.display_name,
            locality=body.locality,
        )
        db.add(device)
        db.add(AuditEvent(kind="device_enrolled", actor_key=body.public_key,
                          detail={"role": body.role}))
    else:
        # Re-enrolment after a token expiry keeps the identity and refreshes the
        # profile. The key is the identity; nothing else about it can change.
        device.role = body.role
        if body.display_name:
            device.display_name = body.display_name
        if body.locality:
            device.locality = body.locality

    if body.role == "recycler" and body.recycler_registration_no:
        facility = db.scalar(select(Recycler).where(
            Recycler.registration_no == body.recycler_registration_no))
        if facility is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND,
                                "no authorised recycler with that registration number")
        if facility.auth_status != "active":
            raise HTTPException(status.HTTP_403_FORBIDDEN,
                                f"recycler authorisation is {facility.auth_status}")
        device.recycler_id = facility.id

    db.commit()
    db.refresh(device)

    return TokenResponse(
        access_token=issue_token(device),
        expires_in=settings().access_token_minutes * 60,
        fingerprint=device.fingerprint,
        role=device.role,
    )


@router.get("/me")
def me(device: Device = Depends(current_device)) -> dict:
    return {
        "fingerprint": device.fingerprint,
        "role": device.role,
        "locality": device.locality,
        "recycler_id": device.recycler_id,
        "enrolled_at": device.enrolled_at,
    }
