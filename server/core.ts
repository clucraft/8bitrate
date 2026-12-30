import { EventEmitter } from 'node:events'
import { randomBytes, randomUUID } from 'node:crypto'
import { all, json, run, upsert } from './db.ts'

/* ---------- settings ---------- */

export interface Smtp { host: string; port: number; user: string; pass: string; security: 'ssl' | 'starttls' | 'none'; from: string; from_name: string; reply_to: string }

export const DEFAULTS = {
  setup_done: false,
  admin_user: '',
  admin_hash: '',
  client_id: '',
  api_key: '',
  api_enabled: true,
  plex_url: '',
  plex_token: '',
  plex_verify_tls: true,
  plex_machine_id: '',
  plex_name: '',
  plex_version: '',
  plex_platform: '',
  plex_pass: false,
  plex_admin_id: 0,
  public_url: '',
  poll_interval: 10,
  min_play_seconds: 120,
  movie_pct: 85,
  tv_pct: 85,
  music_pct: 85,
  buffer_warnings: 3,
  concurrent_threshold: 2,
  recent_delay: 300,
  geo_lookup: true,
  trust_proxy: false,
  smtp: { host: '', port: 587, user: '', pass: '', security: 'starttls', from: '', from_name: '8-Bitrate', reply_to: '' } as Smtp,
  newsletter_public: false,
  backup_keep: 7,
  fx_scanlines: false,
  fx_pixel_posters: true,
  clock24: false,
  last_import: null as null | { ts: number; imported: number; skipped: number },
}
export type Settings = typeof DEFAULTS
const SECRET_KEYS = ['admin_hash', 'plex_token', 'api_key'] as const

const store: Settings = structuredClone(DEFAULTS)
for (const r of all('SELECT key, value FROM settings')) if (r.key in store) (store as any)[r.key] = json(r.value, (DEFAULTS as any)[r.key])

export const cfg: Readonly<Settings> = store
export function setSettings(p: Partial<Settings>) {
  for (const [k, v] of Object.entries(p)) {
    if (!(k in DEFAULTS) || v === undefined) continue
    ;(store as any)[k] = v
    upsert('settings', 'key', { key: k, value: JSON.stringify(v) })
  }
}
if (!cfg.client_id) setSettings({ client_id: randomUUID() })
if (!cfg.api_key) setSettings({ api_key: randomBytes(16).toString('hex') })

/** Settings as the browser may see them: secrets are replaced by a "is it set" flag. */
export function publicSettings() {
  const { smtp, ...rest } = store
  const out: any = { ...rest, smtp: { ...smtp, pass: '', pass_set: !!smtp.pass } }
  for (const k of SECRET_KEYS) { out[`${k}_set`] = !!store[k]; delete out[k] }
  return out
}

/* ---------- events ---------- */

export type EventName =
  | 'play' | 'stop' | 'pause' | 'resume' | 'watched' | 'change' | 'buffer' | 'concurrent' | 'new_device'
  | 'recently_added' | 'server_down' | 'server_up' | 'achievement'
export const bus = new EventEmitter()
bus.setMaxListeners(200)
/** Push something to every open browser tab. */
export const broadcast = (type: string, data: unknown = null) => bus.emit('sse', { type, data })
export const fire = (event: EventName, data: Record<string, any>) => bus.emit('event', event, data)

/* ---------- log ---------- */

export interface LogLine { ts: number; level: 'debug' | 'info' | 'warn' | 'error'; msg: string }
export const logLines: LogLine[] = []

function redact(s: string) {
  for (const secret of [store.plex_token, store.api_key, store.smtp.pass]) if (secret && secret.length > 5) s = s.replaceAll(secret, '•••')
  return s.replace(/(X-Plex-Token|apikey|token)=[^&\s"]+/gi, '$1=•••')
}
function write(level: LogLine['level'], parts: unknown[]) {
  const msg = redact(parts.map(p => (p instanceof Error ? p.message : typeof p === 'string' ? p : JSON.stringify(p))).join(' '))
  const line = { ts: Date.now(), level, msg }
  if (level === 'debug' && !process.env.DEBUG) return
  logLines.push(line)
  if (logLines.length > 1000) logLines.splice(0, 200)
  if (process.env.NODE_ENV !== 'test') console[level === 'debug' ? 'log' : level](`${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${msg}`)
}
export const log = {
  debug: (...p: unknown[]) => write('debug', p),
  info: (...p: unknown[]) => write('info', p),
  warn: (...p: unknown[]) => write('warn', p),
  error: (...p: unknown[]) => write('error', p),
}

export class UserError extends Error {
  status: 400 | 401 | 403 | 404 | 409 | 429 | 502
  constructor(message: string, status: UserError['status'] = 400) { super(message); this.status = status }
}
export { run }
