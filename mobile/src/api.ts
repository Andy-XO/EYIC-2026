/**
 * API client.
 *
 * Every call here is allowed to fail. The app is offline first, so a network
 * error is an ordinary outcome, not an exception path: callers get a typed
 * result and carry on with cached data. Nothing in the collector flow awaits a
 * response.
 */

import Constants from 'expo-constants';
import * as SecureStore from './kv';

import { deviceKeys } from './keys';
import { sign } from './protocol';

const TOKEN = 'kc.device.token';

export const baseUrl = (): string =>
  (Constants.expoConfig?.extra?.apiBaseUrl as string | undefined) ?? 'http://10.0.2.2:8000';

export type Result<T> =
  | { ok: true; data: T }
  | { ok: false; offline: boolean; error: string };

async function call<T>(
  path: string, init: RequestInit = {}, token?: string,
): Promise<Result<T>> {
  const controller = new AbortController();
  // Short timeout on purpose: on a weak connection the user should get the
  // cached screen quickly rather than a spinner.
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${baseUrl()}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init.headers ?? {}),
      },
    });
    if (!res.ok) {
      const body = await res.text();
      return { ok: false, offline: false, error: `${res.status}: ${body.slice(0, 200)}` };
    }
    return { ok: true, data: (await res.json()) as T };
  } catch (e) {
    return { ok: false, offline: true, error: e instanceof Error ? e.message : 'network' };
  } finally {
    clearTimeout(timer);
  }
}

export const storedToken = (): Promise<string | null> => SecureStore.getItemAsync(TOKEN);

/**
 * Enrolment: ask for a nonce, sign it, get a token. No password is ever sent or
 * stored because the key that signs handovers is the identity.
 */
export async function enrol(
  role: 'collector' | 'aggregator' | 'recycler',
  locality: string,
  recyclerRegistrationNo?: string,
): Promise<Result<{ fingerprint: string; role: string }>> {
  const keys = await deviceKeys();

  const challenge = await call<{ nonce: string; sign_this: string }>(
    '/devices/challenge', { method: 'POST', body: JSON.stringify({ public_key: keys.publicKey }) },
  );
  if (!challenge.ok) return challenge;

  const enrolled = await call<{ access_token: string; fingerprint: string; role: string }>(
    '/devices/enrol',
    {
      method: 'POST',
      body: JSON.stringify({
        public_key: keys.publicKey,
        nonce: challenge.data.nonce,
        signature: sign(keys.privateHex, challenge.data.sign_this),
        role,
        locality,
        ...(recyclerRegistrationNo ? { recycler_registration_no: recyclerRegistrationNo } : {}),
      }),
    },
  );
  if (!enrolled.ok) return enrolled;

  await SecureStore.setItemAsync(TOKEN, enrolled.data.access_token);
  return { ok: true, data: { fingerprint: enrolled.data.fingerprint, role: enrolled.data.role } };
}

export interface ApiBand {
  material: string;
  locality: string;
  median_paise: number;
  low_paise: number;
  high_paise: number;
  n: number;
  confirmed: number;
  evidence: string;
}

export async function fetchBoard(
  locality: string,
): Promise<Result<{ bands: ApiBand[]; notice: string | null }>> {
  const token = await storedToken();
  if (!token) return { ok: false, offline: false, error: 'not enrolled' };
  return call(`/prices/board?locality=${encodeURIComponent(locality)}`, {}, token);
}

export interface SyncHandoverResult {
  accepted: boolean;
  duplicate: boolean;
  reference: string | null;
  flags: { code: string; severity: string; detail: string }[];
  error: string | null;
}

export async function pushHandovers(
  handovers: { offer_wire: string; return_wire: string; locality: string | null }[],
): Promise<Result<{ results: SyncHandoverResult[]; accepted: number; duplicates: number }>> {
  const token = await storedToken();
  if (!token) return { ok: false, offline: false, error: 'not enrolled' };
  return call('/handovers/batch', { method: 'POST', body: JSON.stringify({ handovers }) }, token);
}

export async function pushLots(
  lots: Record<string, unknown>[],
): Promise<Result<{ stored: number; already_known: number }>> {
  const token = await storedToken();
  if (!token) return { ok: false, offline: false, error: 'not enrolled' };
  return call('/lots/batch', { method: 'POST', body: JSON.stringify({ lots }) }, token);
}

export async function fetchRecyclers(
  lat: number, lon: number, material?: string,
): Promise<Result<{ id: number; name: string; distance_km: number | null; locality: string }[]>> {
  const token = await storedToken();
  if (!token) return { ok: false, offline: false, error: 'not enrolled' };
  const q = `lat=${lat}&lon=${lon}${material ? `&material=${material}` : ''}`;
  return call(`/recyclers?${q}`, {}, token);
}
