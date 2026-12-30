import { useCallback, useEffect, useRef, useState } from 'preact/hooks'

export type Any = Record<string, any>

/* ---------- server ---------- */

export class ApiError extends Error { status: number; constructor(m: string, s: number) { super(m); this.status = s } }
export async function api<T = any>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response
  try {
    r = await fetch(`/api${path}`, { method, headers: { 'X-Requested-With': '8bitrate', ...(body !== undefined && { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) })
  } catch { throw new ApiError('8-Bitrate is not answering. Is the container running?', 0) }
  const data = await r.json().catch(() => null)
  if (r.status === 401 && !['/login', '/state', '/password'].includes(path)) { location.reload(); return new Promise(() => {}) }
  if (!r.ok) throw new ApiError(data?.error ?? `The server answered with an error (${r.status})`, r.status)
  return data
}
export const qs = (o: Any) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v)); const s = p.toString(); return s ? `?${s}` : '' }

export function useApi<T = any>(path: string | null): { data: T | null; error: string; loading: boolean; reload: () => void } {
  const [state, set] = useState<{ path: string | null; data: T | null; error: string }>({ path: null, data: null, error: '' })
  const [n, bump] = useState(0)
  useEffect(() => {
    if (!path) return
    let live = true
    api<T>(path).then(data => live && set({ path, data, error: '' }), e => live && set({ path, data: null, error: e.message }))
    return () => { live = false }
  }, [path, n])
  // Keep showing the old data while a new range loads, so the page does not jump.
  return { data: state.data, error: state.path === path ? state.error : '', loading: !!path && state.path !== path, reload: useCallback(() => bump(x => x + 1), []) }
}

/* ---------- live events ---------- */

type Listener = (data: any) => void
const listeners = new Map<string, Set<Listener>>()
let last: Any = {}
let source: EventSource | null = null
const dispatch = (type: string, data: any) => { last[type] = data; listeners.get(type)?.forEach(f => f(data)) }
export function connect() {
  source?.close()
  source = new EventSource('/api/events')
  source.onopen = () => dispatch('link', true)
  source.onmessage = e => { const m = JSON.parse(e.data); dispatch(m.type, m.data) }
  source.onerror = () => dispatch('link', false)
}
export function useEvent(type: string, fn: Listener) {
  const ref = useRef(fn); ref.current = fn
  useEffect(() => {
    const f: Listener = d => ref.current(d), set = listeners.get(type) ?? new Set()
    set.add(f); listeners.set(type, set)
    return () => { set.delete(f) }
  }, [type])
}
export function useLast<T = any>(type: string): T | null {
  const [v, set] = useState<T | null>(last[type] ?? null)
  useEvent(type, set)
  return v
}

/* ---------- routing ---------- */

const navs = new Set<() => void>()
export function go(path: string, replace = false) {
  history[replace ? 'replaceState' : 'pushState'](null, '', path)
  navs.forEach(f => f())
  if (!replace) scrollTo(0, 0)
}
addEventListener('popstate', () => navs.forEach(f => f()))
export function useLocation() {
  const read = () => ({ path: location.pathname, query: Object.fromEntries(new URLSearchParams(location.search)) as Record<string, string> })
  const [v, set] = useState(read)
  useEffect(() => { const f = () => set(read()); navs.add(f); return () => { navs.delete(f) } }, [])
  return v
}
addEventListener('click', e => {
  const a = (e.target as Element).closest?.('a')
  if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target || a.hasAttribute('download') || a.origin !== location.origin || /^\/(api|newsletter)\//.test(a.pathname)) return
  e.preventDefault()
  go(a.pathname + a.search)
})

/* ---------- settings the whole interface needs ---------- */

export const ui = { clock24: false, pixelPosters: true }

/* ---------- words and numbers ---------- */

export const plural = (n: number, w: string, many = `${w}s`) => `${n.toLocaleString()} ${n === 1 ? w : many}`
export function duration(s: number, long = false) {
  s = Math.max(0, Math.round(s))
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60)
  if (long && d) return `${d}d ${h}h`
  const H = Math.floor(s / 3600)
  return H ? `${H.toLocaleString()}h ${m}m` : m ? `${m}m` : `${s}s`
}
export const hours = (s: number) => (s >= 36000 ? `${Math.round(s / 3600).toLocaleString()}h` : duration(s))
export function clock(ms: number) { const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}` }
export const time = (t: number) => new Date(t * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: !ui.clock24 })
export const date = (t: number) => { const d = new Date(t * 1000); return d.toLocaleDateString([], { month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) }) }
export const dateTime = (t: number) => `${date(t)}, ${time(t)}`
export function ago(t: number | null | undefined) {
  if (!t) return 'never'
  const s = Date.now() / 1000 - t
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return plural(Math.floor(s / 3600), 'hour') + ' ago'
  if (s < 86400 * 14) return s < 86400 * 2 ? 'yesterday' : `${Math.floor(s / 86400)} days ago`
  return date(t)
}
export const mbps = (k: number) => (k >= 1000 ? `${(k / 1000).toFixed(k >= 100000 ? 0 : 1)} Mbps` : `${k || 0} kbps`)
export const bytes = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`)
export const DECISION: Record<string, string> = { 'direct play': 'Direct play', copy: 'Direct stream', transcode: 'Transcode' }
export const res = (r?: string | null) => (!r ? '' : /^\d+$/.test(r) ? `${r}p` : r.toUpperCase())
export const channels = (n?: number | null) => ({ 1: 'mono', 2: 'stereo', 6: '5.1', 7: '6.1', 8: '7.1' } as Any)[n ?? 0] ?? (n ? `${n} ch` : '')
const CODECS: Any = { h264: 'H.264', hevc: 'HEVC', av1: 'AV1', mpeg2video: 'MPEG-2', eac3: 'EAC3', ac3: 'AC3', aac: 'AAC', dca: 'DTS', truehd: 'TrueHD', flac: 'FLAC', mp3: 'MP3', opus: 'Opus' }
export const codec = (c?: string | null) => (c ? CODECS[c.toLowerCase()] ?? c.toUpperCase() : '')
export const ep = (x: Any) => (x.media_type === 'episode' && x.media_index != null ? `S${String(x.parent_media_index ?? 0).padStart(2, '0')}E${String(x.media_index).padStart(2, '0')}` : '')
export const typeIcon = (x: Any) => (x.live ? 'live' : x.media_type === 'movie' ? 'film' : x.media_type === 'track' || x.media_type === 'album' ? 'music' : 'tv')
/** The two lines everything is described by: what it belongs to, and which part of it. */
export function titles(x: Any): [string, string] {
  if (x.media_type === 'episode') return [x.grandparent_title ?? x.title, [ep(x), x.title].filter(Boolean).join(' · ')]
  if (x.media_type === 'track') return [x.title, [x.grandparent_title, x.parent_title].filter(Boolean).join(' · ')]
  if (x.media_type === 'album') return [x.title, x.parent_title ?? '']
  return [x.title ?? x.full_title ?? 'Unknown', x.year ? String(x.year) : '']
}
