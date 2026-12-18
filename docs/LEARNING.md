# KabadiChain — Learning Guide

**What is actually implemented, and how it works.**

This guide is written to be *read in order*. It starts from the one idea the whole
system turns on, then walks down into the code module by module, and ends with three
end‑to‑end traces you can follow line by line. Every file and function named here is
real and in the repository — open them alongside this document.

- `mobile/` — the React Native (Expo, TypeScript) app, both roles in one codebase.
- `backend/` — the FastAPI + SQLAlchemy server.
- The two share **one wire protocol**, implemented twice (TS + Python) and proven
  byte‑identical by a cross‑platform test.

---

## 0. How to read this guide

| If you want to… | Read |
|---|---|
| Understand the whole thing in 5 minutes | §1 The one idea, §2 Architecture |
| Understand the security/crypto core | §3 The protocol (the heart) |
| Learn the app code | §4 Mobile, module by module |
| Learn the server code | §5 Backend, module by module |
| See it all work together | §6 Three end‑to‑end traces |
| Know *why* each choice was made | §7 Design principles |
| Look something up | §8 Glossary, §9 File map |

A **collector** is a kabadiwala / waste‑picker (the seller). A **recycler** is an
authorised recycling facility (the buyer). A **handover** is one sale of one lot.

---

## 1. The one idea

Two phones, possibly with **no internet**, need to produce a record of a sale that a
third party (a recycler's auditor, a regulator) can later trust completely — without
either phone being able to forge or alter it.

The answer is **two digital signatures exchanged as QR codes**:

```
   COLLECTOR phone                         RECYCLER phone
   ──────────────                          ──────────────
   raise a lot, sign it  ──  OFFER QR  ──▶  verify collector's signature
                                            weigh, price, counter‑sign
   verify it's bound   ◀──  RETURN QR  ──   show return
   to my exact offer
   ───────────────────────────────────────────────────────
   both phones now hold the SAME double‑signed record, offline
```

Later, whenever either phone reaches a network, it uploads the record. The server
**re‑verifies both signatures**, confirms the return was bound to that exact offer,
**derives** a human‑readable reference from the evidence, and flags anything suspicious
for audit — but never blocks the sale.

Everything else in the codebase exists to make that idea robust, offline‑first, and
usable by someone who may not read.

---

## 2. Architecture

```
┌─────────────────────────── mobile/ (Expo, TS) ───────────────────────────┐
│  app/           screens (expo-router file-based routing)                  │
│    index.tsx      role + language + device key           (entry)          │
│    prices.tsx     price board                                             │
│    new-lot.tsx    raise a lot (photo + material + weight)                 │
│    handover.tsx   collector: show OFFER QR, scan RETURN                    │
│    scan.tsx       recycler: scan OFFER, counter-sign, show RETURN          │
│    ledger.tsx     "My earnings"                                           │
│    sync.tsx       "Server check" (manual sync)                            │
│                                                                           │
│  src/           the engine                                                │
│    protocol.ts    ★ wire format + sign/verify/reference  (the heart)      │
│    keys.ts        device identity (P-256 keypair)                         │
│    kv.ts          secure storage (Keystore on device, localStorage web)   │
│    db.ts          on-device SQLite (lots, handovers, offers, board cache) │
│    api.ts         HTTP client (every call may fail = normal)              │
│    sync.ts        the upload queue                                        │
│    i18n.ts        Marathi / Hindi / English + text-to-speech              │
│    theme.ts, ui.tsx   design tokens + shared components                   │
└───────────────────────────────────────────────────────────────────────────┘
                                   │  HTTPS (JWT bearer), only when online
                                   ▼
┌─────────────────────────── backend/ (FastAPI) ───────────────────────────┐
│  app/                                                                     │
│    protocol.py    ★ the SAME wire format in Python (byte-identical)       │
│    models.py      SQLAlchemy tables (append-only evidence)                │
│    security.py    challenge-response auth, JWT (no passwords)             │
│    services.py    submit_handover(): verify → derive → insert once        │
│    anomaly.py     Phase-1 flag rules (weight/price/photo/GPS)             │
│    pricing.py     median + MAD price-band engine                          │
│    config.py      settings/thresholds                                     │
│    db.py          engine + session                                        │
│    routers/                                                               │
│      devices.py     /devices/challenge, /devices/enrol, /devices/me       │
│      sync.py        /lots/batch, /handovers/batch, /handovers, CSV        │
│      prices.py      /prices/board                                         │
│      recyclers.py   /recyclers (nearest authorised facilities)           │
│    main.py        app wiring, CORS, /health                               │
│  tests/           39 pytest cases + cross-platform signature test         │
└───────────────────────────────────────────────────────────────────────────┘
```

**Data flow in one line:** phone signs offline → SQLite holds the evidence →
`sync.ts` batches it up → `/handovers/batch` → `submit_handover()` verifies and stores
it → ledger/CSV read it back.

---

## 3. The protocol — the heart of the system

Files: [`mobile/src/protocol.ts`](../mobile/src/protocol.ts) and
[`backend/app/protocol.py`](../backend/app/protocol.py). **They are the same
specification written twice** and must stay byte‑identical.

### 3.1 The two records

```
OFFER   collector → recycler
  ["KC1",  lot8, material, kg_x10, photo16, lat_e4, lon_e4, ts, sellerPub, sellerSig]

RETURN  recycler → collector
  ["KC1R", lot8, offer16, measKg_x10, pricePaise, ts, recyclerPub, recyclerSig]
```

They are **fixed‑position JSON arrays**, not objects. Four rules make them signable and
portable across TypeScript, Python and (later) Kotlin:

1. **Arrays, never objects.** JSON object key *order* is not guaranteed across languages,
   but array order is. The bytes TS signs are the bytes Python verifies.
2. **Integers only.** Floats serialise differently per platform. So weight travels as
   `kg × 10` (units of 100 g), price as **paise** (₹ × 100), coordinates as `deg × 10⁴`.
3. **Coordinates at 1e4 ≈ 11 m.** Deliberately coarse: enough to tell localities apart,
   never precise enough to record a collector's doorstep. No name/phone/address is ever
   collected.
4. **`offer16` binds the two codes** (see §3.4).

### 3.2 Keys and signatures

- Curve **NIST P‑256**, hash **SHA‑256**, signature **compact `r‖s`** (64 bytes,
  base64url) — *not* DER.
- Chosen because P‑256 is the one curve available in all three worlds: `@noble/curves`
  (app), the Android Keystore, and Python's `cryptography`. So every party verifies the
  identical bytes.
- Public key is the uncompressed SEC1 point `0x04 ‖ X ‖ Y` (65 bytes), which is exactly
  what WebCrypto's `exportKey('raw')` produces.
- The **only** place the two ecosystems disagree: Python's library wants DER, so
  `verify_signature()` re‑encodes the `r,s` pair before checking — and the code says so
  right there (`protocol.py:84`).

```ts
// mobile/src/protocol.ts — what actually gets signed
export const canonical = (parts) => JSON.stringify(parts);     // no spaces
export function sign(privateHex, message) {
  const digest = sha256(utf8ToBytes(message));
  return b64u(p256.sign(digest, hexToBytes(privateHex)).toCompactRawBytes());
}
```
```python
# backend/app/protocol.py — the Python must produce the identical string
def canonical(parts): return json.dumps(parts, separators=(",", ":"), ensure_ascii=False)
```
The `separators=(",", ":")` is not cosmetic — it is what makes `json.dumps` match
JavaScript's `JSON.stringify` byte for byte. Get that wrong and every signature fails.

### 3.3 Building an offer (collector side)

`buildOffer()` takes the lot fields, appends the signer's public key, canonicalises,
signs, and appends the signature:

```ts
const body = ['KC1', lot8, material, round(estKg*10), photoSha256.slice(0,16),
              e4(lat), e4(lon), nowSec(), keys.publicKey];
const message = canonical(body);                 // the exact string signed
return { wire: canonical([...body, sign(keys.privateHex, message)]), message };
```

The **`message`** (the array *without* the signature) is kept around because it is what
both sides must re‑hash later.

### 3.4 The binding — why a valid signature can still be rejected

The RETURN carries `offer16`:

```
offer16 = sha256(offerMessage)[:16 hex]      // 64 bits
```

When the collector scans the RETURN, `verifyReturn()` checks **two** things:

```ts
export function verifyReturn(ret, offerMessage) {
  if (offerToken(offerMessage) !== ret.offer16) return { ok:false, reason:'binding' };
  if (!verify(ret.publicKey, ret.message, ret.signature)) return {ok:false, reason:'signature'};
  return { ok: true };
}
```

So a RETURN with a **perfectly valid** recycler signature is still rejected if it was
signed against a *different* offer. Without this, a recycler could counter‑sign once and
reuse that signature across many lots. The binding is what makes each signature pair
refer to exactly one physical transaction.

### 3.5 The reference — derived, not allocated

```
reference = "KC-" + crockford_base32( sha256(sellerSig | recyclerSig) )[:6]
          e.g.  KC-07M-QX4
```

The server does **not** hand out the next number from a sequence; it **recomputes** the
reference from the two signatures. Three consequences, all free:

- An **offline** phone already knows the reference its handover will get.
- A **retry** after a dropped connection recomputes the *same* primary key → the second
  submit is a no‑op, not a duplicate. (This is "idempotency by construction.")
- **Crockford base32** omits I, L, O, U — the characters misread/misheard as 1/0 — so a
  reference survives being **read aloud over a phone call**.

### 3.6 The whole security argument in five checks

`verify_handover()` in `protocol.py` is the single function that decides if a handover is
real. It returns a `Verification` with five ordered steps:

1. offer record readable (parses as `KC1`, known material)
2. return record readable (parses as `KC1R`)
3. **seller signature** valid over the lot
4. **return bound** to this exact lot (`offer.token == ret.offer16` *and* same `lot8`)
5. **recycler signature** valid over the measured weight

Only if all five pass does it derive the reference. This same function runs on the
server; the app runs the equivalent (`verifyOffer` + `verifyReturn`) during the live
exchange so a bad code fails *offline, before money changes hands.*

---

## 4. Mobile, module by module

### 4.1 `keys.ts` + `kv.ts` — device identity

- On first launch, `deviceKeys()` generates a P‑256 keypair and stores it.
- Storage goes through `kv.ts`, a thin wrapper: on a **device** it is
  `expo-secure-store` (Android Keystore‑backed); on **web** it falls back to
  `localStorage`. Native behaviour is unchanged — this wrapper is what lets the same code
  run in a browser for demos.
- The private key never leaves the device and is never uploaded. The **public key is the
  identity** — there is no password anywhere in the system.
- `deviceFingerprint()` → the first 6 hex of `sha256(publicKey)`, shown on the home
  screen (e.g. `78D504`) so two people can confirm identity face to face.

### 4.2 `db.ts` — the on‑device store (SQLite)

- Opened with `SQLite.openDatabaseAsync('kabadichain.db')` (the async API — important,
  it's also what works on web).
- Tables: **lots**, **handovers**, **offers** (so a lot's OFFER QR stays stable across
  screen revisits), and a cached **price board**.
- **Append‑only evidence**: the two wire strings and signatures are written once and
  never rewritten; only `reference` and `synced_at` are filled in later.
- Why SQLite and not a JSON blob: a collector can accumulate a week of records offline,
  and the ledger needs **sums and ordering**.

### 4.3 `api.ts` — the HTTP client

- **Every call is allowed to fail.** A network error is an ordinary outcome, not an
  exception. Each call returns a typed `Result<T>` (`{ok:true,data}` or
  `{ok:false, offline, error}`), and *nothing in the collector flow awaits the network.*
- 8‑second `AbortController` timeout on purpose: on a weak connection the user should get
  the cached screen quickly, not a spinner.
- `baseUrl()` reads `expoConfig.extra.apiBaseUrl` (set in `app.json`), defaulting to the
  Android‑emulator host `10.0.2.2:8000`.
- Functions map 1:1 to endpoints: `enrol`, `fetchBoard`, `pushLots`, `pushHandovers`,
  `fetchRecyclers`.

### 4.4 `sync.ts` — the upload queue

- Runs **when the user taps "Run sync"**, not on a timer — a background job that wakes the
  radio is the fastest way to flatten a battery that's hard to recharge.
- Safe to run as often as you like (idempotent references, §3.5).
- Order of operations:
  1. `ensureEnrolled()` — if the one‑shot enrolment on the role screen never got a token
     (server was down then), retry it now. This is the self‑heal that lets a device that
     was offline at role‑selection recover the moment it has a network.
  2. push **lots first** (they give the server the locality it needs to pick the right
     price band when judging the handover),
  3. push **handovers**, then mark each synced row with the reference the server returned.

### 4.5 Screens (`app/`) and i18n

- `expo-router` gives **file‑based routing**: `app/prices.tsx` is the `/prices` route.
- `index.tsx` is the only screen that writes identity (generates the key, enrols).
- `i18n.ts` holds **Marathi / Hindi / English** strings and drives **text‑to‑speech** so
  a price can be *heard*, not just read — the "show, don't write" principle for users who
  may not read.
- Camera (`expo-camera`) is used in `new-lot.tsx` (photograph the lot) and the scan
  screens (read QR). The photo is hashed to `photo_sha256`; only the **first 16 hex** of
  that digest travel in the QR as `photo16`.

---

## 5. Backend, module by module

### 5.1 `models.py` — the database, and its two rules

- **Append‑only evidence.** A `Handover` row is written once; the wire strings and
  signatures are immutable. Corrections are made by writing a *new* row and setting
  `superseded_by`, never by editing.
- **Natural (cryptographic) keys.** A `Device` is keyed by its public key; a `Handover`
  by its `reference` (the digest of its two signatures). This removes a whole class of
  duplicate‑row bug: a retrying client *cannot* create a second record, because the
  primary key is a function of the evidence.
- Tables: `devices`, `challenges`, `recyclers`, `rate_cards`, `price_observations`,
  `lots`, `handovers`, `audit_events`. The `audit_events` log is append‑only and never
  deleted — it's what a regulator would ask to see.

### 5.2 `security.py` + `routers/devices.py` — auth with no passwords

**Challenge–response**, two calls:

```
POST /devices/challenge {public_key}      → server stores a single-use nonce,
                                            replies with sign_this = "kabadichain-enrol:<nonce>"
POST /devices/enrol     {public_key, nonce, signature, role, locality, …}
                                          → if the signature over sign_this verifies,
                                            issue a JWT access token
```

- The nonce is **single‑use** and short‑lived; the signed message pins the nonce to the
  key, so a nonce captured in transit can't be replayed by another device.
- The JWT is **long‑lived on purpose** — a collector may not pass a cell tower for days.
  It grants nothing but the ability to submit evidence signed by that same key, so a
  stolen token can't forge a handover.
- `require_role(...)` guards role‑specific endpoints.

### 5.3 `services.py` — `submit_handover()`, the one function that matters

Contract: **verify, derive the reference, insert exactly once.**

```
verify_handover(offer_wire, return_wire)        # the five checks
   ├─ fails → write an audit "handover_rejected" event, return rejected
   └─ passes:
        reference = derive(sellerSig, recyclerSig)
        if a row with that reference already exists → return it (duplicate=true)  # idempotent
        else:
            locality = given → lot's locality → recycler's locality → "unknown"
            flags = anomaly.evaluate(...)          # never blocks
            amount_paise = round(measured_kg * price_paise)
            insert Handover (+ price observation, + audit event)
```

Note it records a `PriceObservation` from every accepted handover — this is the feedback
loop that turns real sales into the price band (§5.5).

### 5.4 `anomaly.py` — Phase‑1 flag rules (rules, not a model)

Four explainable rules; each returns a `Flag {code, severity, detail}`:

| Code | Trigger | Why |
|---|---|---|
| `WEIGHT_GAP` | measured < `weight_gap_ratio` × estimate | the collector's figure is a guess; far below is a dispute |
| `PRICE_OUTLIER` | price's robust‑z beyond threshold vs the local band | caught the market, or caught a bad deal |
| `DUPLICATE_PHOTO` | same `photo16` on a different `lot8` | reusing one picture is the cheapest fake handover |
| `GPS_MISMATCH` | lot raised > `gps_mismatch_km` from the facility | the lot and the signer are implausibly far apart |

Two deliberate choices: **rules, not ML** (with no transaction history yet there is
nothing to fit, and a flagged recycler will ask *why* — a rule answers in one sentence);
and **flags never block** a handover (blocking a sale guarantees the next one happens off
platform). Phase 2 replaces the thresholds once the pilot produces data.

### 5.5 `pricing.py` — the price‑band engine

A single price would be a lie the collector discovers at the gate, so the API returns a
**band**:

```
m     = median of local observations (for a material + locality)
MAD   = median(|x − m|)
σ     = 1.4826 × MAD              # scales MAD to a std-dev equivalent
band  = [ m − 1.5σ , m + 1.5σ ]
outlier if  |x − m| / σ  >  threshold   (default z)
```

Median + MAD are used instead of mean + std‑dev because scrap quotes are skewed and
contain the odd nonsense entry — one bad number drags a mean a long way, but the median
and MAD survive up to **half** the data being wrong. Observations are weighted by
provenance in one way only: once there are ≥ 6 **handover‑confirmed** prices, the band is
computed from those alone (a price a recycler actually paid beats any quote). Until then
it falls back to all sources and the API **labels the screen** "desk research."

### 5.6 `routers/sync.py` — upload/download

- `POST /lots/batch` — lots are *context*, not evidence; already‑known lots are skipped
  silently.
- `POST /handovers/batch` — runs `submit_handover` per record, returns per‑record results.
- `GET /handovers` — the **ledger**: a device sees only the handovers it signed on either
  side (`seller_key` or `recycler_key`), and nothing else.
- `GET /reports/traceability.csv` — the **audit export**: one row per verified handover,
  both key fingerprints, and the reference an auditor can **re‑derive** from the stored
  signatures. "This file is the thing a recycler is actually paying for."

---

## 6. Three end‑to‑end traces

### Trace A — a device enrols (first run)

```
app opens → index.tsx → deviceKeys() generates P-256 pair, stored via kv.ts
user taps "I am a collector"
  api.enrol():
    POST /devices/challenge {public_key}         → {nonce, sign_this}
    sign(sign_this) with private key
    POST /devices/enrol {public_key, nonce, signature, role, locality}
      security.consume_challenge() → signature verifies → device row created
      issue_token() → JWT                            → stored via kv.ts (TOKEN)
  (if server unreachable: app proceeds OFFLINE; sync.ts re-enrols later)
router.replace('/prices')
```

### Trace B — a lot becomes a verified handover

```
COLLECTOR  new-lot.tsx: photo → photo_sha256; pick material; est_kg; GPS
           buildOffer() signs  → OFFER QR  (saved to db so it stays stable)
RECYCLER   scan.tsx scans OFFER
           verifyOffer()  ← rejects a tampered lot HERE, offline
           weigh + price → buildReturn(offer, kg, ₹/kg)  → RETURN QR
COLLECTOR  handover.tsx scans RETURN
           verifyReturn(ret, offerMessage)  ← checks binding AND signature, offline
           both phones insert the same handover row (append-only)
LATER      sync.ts → POST /handovers/batch
           services.submit_handover(): 5 checks → derive reference →
             insert once (or return existing if retried) → flags → price observation
           reference e.g. KC-07M-QX4 returned → marked on the local row
```

### Trace C — a price board is shown

```
prices.tsx → api.fetchBoard(locality)
  GET /prices/board?locality=...   (JWT bearer)
    for each material: pricing.compute_band() → median/MAD band + evidence label
  → cached in SQLite (cacheBoard) so the next open works OFFLINE
  → each row can be spoken via i18n text-to-speech
```

---

## 7. Design principles (and why)

- **Offline‑first, not offline‑tolerant.** Every action completes on the phone; the
  network is an optimisation. This is why `api.ts` never throws and `sync.ts` is manual
  and idempotent.
- **Value before compliance.** The collector gets a fair price and a record; the evidence
  the recycler needs is a *by‑product* of a normal sale, not an extra chore. Flags never
  block a sale.
- **Show, don't write.** Icons, numbers, and spoken Marathi/Hindi instead of typing, for
  users who may not read.
- **Evidence by construction.** Natural cryptographic keys + derived references mean
  correctness (no forgery, no duplicates, idempotent retries) falls out of the data
  model instead of being enforced by procedure.
- **Explainable over clever.** Rule‑based flags and a robust median band, chosen so a
  flagged party can be told *why* in one sentence — until there's enough real data to
  fit something honestly.
- **Privacy by coarseness.** Coordinates are rounded to ~11 m; no name, phone, or address
  is collected.

---

## 8. Glossary

| Term | Meaning |
|---|---|
| **lot** | a batch of one material a collector raises for sale |
| **lot8** | short id for a lot, carried in both QR codes |
| **OFFER / RETURN** | the two signed records (`KC1` / `KC1R`) exchanged as QR codes |
| **offer16** | 64‑bit digest of the signed offer, carried in the return to **bind** them |
| **reference** | `KC-xxx-xxx`, derived from the two signatures; the handover's primary key |
| **paise** | ₹ × 100 — prices are integers to stay cross‑platform |
| **MAD** | median absolute deviation — the robust spread used for the price band |
| **fingerprint** | first 6 hex of `sha256(publicKey)`, for face‑to‑face identity checks |
| **flag** | an audit note (weight/price/photo/GPS); never blocks a sale |
| **append‑only** | evidence rows are written once, never edited |

## 9. File map (where to look)

| Concern | File |
|---|---|
| Wire format, sign/verify/reference | `mobile/src/protocol.ts`, `backend/app/protocol.py` |
| Device identity / storage | `mobile/src/keys.ts`, `mobile/src/kv.ts` |
| On‑device DB | `mobile/src/db.ts` |
| HTTP client / sync | `mobile/src/api.ts`, `mobile/src/sync.ts` |
| Screens | `mobile/app/*.tsx` |
| DB schema | `backend/app/models.py` |
| Auth | `backend/app/security.py`, `backend/app/routers/devices.py` |
| Handover ingestion | `backend/app/services.py` |
| Flags / pricing | `backend/app/anomaly.py`, `backend/app/pricing.py` |
| Endpoints | `backend/app/routers/*.py`, `backend/app/main.py` |
| Tests | `backend/tests/`, `mobile/scripts/protocol-test.mjs` |

## 10. Verify it yourself

```bash
# Backend: 39 tests — protocol round-trips, tampering, replay, enrolment,
# idempotency, every anomaly rule, ledger isolation, CSV export
cd backend && python -m pytest tests/ -q

# The app's OWN crypto, checked by the Python server (nothing mocked):
cd mobile && npm run test:protocol

# Types: strict + noUncheckedIndexedAccess across all source
cd mobile && npm run typecheck

# Run it
cd backend && uvicorn app.main:app --host 0.0.0.0 --port 8000   # docs at /docs
cd mobile  && npx expo start                                    # phone via Expo Go
cd mobile  && npx expo start --web                              # browser demo build
```

The cross‑platform test is the one to understand: `mobile/scripts/protocol-test.mjs`
signs real records with the *exact* module the app bundles and writes them into
`backend/tests/fixtures/`; `backend/tests/test_crossplatform.py` then verifies those
signatures in Python. That test passing is the proof that "the bytes TypeScript signs are
the bytes Python verifies" — the sentence the whole protocol rests on.

---

*Generated as a study companion to the KabadiChain codebase. Every file and function
named here is in the repository — read them next to this guide.*
