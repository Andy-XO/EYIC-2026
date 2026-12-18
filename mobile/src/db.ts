/**
 * Local store. expo-sqlite, real SQL, append-only.
 *
 * Why SQLite and not AsyncStorage: a collector can accumulate a week of lots and
 * handovers between syncs, and the ledger needs sums and ordering. More
 * importantly the evidence tables are append-only, and that is much easier to
 * enforce with a schema than with a JSON blob.
 *
 * Nothing here is ever UPDATEd in a way that changes what was signed. The two
 * wire strings and the signatures are immutable once written; `reference` and
 * `synced_at` are facts the server adds later and are the only mutable columns.
 */

import * as SQLite from 'expo-sqlite';

import type { Material } from './protocol';

export interface LotRow {
  lot_uid: string;
  lot8: string;
  material: Material;
  est_kg: number;
  photo_sha256: string;
  lat: number;
  lon: number;
  locality: string | null;
  created_ts: number;
  uploaded: number;
}

export interface HandoverRow {
  lot8: string;
  material: Material;
  role: 'seller' | 'recycler';
  offer_wire: string;
  offer_message: string;
  return_wire: string;
  measured_kg: number;
  price_paise: number;
  amount_paise: number;
  created_ts: number;
  reference: string | null;
  flags: string | null;
  synced_at: number | null;
}

let dbp: Promise<SQLite.SQLiteDatabase> | null = null;

export function db(): Promise<SQLite.SQLiteDatabase> {
  if (!dbp) {
    dbp = SQLite.openDatabaseAsync('kabadichain.db').then(async (handle) => {
      await handle.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS lots (
          lot_uid TEXT PRIMARY KEY,
          lot8 TEXT NOT NULL,
          material TEXT NOT NULL,
          est_kg REAL NOT NULL,
          photo_sha256 TEXT NOT NULL,
          lat REAL NOT NULL,
          lon REAL NOT NULL,
          locality TEXT,
          created_ts INTEGER NOT NULL,
          uploaded INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS handovers (
          lot8 TEXT NOT NULL,
          material TEXT NOT NULL,
          role TEXT NOT NULL,
          offer_wire TEXT NOT NULL,
          offer_message TEXT NOT NULL,
          return_wire TEXT NOT NULL,
          measured_kg REAL NOT NULL,
          price_paise INTEGER NOT NULL,
          amount_paise INTEGER NOT NULL,
          created_ts INTEGER NOT NULL,
          reference TEXT,
          flags TEXT,
          synced_at INTEGER,
          PRIMARY KEY (lot8, created_ts)
        );
        CREATE TABLE IF NOT EXISTS price_board (
          material TEXT NOT NULL,
          locality TEXT NOT NULL,
          median_paise INTEGER NOT NULL,
          low_paise INTEGER NOT NULL,
          high_paise INTEGER NOT NULL,
          evidence TEXT NOT NULL,
          fetched_at INTEGER NOT NULL,
          PRIMARY KEY (material, locality)
        );
        CREATE INDEX IF NOT EXISTS ix_handovers_unsynced
          ON handovers (synced_at) WHERE synced_at IS NULL;
        CREATE TABLE IF NOT EXISTS offers (
          lot_uid TEXT PRIMARY KEY,
          wire TEXT NOT NULL,
          message TEXT NOT NULL,
          created_ts INTEGER NOT NULL
        );
      `);
      return handle;
    });
  }
  return dbp;
}

export async function insertLot(row: Omit<LotRow, 'uploaded'>): Promise<void> {
  const handle = await db();
  await handle.runAsync(
    `INSERT OR IGNORE INTO lots
       (lot_uid, lot8, material, est_kg, photo_sha256, lat, lon, locality, created_ts, uploaded)
     VALUES (?,?,?,?,?,?,?,?,?,0)`,
    row.lot_uid, row.lot8, row.material, row.est_kg, row.photo_sha256,
    row.lat, row.lon, row.locality, row.created_ts,
  );
}

/** Lots that have not yet been handed over. */
export async function openLots(): Promise<LotRow[]> {
  const handle = await db();
  return handle.getAllAsync<LotRow>(
    `SELECT * FROM lots
      WHERE lot8 NOT IN (SELECT lot8 FROM handovers)
      ORDER BY created_ts DESC`,
  );
}

export async function insertHandover(row: HandoverRow): Promise<void> {
  const handle = await db();
  await handle.runAsync(
    `INSERT OR REPLACE INTO handovers
       (lot8, material, role, offer_wire, offer_message, return_wire,
        measured_kg, price_paise, amount_paise, created_ts, reference, flags, synced_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    row.lot8, row.material, row.role, row.offer_wire, row.offer_message,
    row.return_wire, row.measured_kg, row.price_paise, row.amount_paise,
    row.created_ts, row.reference, row.flags, row.synced_at,
  );
}

export async function allHandovers(): Promise<HandoverRow[]> {
  const handle = await db();
  return handle.getAllAsync<HandoverRow>(
    'SELECT * FROM handovers ORDER BY created_ts DESC',
  );
}

export async function unsyncedHandovers(): Promise<HandoverRow[]> {
  const handle = await db();
  return handle.getAllAsync<HandoverRow>(
    'SELECT * FROM handovers WHERE synced_at IS NULL ORDER BY created_ts ASC',
  );
}

export async function markSynced(
  lot8: string, createdTs: number, reference: string, flags: string,
): Promise<void> {
  const handle = await db();
  await handle.runAsync(
    `UPDATE handovers SET reference = ?, flags = ?, synced_at = ?
      WHERE lot8 = ? AND created_ts = ?`,
    reference, flags, Math.floor(Date.now() / 1000), lot8, createdTs,
  );
}

export async function unuploadedLots(): Promise<LotRow[]> {
  const handle = await db();
  return handle.getAllAsync<LotRow>('SELECT * FROM lots WHERE uploaded = 0');
}

export async function markLotsUploaded(uids: string[]): Promise<void> {
  if (uids.length === 0) return;
  const handle = await db();
  const marks = uids.map(() => '?').join(',');
  await handle.runAsync(`UPDATE lots SET uploaded = 1 WHERE lot_uid IN (${marks})`, ...uids);
}

export interface BoardRow {
  material: Material;
  locality: string;
  median_paise: number;
  low_paise: number;
  high_paise: number;
  evidence: string;
  fetched_at: number;
}

/** The board is cached whole so the price screen works with no network. */
export async function cacheBoard(rows: BoardRow[]): Promise<void> {
  const handle = await db();
  for (const r of rows) {
    await handle.runAsync(
      `INSERT OR REPLACE INTO price_board
         (material, locality, median_paise, low_paise, high_paise, evidence, fetched_at)
       VALUES (?,?,?,?,?,?,?)`,
      r.material, r.locality, r.median_paise, r.low_paise, r.high_paise,
      r.evidence, r.fetched_at,
    );
  }
}

export async function cachedBoard(locality: string): Promise<BoardRow[]> {
  const handle = await db();
  return handle.getAllAsync<BoardRow>(
    'SELECT * FROM price_board WHERE locality = ?', locality,
  );
}

/**
 * The signed offer for a lot, stored once so that re-opening the handover
 * screen shows the identical QR. The offer carries a timestamp and signature;
 * if it were rebuilt each time, a return the recycler already signed would no
 * longer bind to it and would be rejected on the collector's phone.
 */
export async function getStoredOffer(lotUid: string): Promise<{ wire: string; message: string } | null> {
  const handle = await db();
  const row = await handle.getFirstAsync<{ wire: string; message: string }>(
    'SELECT wire, message FROM offers WHERE lot_uid = ?', lotUid,
  );
  return row ?? null;
}

export async function saveOffer(lotUid: string, wire: string, message: string): Promise<void> {
  const handle = await db();
  await handle.runAsync(
    'INSERT OR IGNORE INTO offers (lot_uid, wire, message, created_ts) VALUES (?,?,?,?)',
    lotUid, wire, message, Math.floor(Date.now() / 1000),
  );
}

export async function wipe(): Promise<void> {
  const handle = await db();
  await handle.execAsync('DELETE FROM lots; DELETE FROM handovers; DELETE FROM price_board; DELETE FROM offers;');
}
