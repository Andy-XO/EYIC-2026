/**
 * The sync queue.
 *
 * Runs when the user asks, not on a timer, because a background job that wakes
 * the radio is the fastest way to flatten a battery the user cannot easily
 * charge. It is safe to run as often as you like: the server derives the
 * handover reference from the two signatures, so re-sending a record that
 * already arrived returns the same reference instead of creating a duplicate.
 */

import { markLotsUploaded, markSynced, unsyncedHandovers, unuploadedLots } from './db';
import { enrol, pushHandovers, pushLots, storedToken, type SyncHandoverResult } from './api';

const DEFAULT_LOCALITY = 'Pimpri-Chinchwad';

/**
 * Make sure this device has an access token before we try to push.
 *
 * Enrolment is normally done once on the role screen, but that is a single
 * best-effort attempt: if the server was unreachable then (or key generation
 * had not yet been fixed), the device has no token and every later sync would
 * fail as "not enrolled". Since enrolment is idempotent on the server, it is
 * safe to retry it here so that pressing "Run sync" with the server reachable
 * is enough to recover.
 */
async function ensureEnrolled(locality: string | null): Promise<{ ok: true } | { ok: false; offline: boolean; error: string }> {
  if (await storedToken()) return { ok: true };

  const role = globalThis.__kcRole;
  if (!role) {
    return { ok: false, offline: false, error: 'not enrolled — open the first screen and pick a role while the server is reachable' };
  }

  const enrolled = await enrol(
    role,
    locality ?? globalThis.__kcLocality ?? DEFAULT_LOCALITY,
    role === 'recycler' ? 'MPCB-EW-SAMPLE-001' : undefined,
  );
  if (!enrolled.ok) return enrolled;
  return { ok: true };
}

export interface SyncReport {
  attempted: number;
  accepted: number;
  duplicates: number;
  rejected: number;
  offline: boolean;
  results: { lot8: string; outcome: SyncHandoverResult }[];
  error?: string;
}

export async function runSync(locality: string | null): Promise<SyncReport> {
  const empty: SyncReport = {
    attempted: 0, accepted: 0, duplicates: 0, rejected: 0, offline: false, results: [],
  };

  // Recover enrolment if the one-shot attempt on the role screen never produced
  // a token. Without this, a device that was offline at role selection can never
  // sync, even once it has a network.
  const enrolled = await ensureEnrolled(locality);
  if (!enrolled.ok) {
    return { ...empty, offline: enrolled.offline, error: enrolled.error };
  }

  // Lots first: they give the server the locality it needs to pick the right
  // price band when it evaluates the handover.
  const lots = await unuploadedLots();
  if (lots.length > 0) {
    const pushed = await pushLots(lots.map((l) => ({
      lot_uid: l.lot_uid, lot8: l.lot8, material: l.material, est_kg: l.est_kg,
      photo_sha256: l.photo_sha256, lat: l.lat, lon: l.lon,
      locality: l.locality, created_ts: l.created_ts,
    })));
    if (pushed.ok) await markLotsUploaded(lots.map((l) => l.lot_uid));
  }

  const pending = await unsyncedHandovers();
  if (pending.length === 0) return empty;

  const response = await pushHandovers(pending.map((h) => ({
    offer_wire: h.offer_wire, return_wire: h.return_wire, locality,
  })));

  if (!response.ok) {
    return { ...empty, attempted: pending.length, offline: response.offline,
      error: response.error };
  }

  const results: SyncReport['results'] = [];
  let rejected = 0;

  for (let i = 0; i < pending.length; i++) {
    const row = pending[i];
    const outcome = response.data.results[i];
    if (!row || !outcome) continue;
    if (outcome.accepted && outcome.reference) {
      await markSynced(row.lot8, row.created_ts, outcome.reference,
        JSON.stringify(outcome.flags));
    } else {
      rejected += 1;
    }
    results.push({ lot8: row.lot8, outcome });
  }

  return {
    attempted: pending.length,
    accepted: response.data.accepted,
    duplicates: response.data.duplicates,
    rejected,
    offline: false,
    results,
  };
}
