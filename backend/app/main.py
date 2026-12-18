"""KabadiChain API.

Run locally:   uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
Interactive:   http://localhost:8000/docs
"""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.db import Base, engine
from app.routers import devices, prices, recyclers, sync

DESCRIPTION = """
First-mile traceability for India's informal e-waste chain.

Devices authenticate with the same P-256 key pair they use to sign handovers,
so there are no passwords anywhere in this API. A handover is accepted only if
both signatures verify and the return record is bound to the exact offer that
was signed. The handover reference is derived from the two signatures rather
than allocated, which makes submission idempotent: a phone that retries after a
dropped connection recomputes the same reference instead of creating a duplicate.
"""


@asynccontextmanager
async def lifespan(app: FastAPI):
    # create_all is fine for development and for the pilot. Alembic owns the
    # schema in production; see alembic/versions.
    Base.metadata.create_all(bind=engine)
    yield


app = FastAPI(
    title=settings().app_name,
    version="1.0.0",
    description=DESCRIPTION,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings().cors_origins,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(devices.router)
app.include_router(prices.router)
app.include_router(recyclers.router)
app.include_router(sync.router)


@app.get("/health", tags=["meta"])
def health() -> dict:
    return {
        "ok": True,
        "environment": settings().environment,
        "curve": "P-256",
        "hash": "SHA-256",
        "signature_encoding": "compact r||s, base64url",
    }
