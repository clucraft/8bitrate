import { copyFileSync, existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { awardAchievements } from './achievements.ts'
import { broadcast, cfg, log, setSettings, UserError, type Smtp } from './core.ts'
import { all, get, HISTORY_COLUMNS, insert, int, json, now, run, tx, upsert, type Row } from './db.ts'
import { DATA_DIR, TAUTULLI_DIR } from './env.ts'
import { isWatched, recomputeWatched } from './history.ts'
import { resolution } from './plex/normalize.ts'

export const UPLOAD_PATH = join(DATA_DIR, 'tmp', 'upload.db')
const WORK_PATH = join(DATA_DIR, 'tmp', 'import.db')
export type Source = 'mount' | 'upload'
const sourcePath = (s: Source) => (s === 'mount' ? join(TAUTULLI_DIR, 'tautulli.db') : UPLOAD_PATH)

/* ---------- opening ---------- */

const stamp = (p: string) => ['', '-wal'].map(x => { const s = statSync(p + x, { throwIfNoEntry: false }); return s ? `${s.size}/${s.mtimeMs}` : '' }).join()
const wipe = (p: string) => { for (const s of ['', '-wal', '-shm', '-journal']) rmSync(p + s, { force: true }) }

/** Work on a private copy, so Tautulli's own files are never opened, locked or changed. */
function open(source: Source): DatabaseSync {
  const from = sourcePath(source)
  if (!existsSync(from)) throw new UserError(source === 'mount' ? `No tautulli.db in ${TAUTULLI_DIR}` : 'Upload a tautulli.db first', 404)
  let last: unknown, db: DatabaseSync | undefined
  for (let attempt = 0; attempt < 3; attempt++) {
    wipe(WORK_PATH)
    try {
      const before = stamp(from)
      copyFileSync(from, WORK_PATH)
      if (existsSync(from + '-wal')) copyFileSync(from + '-wal', WORK_PATH + '-wal')
      if (attempt < 2 && stamp(from) !== before) throw new Error('Tautulli was writing to it')
      db = new DatabaseSync(WORK_PATH)
      const ok = (db.prepare('PRAGMA quick_check(1)').get() as any)?.quick_check
      if (ok !== 'ok') throw new Error(`integrity check failed: ${ok}`)
      const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r: any) => r.name))
      for (const t of ['session_history', 'session_history_metadata', 'session_history_media_info']) if (!tables.has(t)) throw new UserError('That file is a database, but not one made by Tautulli')
      return db
    } catch (e: any) {
      try { db?.close() } catch { /* never opened properly */ }
      db = undefined
      if (e instanceof UserError) throw e
      last = e // The copy may have raced a write by a running Tautulli. Take a new one.
    }
  }
  throw new UserError(`Could not read the Tautulli database: ${(last as Error).message}`)
}
const has = (db: DatabaseSync, table: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)

/** Tautulli's config.ini, flattened. Values may be quoted. */
export function readIni(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([\w-]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (m) out[m[1]!.toLowerCase()] = m[2]!.replace(/^(["'])(.*)\1$/, '$2')
  }
  return out
}
function config(source: Source) {
  const p = join(TAUTULLI_DIR, 'config.ini')
  if (source !== 'mount' || !existsSync(p)) return null
  try { return readIni(readFileSync(p, 'utf8')) } catch { return null }
}

/* ---------- looking before leaping ---------- */

export function detect() { return { mounted: existsSync(sourcePath('mount')), uploaded: existsSync(UPLOAD_PATH), dir: TAUTULLI_DIR } }

export function inspect(source: Source) {
  const db = open(source)
  try {
    const one = (sql: string) => db.prepare(sql).get() as any
    const h = one('SELECT COUNT(*) n, MIN(started) first, MAX(started) last, COUNT(DISTINCT user_id) users, COUNT(DISTINCT reference_id) plays FROM session_history')
    const ini = config(source)
    return {
      rows: h.n, plays: h.plays, first: h.first, last: h.last, users: h.users,
      libraries: has(db, 'library_sections') ? one('SELECT COUNT(*) n FROM library_sections').n : 0,
      newsletters: has(db, 'newsletters') ? one('SELECT COUNT(*) n FROM newsletters').n : 0,
      notifiers: has(db, 'notifiers') ? db.prepare('SELECT agent_name FROM notifiers').all().filter((r: any) => r.agent_name in AGENTS).length : 0,
      already: get("SELECT COUNT(*) n FROM history WHERE source LIKE 'tautulli%'")!.n,
      config: ini ? { plex_url: ini.pms_url || '', plex_name: ini.pms_name || '', has_token: !!ini.pms_token, has_api_key: !!ini.api_key } : null,
    }
  } finally { db.close() }
}

/* ---------- the import ---------- */

export interface Progress { state: 'idle' | 'running' | 'done' | 'error'; step: string; done: number; total: number; imported: number; skipped: number; error?: string; extras: string[] }
export const progress: Progress = { state: 'idle', step: '', done: 0, total: 0, imported: 0, skipped: 0, extras: [] }
const report = (p: Partial<Progress>) => { Object.assign(progress, p); broadcast('import', progress) }

export interface ImportOptions { connection?: boolean; api_key?: boolean; newsletters?: boolean; notifiers?: boolean }

const blank = (v: any) => v === null || v === undefined || v === ''
const or = (...v: any[]) => v.find(x => !blank(x)) ?? null
const num = (v: any) => (blank(v) ? null : int(v))
const DROP = new Set(['id', 'reference_id', 'user_token', 'server_token'])

/** Turn the three Tautulli rows of one play into one of ours. Whatever has no column of its own goes to `extra`. */
export function mapRow(h: Row, i: Row = {}, m: Row = {}, source = 'tautulli'): Row {
  const type = or(h.media_type, m.media_type, 'clip')
  const video = type !== 'track'
  const duration = int(or(m.duration, i.duration)) || int(i.duration)
  const started = int(h.started), stopped = Math.max(int(h.stopped), started), paused = Math.max(0, int(h.paused_counter))
  const view_offset = int(h.view_offset)
  const decision = or(h.transcode_decision, i.transcode_decision, i.video_decision === 'transcode' || i.audio_decision === 'transcode' ? 'transcode' : null, 'direct play')
  const row: Row = {
    source, source_id: h.id, ref_id: -int(or(h.reference_id, h.id)),
    started, stopped, paused, seconds: Math.max(0, stopped - started - paused), view_offset, duration, watched: Number(isWatched(type, view_offset, duration)),
    rating_key: num(h.rating_key), parent_rating_key: num(or(h.parent_rating_key, m.parent_rating_key)), grandparent_rating_key: num(or(h.grandparent_rating_key, m.grandparent_rating_key)),
    guid: or(m.guid), media_type: type, live: int(or(h.live, m.live)), section_id: num(or(h.section_id, m.section_id)),
    title: or(m.title, m.full_title), parent_title: or(m.parent_title), grandparent_title: or(m.grandparent_title), original_title: or(m.original_title), full_title: or(m.full_title, m.title),
    media_index: num(m.media_index), parent_media_index: num(m.parent_media_index), year: num(m.year), originally_available_at: or(m.originally_available_at),
    thumb: or(m.thumb), parent_thumb: or(m.parent_thumb), grandparent_thumb: or(m.grandparent_thumb), art: or(m.art),
    content_rating: or(m.content_rating), genres: or(m.genres), directors: or(m.directors), actors: or(m.actors), studio: or(m.studio), credits_offset: num(m.marker_credits_final ?? m.marker_credits_first),
    user_id: int(h.user_id), user: or(h.user), ip: or(h.ip_address), location: or(h.location), secure: num(h.secure), relayed: num(h.relayed), bandwidth: num(h.bandwidth),
    player: or(h.player), product: or(h.product), product_version: or(h.product_version), platform: or(h.platform), platform_version: or(h.platform_version), machine_id: or(h.machine_id), quality_profile: or(h.quality_profile),
    decision, video_decision: or(i.video_decision), audio_decision: or(i.audio_decision), subtitle_decision: or(i.stream_subtitle_decision),
    container: or(i.container), bitrate: num(i.bitrate),
    video_codec: video ? or(i.video_codec) : null, video_resolution: video ? resolution(i.video_resolution, i.video_height ?? i.height) : null, video_range: video ? or(i.video_dynamic_range) : null,
    audio_codec: or(i.audio_codec), audio_channels: num(i.audio_channels),
    stream_container: or(i.stream_container, i.transcode_container, i.container), stream_bitrate: num(or(i.stream_bitrate, i.bitrate)),
    stream_video_codec: video ? or(i.stream_video_codec, i.transcode_video_codec, i.video_codec) : null,
    stream_video_resolution: video ? resolution(i.stream_video_resolution, or(i.stream_video_height, i.transcode_height)) ?? resolution(i.video_resolution, i.video_height ?? i.height) : null,
    stream_video_range: video ? or(i.stream_video_dynamic_range, i.video_dynamic_range) : null,
    stream_audio_codec: or(i.stream_audio_codec, i.transcode_audio_codec, i.audio_codec), stream_audio_channels: num(or(i.stream_audio_channels, i.transcode_audio_channels, i.audio_channels)),
    subtitle_codec: or(i.stream_subtitle_codec, i.subtitle_codec), subtitle_language: or(i.stream_subtitle_language, i.subtitle_language),
    hw_decode: int(i.transcode_hw_decoding), hw_encode: int(i.transcode_hw_encoding),
  }
  const extra: Row = {}
  for (const src of [i, m, h]) for (const [k, v] of Object.entries(src)) {
    if (blank(v) || DROP.has(k) || k in row || ['user', 'ip_address', 'paused_counter', 'transcode_decision'].includes(k)) continue
    if (v === 0 && !/^(rating|audience)/.test(k)) continue
    extra[k] = v
  }
  row.extra = Object.keys(extra).length ? JSON.stringify(extra) : null
  return row
}

const pause = () => new Promise<void>(r => setImmediate(r))

export async function runImport(source: Source, opts: ImportOptions = {}) {
  if (progress.state === 'running') throw new UserError('An import is already running', 409)
  report({ state: 'running', step: 'Opening database', done: 0, total: 0, imported: 0, skipped: 0, error: undefined, extras: [] })
  let db: DatabaseSync | undefined
  const t0 = Date.now()
  try {
    db = open(source)
    const extras: string[] = []
    const ini = config(source)
    if (ini) extras.push(...importConfig(ini, opts))
    importUsers(db)
    importLibraries(db)
    await importHistory(db)
    report({ step: 'Rebuilding statistics' })
    await pause()
    recomputeWatched()
    if (opts.notifiers) { const n = importNotifiers(db); if (n) extras.push(`${n} alert${n > 1 ? 's' : ''} (switched off)`) }
    if (opts.newsletters) extras.push(...importNewsletters(db))
    awardAchievements(true)
    run('PRAGMA optimize')
    setSettings({ last_import: { ts: now(), imported: progress.imported, skipped: progress.skipped } })
    log.info(`Tautulli import finished: ${progress.imported} rows added, ${progress.skipped} already known, ${((Date.now() - t0) / 1000).toFixed(1)}s`)
    report({ state: 'done', step: 'Done', extras })
    broadcast('history')
  } catch (e: any) {
    log.error('Tautulli import failed:', e)
    report({ state: 'error', error: e.message })
  } finally {
    db?.close()
    wipe(WORK_PATH)
    if (source === 'upload' && progress.state === 'done') wipe(UPLOAD_PATH)
  }
  return progress
}

async function importHistory(db: DatabaseSync) {
  const total = (db.prepare('SELECT COUNT(*) n FROM session_history').get() as any).n as number
  const label = sourceLabel(db)
  report({ step: 'Importing history', total })
  const hist = db.prepare('SELECT * FROM session_history WHERE id > ? ORDER BY id LIMIT 500')
  const media = db.prepare('SELECT * FROM session_history_media_info WHERE id BETWEEN ? AND ?')
  const meta = db.prepare('SELECT * FROM session_history_metadata WHERE id BETWEEN ? AND ?')
  let last = -1, done = 0, imported = 0, skipped = 0
  for (;;) {
    const batch = hist.all(last) as Row[]
    if (!batch.length) break
    const a = batch[0]!.id, b = batch.at(-1)!.id
    const mi = new Map((media.all(a, b) as Row[]).map(r => [r.id, r])), md = new Map((meta.all(a, b) as Row[]).map(r => [r.id, r]))
    tx(() => {
      for (const h of batch) {
        const row = mapRow(h, mi.get(h.id), md.get(h.id), label)
        // Skip anything imported before, and anything 8-Bitrate saw itself while both apps ran side by side.
        const dup = get("SELECT 1 FROM history WHERE started=? AND source_id=? AND source<>'live' AND user_id IS ?", h.started, h.id, row.user_id)
          ?? get("SELECT 1 FROM history WHERE source='live' AND user_id=? AND rating_key IS ? AND machine_id IS ? AND started < ? AND stopped > ?", row.user_id, row.rating_key, row.machine_id, Math.max(row.stopped, row.started + 1), row.started)
        if (dup) skipped++
        else { insertRow(row); imported++ }
      }
    })
    last = b; done += batch.length
    report({ done, imported, skipped })
    await pause()
  }
  report({ step: 'Linking resumed plays' })
  await pause()
  tx(() => {
    // ref_id holds the negated Tautulli reference id until every row is in. Now point it at our own ids.
    run('UPDATE history SET ref_id = COALESCE((SELECT l.id FROM history l WHERE l.source=history.source AND l.source_id=-history.ref_id), ref_id) WHERE ref_id < 0')
    for (const g of all('SELECT ref_id, MIN(id) id FROM history WHERE ref_id < 0 GROUP BY ref_id')) run('UPDATE history SET ref_id=? WHERE ref_id=?', g.id, g.ref_id)
  })
}
const insertRow = (row: Row) => {
  const v: Row = {}
  for (const c of HISTORY_COLUMNS) v[c] = row[c] ?? null
  insert('history', v)
}

/** Row ids are only unique within one Tautulli install, so a second, different database gets its own label. */
function sourceLabel(db: DatabaseSync) {
  for (let n = 1; ; n++) {
    const label = n === 1 ? 'tautulli' : `tautulli-${n}`
    const known = new Map(all('SELECT source_id, started FROM history WHERE source=?', label).map(r => [r.source_id, r.started]))
    if (!known.size) return label
    let clash = false
    for (const r of db.prepare('SELECT id, started FROM session_history').iterate() as Iterable<any>) if (known.has(r.id) && known.get(r.id) !== r.started) { clash = true; break }
    if (!clash) return label
  }
}

function importUsers(db: DatabaseSync) {
  report({ step: 'Importing users' })
  tx(() => {
    if (has(db, 'users')) for (const u of db.prepare('SELECT * FROM users').all() as Row[]) {
      if (blank(u.user_id)) continue
      const custom = u.friendly_name && u.friendly_name !== u.username ? u.friendly_name : null
      const known = get('SELECT friendly_name, username FROM users WHERE user_id=?', u.user_id)
      if (!known) insert('users', {
        user_id: u.user_id, username: or(u.username, u.title, `user${u.user_id}`), friendly_name: or(u.friendly_name, u.username), email: or(u.email), thumb: or(u.thumb),
        is_admin: int(u.is_admin), is_home: int(u.is_home_user), is_restricted: int(u.is_restricted), is_active: Number(int(u.is_active, 1) === 1 && int(u.deleted_user) === 0), keep_history: int(u.keep_history, 1), do_notify: int(u.do_notify, 1),
      })
      else {
        if (custom) run('UPDATE users SET friendly_name=? WHERE user_id=?', custom, u.user_id)
        run('UPDATE users SET keep_history=?, do_notify=? WHERE user_id=?', int(u.keep_history, 1), int(u.do_notify, 1), u.user_id)
      }
    }
    // Some very old histories mention people who are in no user table at all.
    for (const u of db.prepare('SELECT user_id, MAX(user) user FROM session_history WHERE user_id IS NOT NULL GROUP BY user_id').all() as Row[])
      if (!get('SELECT 1 FROM users WHERE user_id=?', u.user_id)) insert('users', { user_id: u.user_id, username: u.user ?? `user${u.user_id}`, friendly_name: u.user, is_active: 0 })
  })
}

function importLibraries(db: DatabaseSync) {
  if (!has(db, 'library_sections')) return
  tx(() => {
    for (const l of db.prepare('SELECT * FROM library_sections ORDER BY id').all() as Row[]) {
      if (blank(l.section_id) || get('SELECT 1 FROM libraries WHERE section_id=? AND is_active=1', l.section_id)) continue
      upsert('libraries', 'section_id', { section_id: l.section_id, name: l.section_name, type: l.section_type, agent: l.agent, thumb: l.thumb, art: l.art, count: l.count, parent_count: l.parent_count, child_count: l.child_count, is_active: Number(int(l.is_active, 1) === 1 && int(l.deleted_section) === 0), keep_history: int(l.keep_history, 1), do_notify: int(l.do_notify, 1) })
    }
  })
}

function importConfig(ini: Record<string, string>, opts: ImportOptions) {
  const out: string[] = []
  const pct = (k: string) => { const n = int(ini[k]); return n >= 50 && n <= 100 ? n : undefined }
  setSettings({ movie_pct: pct('movie_watched_percent'), tv_pct: pct('tv_watched_percent'), music_pct: pct('music_watched_percent'), min_play_seconds: ini.logging_ignore_interval ? int(ini.logging_ignore_interval) : undefined })
  if (opts.connection && ini.pms_url && ini.pms_token && !cfg.plex_token) {
    setSettings({ plex_url: ini.pms_url, plex_token: ini.pms_token })
    out.push('Plex connection')
  }
  if (opts.api_key && ini.api_key) { setSettings({ api_key: ini.api_key }); out.push('API key') }
  return out
}
/** Plex connection from a mounted config.ini, used by the setup wizard. Never sent to the browser. */
export const mountedConnection = () => { const i = config('mount'); return i?.pms_url && i.pms_token ? { url: i.pms_url, token: i.pms_token } : null }

/* ---------- newsletters and notifiers ---------- */

export function smtpFrom(c: Row): Smtp | null {
  if (!c?.smtp_server) return null
  return { host: c.smtp_server, port: int(c.smtp_port, 465), user: c.smtp_user ?? '', pass: c.smtp_password ?? '', security: int(c.tls) === 2 ? 'ssl' : int(c.tls) === 1 ? 'starttls' : 'none', from: c.from ?? '', from_name: c.from_name === 'Tautulli Newsletter' || c.from_name === 'Tautulli' ? '8-Bitrate' : c.from_name ?? '', reply_to: c.reply_to ?? '' }
}
const asList = (v: any): string[] => (Array.isArray(v) ? v : String(v ?? '').split(/[;,]/)).map(x => String(x).trim()).filter(x => x.includes('@'))

function importNewsletters(db: DatabaseSync) {
  if (!has(db, 'newsletters')) return []
  const out: string[] = []
  let n = 0
  for (const r of db.prepare('SELECT * FROM newsletters').all() as Row[]) {
    if (get('SELECT 1 FROM newsletters WHERE source_id=?', r.id)) continue
    const c = json<Row>(r.newsletter_config, {})
    let e = json<Row>(r.email_config, {})
    const linked = int(e.notifier_id) || int(c.notifier_id)
    if (linked && has(db, 'notifiers')) {
      const shared = json<Row>((db.prepare('SELECT notifier_config c FROM notifiers WHERE id=?').get(linked) as any)?.c, {})
      if (shared.smtp_server) e = { ...shared, to: e.to?.length ? e.to : shared.to, cc: e.cc, bcc: e.bcc }
    }
    const smtp = smtpFrom(e)
    if (smtp && !cfg.smtp.host) { setSettings({ smtp }); out.push('email server') }
    const hours = c.time_frame_units === 'hours'
    insert('newsletters', {
      name: r.friendly_name || 'Weekly newsletter', active: 0, cron: r.cron || '0 9 * * 5', source_id: r.id,
      config: JSON.stringify({
        subject: r.subject && !/^(Tautulli Newsletter|Recently Added to \{server_name\}! \(\{end_date\}\))$/.test(r.subject) ? r.subject : undefined,
        intro: r.message ?? '', libraries: (c.incl_libraries ?? []).map(Number).filter(Boolean),
        window_days: Math.max(1, hours ? Math.ceil(int(c.time_frame, 168) / 24) : int(c.time_frame, 7)),
        recipients: [...new Set([...asList(e.to), ...asList(e.cc), ...asList(e.bcc)])],
      }),
    })
    n++
  }
  if (n) out.push(`${n} newsletter${n > 1 ? 's' : ''} (switched off)`)
  return out
}

const EVENT_MAP: Record<string, string> = { on_play: 'play', on_stop: 'stop', on_pause: 'pause', on_resume: 'resume', on_change: 'change', on_buffer: 'buffer', on_watched: 'watched', on_created: 'recently_added', on_intdown: 'server_down', on_intup: 'server_up', on_concurrent: 'concurrent', on_newdevice: 'new_device' }
const AGENTS: Record<string, (c: Row) => Row> = {
  discord: c => ({ url: c.hook, username: c.username }), slack: c => ({ url: c.hook }), webhook: c => ({ url: c.hook }),
  telegram: c => ({ token: c.bot_token, chat_id: c.chat_id }), ntfy: c => ({ url: c.host || 'https://ntfy.sh', topic: c.topic, token: c.access_token }),
  gotify: c => ({ url: c.host, token: c.app_token }), pushover: c => ({ token: c.api_token, user: c.key }), email: c => ({ to: asList(c.to).join(', ') }),
}
function importNotifiers(db: DatabaseSync) {
  if (!has(db, 'notifiers')) return 0
  let n = 0
  for (const r of db.prepare('SELECT * FROM notifiers').all() as Row[]) {
    const map = AGENTS[r.agent_name]
    if (!map || get('SELECT 1 FROM notifiers WHERE source_id=?', r.id)) continue
    const c = json<Row>(r.notifier_config, {})
    if (r.agent_name === 'email' && !cfg.smtp.host) { const s = smtpFrom(c); if (s) setSettings({ smtp: s }) }
    const triggers = Object.entries(EVENT_MAP).filter(([k]) => int(r[k])).map(([, v]) => v)
    insert('notifiers', { name: r.friendly_name || r.agent_label || r.agent_name, agent: r.agent_name, active: 0, config: JSON.stringify(map(c)), triggers: JSON.stringify(triggers), source_id: r.id })
    n++
  }
  return n
}
