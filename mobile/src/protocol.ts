/**
 * The KabadiChain wire protocol, client side.
 *
 * This file is a direct translation of backend/app/protocol.py and the two must
 * stay byte-identical. scripts/crossverify.mjs proves it: it signs a record with
 * this code and has the Python backend verify it.
 *
 * OFFER   collector -> recycler
 *   ["KC1",  lot8, material, kg_x10, photo16, lat_e4, lon_e4, ts, sellerPub, sellerSig]
 * RETURN  recycler -> collector
 *   ["KC1R", lot8, offer16, measKg_x10, pricePaise, ts, recyclerPub, recyclerSig]
 *
 * Fixed-position arrays because JSON object key order is not guaranteed across
 * languages. Integers only because floats serialise differently. Coordinates at
 * 1e4, about 11 m, which is deliberate: enough to separate localities, not
 * enough to record a collector's doorstep.
 */

import { p256 } from '@noble/curves/p256';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils';

export const MATERIALS = [
  'PCB', 'CABLE', 'LION', 'PBACID', 'CRT', 'LCD', 'MOTOR', 'PLAST',
] as const;
export type Material = (typeof MATERIALS)[number];

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // no I, L, O or U

/* ------------------------------------------------------------------ bytes */

export function b64u(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return globalThis.btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function unb64u(s: string): Uint8Array {
  let t = s.replace(/-/g, '+').replace(/_/g, '/');
  while (t.length % 4) t += '=';
  const bin = globalThis.atob(t);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export const sha256Hex = (input: string | Uint8Array): string =>
  bytesToHex(sha256(typeof input === 'string' ? utf8ToBytes(input) : input));

/**
 * The exact string that gets signed. JSON.stringify emits no spaces, which is
 * what Python's json.dumps(separators=(',', ':')) reproduces on the server.
 */
export const canonical = (parts: unknown[]): string => JSON.stringify(parts);

/* ------------------------------------------------------------------ keys */

export interface KeyPair {
  privateHex: string;
  publicKey: string; // base64url, uncompressed 65-byte point
}

export function generateKeyPair(): KeyPair {
  const priv = p256.utils.randomPrivateKey();
  // false = uncompressed, 0x04 || X || Y, which is what the server expects and
  // what WebCrypto's exportKey('raw') produces.
  const pub = p256.getPublicKey(priv, false);
  return { privateHex: bytesToHex(priv), publicKey: b64u(pub) };
}

/** Compact r||s, 64 bytes, not DER. The server re-encodes to DER to verify. */
export function sign(privateHex: string, message: string): string {
  const digest = sha256(utf8ToBytes(message));
  const sig = p256.sign(digest, hexToBytes(privateHex));
  return b64u(sig.toCompactRawBytes());
}

export function verify(publicKey: string, message: string, signature: string): boolean {
  try {
    const digest = sha256(utf8ToBytes(message));
    return p256.verify(unb64u(signature), digest, unb64u(publicKey));
  } catch {
    return false;
  }
}

/** Six hex characters, for a human to confirm two devices face to face. */
export const fingerprint = (publicKey: string): string =>
  sha256Hex(unb64u(publicKey)).slice(0, 6).toUpperCase();

/* ------------------------------------------------------------------ records */

export interface OfferDraft {
  lot8: string;
  material: Material;
  estKg: number;
  photoSha256: string;
  lat: number;
  lon: number;
}

export interface ParsedOffer {
  kind: 'offer';
  lot8: string;
  material: Material;
  estKg: number;
  photo16: string;
  lat: number;
  lon: number;
  ts: number;
  publicKey: string;
  signature: string;
  message: string;
}

export interface ParsedReturn {
  kind: 'return';
  lot8: string;
  offer16: string;
  measuredKg: number;
  pricePaise: number;
  ts: number;
  publicKey: string;
  signature: string;
  message: string;
}

const nowSec = () => Math.floor(Date.now() / 1000);
const e4 = (v: number) => Math.round(v * 10000);

export function buildOffer(draft: OfferDraft, keys: KeyPair): { wire: string; message: string } {
  const body = [
    'KC1', draft.lot8, draft.material, Math.round(draft.estKg * 10),
    draft.photoSha256.slice(0, 16), e4(draft.lat), e4(draft.lon), nowSec(), keys.publicKey,
  ];
  const message = canonical(body);
  return { wire: canonical([...body, sign(keys.privateHex, message)]), message };
}

/** The binding token: the digest of the exact offer message that was signed. */
export const offerToken = (offerMessage: string): string => sha256Hex(offerMessage).slice(0, 16);

export function buildReturn(
  offer: ParsedOffer, measuredKg: number, rupeesPerKg: number, keys: KeyPair,
): { wire: string; message: string } {
  const body = [
    'KC1R', offer.lot8, offerToken(offer.message), Math.round(measuredKg * 10),
    Math.round(rupeesPerKg * 100), nowSec(), keys.publicKey,
  ];
  const message = canonical(body);
  return { wire: canonical([...body, sign(keys.privateHex, message)]), message };
}

export function parse(wire: string): ParsedOffer | ParsedReturn | null {
  let a: unknown;
  try {
    a = JSON.parse(wire);
  } catch {
    return null;
  }
  if (!Array.isArray(a)) return null;

  if (a[0] === 'KC1' && a.length === 10) {
    if (!MATERIALS.includes(a[2] as Material)) return null;
    return {
      kind: 'offer', lot8: String(a[1]), material: a[2] as Material,
      estKg: Number(a[3]) / 10, photo16: String(a[4]),
      lat: Number(a[5]) / 10000, lon: Number(a[6]) / 10000, ts: Number(a[7]),
      publicKey: String(a[8]), signature: String(a[9]), message: canonical(a.slice(0, 9)),
    };
  }
  if (a[0] === 'KC1R' && a.length === 8) {
    return {
      kind: 'return', lot8: String(a[1]), offer16: String(a[2]),
      measuredKg: Number(a[3]) / 10, pricePaise: Number(a[4]), ts: Number(a[5]),
      publicKey: String(a[6]), signature: String(a[7]), message: canonical(a.slice(0, 7)),
    };
  }
  return null;
}

export const verifyOffer = (offer: ParsedOffer): boolean =>
  verify(offer.publicKey, offer.message, offer.signature);

export type ReturnCheck =
  | { ok: true }
  | { ok: false; reason: 'binding' | 'signature' };

/**
 * Collector side. A return code with a perfectly valid signature is still
 * rejected when it was signed against a different offer. Without this check a
 * recycler could reuse one counter-signature across many lots.
 */
export function verifyReturn(ret: ParsedReturn, offerMessage: string): ReturnCheck {
  if (offerToken(offerMessage) !== ret.offer16) return { ok: false, reason: 'binding' };
  if (!verify(ret.publicKey, ret.message, ret.signature)) {
    return { ok: false, reason: 'signature' };
  }
  return { ok: true };
}

/** Derived, not allocated, so an offline phone already knows its reference. */
export function reference(offerSig: string, returnSig: string): string {
  const digest = sha256(utf8ToBytes(`${offerSig}|${returnSig}`));
  let out = '';
  for (let i = 0; i < 6; i++) out += CROCKFORD[digest[i]! % 32];
  return `KC-${out.slice(0, 3)}-${out.slice(3)}`;
}
