import { cfg, UserError } from '../core.ts'
import { get, json, now, upsert } from '../db.ts'
import { plexHeaders } from './pms.ts'

const TV = process.env.PLEX_TV_URL ?? 'https://plex.tv'

async function tv(path: string, o: { token?: string; method?: string } = {}) {
  const r = await fetch(TV + path, { method: o.method ?? 'GET', headers: plexHeaders(o.token ?? cfg.plex_token), signal: AbortSignal.timeout(15_000) })
    .catch(e => { throw new UserError(`plex.tv is unreachable: ${e.cause?.code ?? e.message}`, 502) })
  if (!r.ok) throw new UserError(`plex.tv answered with HTTP ${r.status}`, 502)
  return r.text()
}

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = (s: string) => s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (m, hex, dec, name) =>
  hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(+dec) : entities[name] ?? m)
/** plex.tv still serves some endpoints as attribute-only XML. This reads every `<tag a="b">` of one kind. */
export function xmlTags(xml: string, tag: string): Record<string, string>[] {
  return [...xml.matchAll(new RegExp(`<${tag}\\s([^>]*?)/?>`, 'g'))].map(m =>
    Object.fromEntries([...m[1]!.matchAll(/([\w:]+)="([^"]*)"/g)].map(a => [a[1]!, decode(a[2]!)])))
}

export async function createPin() {
  const pin = JSON.parse(await tv('/api/v2/pins?strong=true', { method: 'POST', token: '' }))
  const q = new URLSearchParams({ clientID: cfg.client_id, code: pin.code, 'context[device][product]': '8-Bitrate' })
  return { id: Number(pin.id), url: `https://app.plex.tv/auth#?${q}` }
}
export async function checkPin(id: number): Promise<string | null> {
  return JSON.parse(await tv(`/api/v2/pins/${id}`, { token: '' })).authToken || null
}

export async function servers(token: string) {
  const list: any[] = JSON.parse(await tv('/api/v2/resources?includeHttps=1&includeRelay=0', { token }))
  return list.filter(d => String(d.provides).split(',').includes('server')).map(d => ({
    name: String(d.name), owned: !!d.owned, machine_id: String(d.clientIdentifier), version: String(d.productVersion ?? ''),
    connections: (d.connections ?? []).flatMap((c: any) => [
      ...(c.local ? [{ uri: `http://${c.address}:${c.port}`, local: true }] : []),
      { uri: String(c.uri), local: !!c.local },
    ]).filter((c: any, i: number, a: any[]) => a.findIndex(x => x.uri === c.uri) === i),
  }))
}

export async function account(token = cfg.plex_token) {
  const u = JSON.parse(await tv('/api/v2/user', { token }))
  return { user_id: Number(u.id), username: String(u.username || u.title), friendly_name: String(u.friendlyName || u.title || u.username), email: String(u.email ?? ''), thumb: String(u.thumb ?? '') }
}

export async function friends() {
  return xmlTags(await tv('/api/users'), 'User').filter(u => u.id).map(u => ({
    user_id: Number(u.id), username: u.username || u.title || `user${u.id}`, friendly_name: u.title || u.username || '',
    email: u.email ?? '', thumb: u.thumb ?? '', is_home: Number(u.home === '1'), is_restricted: Number(u.restricted === '1'),
  }))
}

export interface Geo { city?: string; region?: string; country?: string; code?: string; lat?: number; lon?: number; local?: boolean }
const PRIVATE = /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1$|f[cd]|fe80)/i
export async function geo(ip: string): Promise<Geo> {
  if (!ip || PRIVATE.test(ip.replace(/^::ffff:/, ''))) return { local: true }
  const hit = get('SELECT data, fetched FROM geo WHERE ip=?', ip)
  if (hit && now() - hit.fetched < 30 * 86400) return json(hit.data, {})
  if (!cfg.geo_lookup || !cfg.plex_token) return {}
  const body = await tv(`/api/v2/geoip?ip_address=${encodeURIComponent(ip)}`)
  const a: any = body.trim().startsWith('{') ? JSON.parse(body) : xmlTags(body, 'location')[0] ?? {}
  const [lat, lon] = String(a.coordinates ?? '').split(',').map(Number)
  const data: Geo = { city: a.city, region: a.subdivisions, country: a.country, code: a.code, ...(Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : {}) }
  upsert('geo', 'ip', { ip, data: JSON.stringify(data), fetched: now() })
  return data
}
