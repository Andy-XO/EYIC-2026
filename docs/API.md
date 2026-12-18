# API

Interactive docs are generated at `/docs` when the server is running. This page covers the parts
the generated docs cannot explain: why each endpoint behaves the way it does.

Base URL in development: `http://<laptop-ip>:8000`

---

## Authentication

There is no password anywhere in this API. A device proves it holds the private key behind the
public key it claims, and that same key signs handovers, so the identity and the evidence are
bound to one secret.

### `POST /devices/challenge`

```json
{ "public_key": "BHk...base64url, 65-byte uncompressed P-256 point" }
```

Returns a single-use nonce and, importantly, `sign_this`: the exact string to sign. The client
never has to guess the format, which removes a whole class of integration bug.

```json
{ "nonce": "xK3...", "expires_in": 300, "sign_this": "kabadichain-enrol:xK3..." }
```

### `POST /devices/enrol`

```json
{
  "public_key": "BHk...",
  "nonce": "xK3...",
  "signature": "base64url r||s over sign_this",
  "role": "collector",
  "locality": "Pimpri-Chinchwad"
}
```

Returns a bearer token. The nonce is consumed; replaying it returns 401.

The token lives for two weeks by default. That is deliberate: a collector may not pass a tower for
days, and forcing a round trip to keep working would defeat the offline design. The token grants
nothing beyond submitting evidence signed by that same key, so a stolen token cannot forge a
handover.

A recycler device adds `recycler_registration_no` and is bound to a facility in the registry. An
inactive authorisation is refused at enrolment rather than at handover, because routing a
collector to a lapsed facility produces a worthless record.

---

## `GET /prices/board?locality=...`

Every material for one locality in a single call, so the app can cache the whole board and serve
the price screen with no network.

Each band carries `evidence`: `field`, `mixed` or `desk-research`, plus `n` and `confirmed`. The
app labels the screen from that field. A band computed only from seed numbers must never be shown
as though it came from the market.

---

## `POST /lots/batch`

Lots are context, not evidence. The handover carries everything verification needs; lots are
uploaded so the server can resolve localities and report flows. An already-known `lot_uid` is
skipped silently, so a client that resends is harmless.

---

## `POST /handovers/batch`

The core endpoint. For each submission the server:

1. Parses both wire strings
2. Verifies the seller signature over the offer
3. Confirms the return record is bound to the exact offer that was signed
4. Verifies the recycler signature over the measured weight
5. Derives the reference from the two signatures
6. Evaluates the four anomaly rules
7. Records the confirmed price as a new observation for the band engine

A failure at any of steps 2 to 4 rejects the record and writes an audit event.

**Idempotency.** The reference is the natural primary key. Re-submitting the same evidence returns
`duplicate: true` with the original reference and creates nothing. A client that times out mid-sync
can simply send everything again.

**Flags never block.** A handover with `WEIGHT_GAP` is still accepted and still gets a reference.
The platform does not stand between two people and a transaction; blocking a sale at the gate
guarantees the next one happens off platform. It records, verifies and flags for audit.

Batched because a collector who reconnects may have a week of records, and one request each over a
2G connection is not a plan.

---

## `GET /handovers`

The ledger. A device sees handovers it signed, on either side, and nothing else. The filter is on
the key in the signed record, not on a user id, so there is no way to widen it by tampering with a
request.

---

## `GET /reports/traceability.csv`

The audit-ready first-mile export: one row per verified handover with both key fingerprints, the
photo digest, the flags, and the reference an auditor can re-derive from the stored signatures.

This file is the thing a recycler is actually paying for. Everything else in the product exists to
make this file credible.

---

## `GET /recyclers?lat=&lon=&material=`

Ranked by distance, active authorisations only.

Distance is computed in Python because the development database is SQLite. On PostgreSQL the same
filter runs as `ST_DWithin` against a geography column. That is the only place in the codebase
where the two databases differ, and it is commented in `routers/recyclers.py`.
