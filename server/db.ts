import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { join } from 'node:path'
import { DATA_DIR } from './env.ts'

/**
 * One flat row per play. Tautulli splits this over three tables; keeping it flat makes
 * every stats query a single index scan. Anything that has no column of its own is kept
 * verbatim in `extra`, so an import never loses information.
 */
export const HISTORY_COLUMNS = [
  'ref_id', 'source', 'source_id', 'started', 'stopped', 'paused', 'seconds', 'view_offset', 'duration', 'watched',
  'rating_key', 'parent_rating_key', 'grandparent_rating_key', 'guid', 'media_type', 'live', 'section_id',
  'title', 'parent_title', 'grandparent_title', 'original_title', 'full_title', 'media_index', 'parent_media_index',
  'year', 'originally_available_at', 'thumb', 'parent_thumb', 'grandparent_thumb', 'art',
  'content_rating', 'genres', 'directors', 'actors', 'studio', 'credits_offset',
  'user_id', 'user', 'ip', 'location', 'secure', 'relayed', 'bandwidth',
  'player', 'product', 'product_version', 'platform', 'platform_version', 'machine_id', 'quality_profile',
  'decision', 'video_decision', 'audio_decision', 'subtitle_decision',
  'container', 'bitrate', 'video_codec', 'video_resolution', 'video_range', 'audio_codec', 'audio_channels',
  'stream_container', 'stream_bitrate', 'stream_video_codec', 'stream_video_resolution', 'stream_video_range',
  'stream_audio_codec', 'stream_audio_channels', 'subtitle_codec', 'subtitle_language', 'hw_decode', 'hw_encode', 'extra',
] as const
export type HistoryColumn = (typeof HISTORY_COLUMNS)[number]
export type HistoryRow = Record<HistoryColumn, any> & { id: number }

const INTEGER = new Set<string>([
  'ref_id', 'source_id', 'started', 'stopped', 'paused', 'seconds', 'view_offset', 'duration', 'watched',
  'rating_key', 'parent_rating_key', 'grandparent_rating_key', 'live', 'section_id', 'media_index', 'parent_media_index',
  'year', 'credits_offset', 'user_id', 'secure', 'relayed', 'bandwidth', 'bitrate', 'audio_channels', 'stream_bitrate',
  'stream_audio_channels', 'hw_decode', 'hw_encode',
])

const MIGRATIONS: string[] = [
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE auth_sessions (token_hash TEXT PRIMARY KEY, created INTEGER NOT NULL, seen INTEGER NOT NULL, agent TEXT);

  CREATE TABLE history (id INTEGER PRIMARY KEY AUTOINCREMENT, ${HISTORY_COLUMNS.map(c => `${c} ${INTEGER.has(c) ? 'INTEGER' : 'TEXT'}`).join(', ')});
  CREATE UNIQUE INDEX history_source ON history (source, source_id) WHERE source_id IS NOT NULL;
  CREATE INDEX history_started ON history (started);
  CREATE INDEX history_ref ON history (ref_id);
  CREATE INDEX history_user ON history (user_id, started);
  CREATE INDEX history_rk ON history (rating_key);
  CREATE INDEX history_prk ON history (parent_rating_key);
  CREATE INDEX history_grk ON history (grandparent_rating_key);

  CREATE TABLE users (
    user_id INTEGER PRIMARY KEY, username TEXT NOT NULL, friendly_name TEXT, email TEXT, email_custom INTEGER DEFAULT 0, thumb TEXT,
    is_admin INTEGER DEFAULT 0, is_home INTEGER DEFAULT 0, is_restricted INTEGER DEFAULT 0, is_active INTEGER DEFAULT 1,
    keep_history INTEGER DEFAULT 1, do_notify INTEGER DEFAULT 1, sprite INTEGER DEFAULT 0);
  CREATE TABLE libraries (
    section_id INTEGER PRIMARY KEY, name TEXT, type TEXT, agent TEXT, thumb TEXT, art TEXT,
    count INTEGER, parent_count INTEGER, child_count INTEGER, is_active INTEGER DEFAULT 1,
    keep_history INTEGER DEFAULT 1, do_notify INTEGER DEFAULT 1);

  CREATE TABLE recent (
    rating_key INTEGER PRIMARY KEY, added_at INTEGER, section_id INTEGER, media_type TEXT,
    parent_rating_key INTEGER, grandparent_rating_key INTEGER,
    title TEXT, parent_title TEXT, grandparent_title TEXT, media_index INTEGER, parent_media_index INTEGER,
    year INTEGER, thumb TEXT, parent_thumb TEXT, grandparent_thumb TEXT, art TEXT, summary TEXT, duration INTEGER,
    notified INTEGER DEFAULT 0);
  CREATE INDEX recent_added ON recent (added_at);

  CREATE TABLE live_sessions (session_key TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE geo (ip TEXT PRIMARY KEY, data TEXT NOT NULL, fetched INTEGER NOT NULL);
  CREATE TABLE achievements (user_id INTEGER, key TEXT, earned INTEGER, PRIMARY KEY (user_id, key));

  CREATE TABLE notifiers (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, agent TEXT NOT NULL, active INTEGER DEFAULT 1,
    config TEXT NOT NULL DEFAULT '{}', triggers TEXT NOT NULL DEFAULT '[]', templates TEXT NOT NULL DEFAULT '{}',
    conditions TEXT NOT NULL DEFAULT '[]', logic TEXT NOT NULL DEFAULT 'all', source_id INTEGER);
  CREATE TABLE notify_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, notifier_id INTEGER, name TEXT, agent TEXT, event TEXT,
    subject TEXT, body TEXT, ok INTEGER, error TEXT);

  CREATE TABLE newsletters (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, active INTEGER DEFAULT 0, cron TEXT NOT NULL DEFAULT '0 9 * * 5',
    config TEXT NOT NULL DEFAULT '{}', source_id INTEGER, last_run INTEGER);
  CREATE TABLE newsletter_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, uuid TEXT UNIQUE, newsletter_id INTEGER, ts INTEGER, subject TEXT,
    window_start INTEGER, window_end INTEGER, items INTEGER, recipients INTEGER, ok INTEGER, error TEXT, kind TEXT);
  `,
]

export function openDb(path: string) {
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000; PRAGMA cache_size=-32000; PRAGMA temp_store=MEMORY;')
  const version = (db.prepare('PRAGMA user_version').get() as any).user_version as number
  for (let v = version; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN')
    try {
      db.exec(MIGRATIONS[v]!)
      db.exec(`PRAGMA user_version=${v + 1}`)
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  return db
}

export const DB_PATH = join(DATA_DIR, '8bitrate.db')
export const raw = openDb(DB_PATH)

const cache = new Map<string, StatementSync>()
function prep(sql: string) {
  let s = cache.get(sql)
  if (!s) {
    if (cache.size > 400) cache.clear()
    s = raw.prepare(sql)
    cache.set(sql, s)
  }
  return s
}

const clean = (v: unknown) =>
  v === undefined ? null : typeof v === 'boolean' ? Number(v) : v !== null && typeof v === 'object' && !(v instanceof Uint8Array) ? JSON.stringify(v) : (v as any)

/** node:sqlite only binds plain "?" by position, so "?1 … ?1" is unrolled into repeated arguments here. */
function bind(sql: string, p: unknown[]): [StatementSync, any[]] {
  if (!/\?\d/.test(sql)) return [prep(sql), p.map(clean)]
  const args: unknown[] = []
  return [prep(sql.replace(/\?(\d+)/g, (_, n) => { args.push(clean(p[+n - 1])); return '?' })), args as any[]]
}

export type Row = Record<string, any>
export const all = <T = Row>(sql: string, ...p: unknown[]): T[] => { const [s, a] = bind(sql, p); return s.all(...a) as T[] }
export const get = <T = Row>(sql: string, ...p: unknown[]): T | undefined => { const [s, a] = bind(sql, p); return s.get(...a) as T | undefined }
export const run = (sql: string, ...p: unknown[]) => { const [s, a] = bind(sql, p); return s.run(...a) }

let depth = 0
export function tx<T>(fn: () => T): T {
  if (depth) return fn()
  raw.exec('BEGIN IMMEDIATE')
  depth++
  try {
    const r = fn()
    raw.exec('COMMIT')
    return r
  } catch (e) {
    raw.exec('ROLLBACK')
    throw e
  } finally {
    depth--
  }
}

/** INSERT from a plain object. Column names always come from our own code, never from input. */
export function insert(table: string, values: Row, onConflict = ''): number {
  const keys = Object.keys(values)
  return Number(run(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')}) ${onConflict}`, ...Object.values(values)).lastInsertRowid)
}

export function upsert(table: string, key: string, values: Row, update = Object.keys(values).filter(k => k !== key)) {
  return insert(table, values, `ON CONFLICT(${key}) DO UPDATE SET ${update.map(k => `${k}=excluded.${k}`).join(',')}`)
}

export function patch(table: string, key: string, id: unknown, values: Row) {
  const keys = Object.keys(values)
  if (keys.length) run(`UPDATE ${table} SET ${keys.map(k => `${k}=?`).join(',')} WHERE ${key}=?`, ...Object.values(values), id)
}

export const json = <T>(s: unknown, fallback: T): T => {
  try { return s ? (JSON.parse(String(s)) as T) : fallback } catch { return fallback }
}
export const now = () => Math.floor(Date.now() / 1000)
export const int = (v: unknown, d = 0) => { const n = Number.parseInt(String(v ?? ''), 10); return Number.isFinite(n) ? n : d }
