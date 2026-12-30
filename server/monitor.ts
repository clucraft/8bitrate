import { WebSocket } from 'ws'
import { broadcast, cfg, fire, log } from './core.ts'
import { all, get, int, json, now, run, upsert } from './db.ts'
import { isWatched, writePlay } from './history.ts'
import { scheduleRecentSync } from './library.ts'
import { normalizeSession, type StreamInfo } from './plex/normalize.ts'
import { plexHeaders, pms } from './plex/pms.ts'

export interface LiveSession {
  id: string
  started: number
  last_seen: number
  paused_total: number
  paused_at: number | null
  buffers: number
  watched_sent: boolean
  stream: StreamInfo
  ended?: boolean
  missing: number
}

export const sessions = new Map<string, LiveSession>()
export const server = { up: false, since: now(), error: '' as string, socket: false }

/* ---------- small helpers ---------- */

/** The owner of a server shows up with id 1 in its own session list. History must use the real account id. */
const realUserId = (id: number) => (id === 1 && cfg.plex_admin_id ? cfg.plex_admin_id : id)

const metaCache = new Map<string, { at: number; meta: any }>()
async function metadata(key: string) {
  const hit = metaCache.get(key)
  if (hit && now() - hit.at < 900) return hit.meta
  const meta = await pms(`/library/metadata/${key}`, { includeMarkers: 1 }).then(m => m.Metadata?.[0]).catch(() => undefined)
  if (metaCache.size > 200) metaCache.clear()
  if (meta) metaCache.set(key, { at: now(), meta })
  return meta
}

export function sessionView(s: LiveSession) {
  const u = get('SELECT friendly_name, username, sprite FROM users WHERE user_id=?', s.stream.user_id)
  const paused = s.paused_total + (s.paused_at ? now() - s.paused_at : 0)
  return { ...s.stream, id: s.id, started: s.started, paused, watching: Math.max(0, now() - s.started - paused), user: u?.friendly_name || u?.username || s.stream.user, sprite: u?.sprite ?? 0, buffers: s.buffers }
}
export function activity() {
  const list = [...sessions.values()].filter(s => !s.ended).sort((a, b) => a.started - b.started).map(sessionView)
  const bw = (loc: string) => list.filter(s => (s.location === 'lan') === (loc === 'lan')).reduce((n, s) => n + int(s.bandwidth), 0)
  const count = (d: string) => list.filter(s => s.decision === d).length
  return { server: { ...server, name: cfg.plex_name, version: cfg.plex_version }, sessions: list, lan: bw('lan'), wan: bw('wan'), direct: count('direct play'), copy: count('copy'), transcode: count('transcode') }
}
const persist = (s: LiveSession) => upsert('live_sessions', 'session_key', { session_key: s.id, data: JSON.stringify(s) })
const forget = (s: LiveSession) => { sessions.delete(s.id); run('DELETE FROM live_sessions WHERE session_key=?', s.id) }
const emit = (event: Parameters<typeof fire>[0], s: LiveSession, extra = {}) => fire(event, { ...sessionView(s), ...extra })

/* ---------- lifecycle ---------- */

function begin(id: string, stream: StreamInfo) {
  const t = now()
  const s: LiveSession = { id, started: t, last_seen: t, paused_total: 0, paused_at: stream.state === 'paused' ? t : null, buffers: 0, watched_sent: isWatched(stream.media_type, stream.view_offset, stream.duration), stream, missing: 0 }
  sessions.set(id, s)
  if (stream.user_id && !get('SELECT 1 FROM users WHERE user_id=?', stream.user_id)) upsert('users', 'user_id', { user_id: stream.user_id, username: stream.user, friendly_name: stream.user })
  persist(s)
  log.info(`${stream.user} started ${stream.full_title} (${stream.decision})`)
  emit('play', s)
  const devices = stream.machine_id ? get('SELECT EXISTS(SELECT 1 FROM history WHERE user_id=? AND machine_id=?) seen, EXISTS(SELECT 1 FROM history WHERE user_id=?) known', stream.user_id, stream.machine_id, stream.user_id)! : null
  if (devices && devices.known && !devices.seen) emit('new_device', s)
  const mine = [...sessions.values()].filter(x => !x.ended && x.stream.user_id === stream.user_id)
  if (mine.length >= cfg.concurrent_threshold && cfg.concurrent_threshold > 1) emit('concurrent', s, { user_streams: mine.length })
}

function end(s: LiveSession, at: number) {
  if (s.ended) return
  s.ended = true
  if (s.paused_at) s.paused_total += Math.max(0, at - s.paused_at)
  s.paused_at = null
  s.last_seen = at
  emit('stop', s)
  forget(s)
  const x = s.stream
  const played = at - s.started - s.paused_total
  const min = x.media_type === 'track' ? Math.min(15, cfg.min_play_seconds) : cfg.min_play_seconds
  const kept = get('SELECT COALESCE((SELECT keep_history FROM users WHERE user_id=?),1) u, COALESCE((SELECT keep_history FROM libraries WHERE section_id=?),1) l', x.user_id, x.section_id ?? -1)!
  if (played < min || !kept.u || !kept.l || x.media_type === 'photo' || (x.media_type === 'clip' && !x.live && !x.section_id)) {
    log.debug(`Not recording ${x.full_title}: played ${played}s`)
    return
  }
  const id = writePlay({ ...x, source: 'live', started: s.started, stopped: at, paused: s.paused_total, extra: { audio: x.audio_title, video: x.video_title, subtitle: x.subtitle_title, device: x.device, protocol: x.transcode?.protocol, buffers: s.buffers || undefined } })
  log.info(`Recorded ${x.user}: ${x.full_title} (${Math.round(played / 60)} min)`)
  broadcast('history', { id })
}

function update(s: LiveSession, next: StreamInfo) {
  const t = now(), prev = s.stream
  if (prev.state !== 'paused' && next.state === 'paused') { s.paused_at = t; s.stream = next; emit('pause', s) }
  else if (prev.state === 'paused' && next.state !== 'paused') {
    if (s.paused_at) s.paused_total += t - s.paused_at
    s.paused_at = null; s.stream = next; emit('resume', s)
  }
  if (next.state === 'buffering' && prev.state !== 'buffering') {
    s.buffers++
    if (cfg.buffer_warnings && s.buffers % cfg.buffer_warnings === 0) { s.stream = next; emit('buffer', s, { buffer_count: s.buffers }) }
  }
  const changed = prev.decision !== next.decision || prev.stream_video_resolution !== next.stream_video_resolution
  s.stream = next
  s.last_seen = t
  s.missing = 0
  if (changed) emit('change', s, { previous_decision: prev.decision })
  if (!s.watched_sent && isWatched(next.media_type, next.view_offset, next.duration)) { s.watched_sent = true; emit('watched', s) }
  persist(s)
}

/* ---------- polling ---------- */

let polling: Promise<void> | null = null, again = false
export function poll(): Promise<void> {
  if (polling) { again = true; return polling }
  polling = doPoll().finally(() => { polling = null; if (again) { again = false; void poll() } })
  return polling
}

/** After a gap this long nobody knows what was watched, so it doesn't count. */
const maxGap = () => Math.max(300, cfg.poll_interval * 3)
let failed = 0

async function doPoll() {
  if (!cfg.plex_url || !cfg.plex_token) return
  let raw: any
  try {
    raw = await pms('/status/sessions')
  } catch (e: any) {
    if (server.up || !server.error) { log.warn('Plex is not answering:', e.message); server.since = now() }
    // One slow answer is not an outage.
    if (++failed === 2) fire('server_down', { error: e.message })
    Object.assign(server, { up: false, error: e.message })
    // Give Plex a few minutes to come back before closing sessions at the moment they were last seen.
    if (now() - server.since > 300) for (const s of [...sessions.values()]) end(s, s.last_seen)
    broadcast('activity', activity())
    return
  }
  if (!server.up) {
    if (server.error) log.info('Plex is back')
    if (failed >= 2) fire('server_up', { downtime: now() - server.since })
    Object.assign(server, { up: true, since: now(), error: '' })
  }
  failed = 0
  // This app or the whole machine was off. Plex may even have started numbering its sessions from 1 again.
  for (const s of [...sessions.values()]) if (now() - s.last_seen > maxGap()) end(s, s.last_seen)
  const list: any[] = raw.Metadata ?? []
  const streams = await Promise.all(list.filter(x => x.type !== 'photo').map(async x => normalizeSession(x, x.live ? undefined : await metadata(String(x.ratingKey)))))
  // Autoplay can reuse a session key for the next episode, so the item is part of the identity.
  const seen = new Map(streams.map(st => [`${st.session_key}:${st.rating_key ?? st.guid}`, st]))
  // Close finished plays first, or somebody who moved on to the next episode counts as two streams.
  for (const s of [...sessions.values()]) {
    if (seen.has(s.id)) continue
    // One missing poll can be a hiccup, unless the same player already moved on to something else.
    const moved = [...seen.keys()].some(k => k.split(':')[0] === s.id.split(':')[0])
    if (moved || ++s.missing >= 2) end(s, moved ? now() : s.last_seen)
  }
  for (const [id, st] of seen) {
    st.user_id = realUserId(st.user_id)
    const s = sessions.get(id)
    if (s) update(s, st)
    else begin(id, st)
  }
  broadcast('activity', activity())
}

/* ---------- websocket: makes state changes show up instantly instead of on the next poll ---------- */

let ws: WebSocket | null = null, retry = 1, nudge: NodeJS.Timeout | undefined, closing = false
const soon = (ms = 400) => { clearTimeout(nudge); nudge = setTimeout(() => void poll(), ms) }

function connect() {
  if (closing || !cfg.plex_url || !cfg.plex_token) return
  const url = cfg.plex_url.replace(/^http/, 'ws').replace(/\/+$/, '') + '/:/websockets/notifications'
  const sock = new WebSocket(url, { headers: plexHeaders(), rejectUnauthorized: cfg.plex_verify_tls, handshakeTimeout: 10_000 })
  ws = sock
  let alive = true
  const beat = setInterval(() => { if (!alive) return sock.terminate(); alive = false; sock.ping() }, 30_000)
  sock.on('pong', () => { alive = true })
  sock.on('open', () => { server.socket = true; retry = 1; log.info('Live event socket connected'); soon(50) })
  sock.on('message', data => {
    const n = json<any>(data.toString(), {}).NotificationContainer
    if (!n) return
    if (n.type === 'playing') {
      let known = true
      for (const p of n.PlaySessionStateNotification ?? []) {
        const s = sessions.get(`${p.sessionKey}:${int(p.ratingKey)}`)
        if (!s) { known = false; continue }
        if (p.state === 'stopped') { s.missing = 1; known = false }
        else if (p.state !== s.stream.state) known = false
        else { s.stream.view_offset = int(p.viewOffset, s.stream.view_offset); s.last_seen = now() }
      }
      if (!known) soon()
    } else if (n.type === 'transcodeSession.start' || n.type === 'transcodeSession.end') soon()
    else if (n.type === 'timeline' && (n.TimelineEntry ?? []).some((t: any) => int(t.state) === 5)) scheduleRecentSync()
  })
  sock.on('error', e => log.debug('Event socket:', e.message))
  sock.on('close', () => {
    clearInterval(beat)
    if (server.socket) log.warn('Live event socket closed, falling back to polling')
    server.socket = false
    if (ws === sock && !closing) { ws = null; setTimeout(connect, Math.min(60, 2 ** retry++) * 1000).unref() }
  })
}

let timer: NodeJS.Timeout | undefined
export function startMonitor() {
  closing = false
  if (!sessions.size) for (const r of all('SELECT data FROM live_sessions')) {
    const s = json<LiveSession | null>(r.data, null)
    // Carry on with anything that was playing before a restart; if it ended meanwhile the next polls close it.
    if (s) sessions.set(s.id, { ...s, missing: 0 })
  }
  clearInterval(timer)
  timer = setInterval(() => void poll(), Math.max(3, cfg.poll_interval) * 1000)
  if (!ws) connect()
  void poll()
}
export function stopMonitor() {
  closing = true
  clearInterval(timer); clearTimeout(nudge)
  ws?.terminate(); ws = null
  server.socket = false
  for (const s of sessions.values()) persist(s)
}
export function restartMonitor() {
  stopMonitor()
  Object.assign(server, { up: false, since: now(), error: '' })
  startMonitor()
}

export async function terminate(sessionKey: string, reason: string) {
  const s = [...sessions.values()].find(x => x.stream.session_key === sessionKey || x.stream.session_id === sessionKey)
  if (!s) return false
  await pms('/status/sessions/terminate', { sessionId: s.stream.session_id, reason })
  soon(800)
  return true
}
