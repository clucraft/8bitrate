import http from 'node:http'
import https from 'node:https'
import { cfg, UserError } from '../core.ts'
import { VERSION } from '../env.ts'

export const plexHeaders = (token = cfg.plex_token) => ({
  Accept: 'application/json',
  'X-Plex-Product': '8-Bitrate',
  'X-Plex-Version': VERSION,
  'X-Plex-Client-Identifier': cfg.client_id,
  'X-Plex-Platform': 'Docker',
  'X-Plex-Device': 'Server',
  'X-Plex-Device-Name': '8-Bitrate',
  ...(token ? { 'X-Plex-Token': token } : {}),
})

const agents = {
  http: new http.Agent({ keepAlive: true, maxSockets: 12 }),
  https: new https.Agent({ keepAlive: true, maxSockets: 12 }),
  insecure: new https.Agent({ keepAlive: true, maxSockets: 12, rejectUnauthorized: false }),
}

export interface PmsOptions { url?: string; token?: string; verify?: boolean; headers?: Record<string, string>; timeout?: number; method?: string }

/** Raw request to the Plex server. The token only ever travels in a header, never in a URL. */
export function pmsRaw(path: string, query: Record<string, string | number | undefined> = {}, o: PmsOptions = {}) {
  const base = (o.url ?? cfg.plex_url).replace(/\/+$/, '')
  if (!base) return Promise.reject(new UserError('No Plex server is configured yet'))
  const url = new URL(base + path)
  for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, String(v))
  const tls = url.protocol === 'https:'
  const verify = o.verify ?? cfg.plex_verify_tls
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    const req = (tls ? https : http).request(url, {
      method: o.method ?? 'GET',
      headers: { ...plexHeaders(o.token ?? cfg.plex_token), ...o.headers },
      agent: tls ? (verify ? agents.https : agents.insecure) : agents.http,
    }, res => {
      const chunks: Buffer[] = []
      res.on('data', c => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }))
      res.on('error', reject)
    })
    const ms = o.timeout ?? 15_000
    req.setTimeout(ms, () => req.destroy(new Error(`Plex did not answer within ${ms / 1000}s`)))
    req.on('error', reject)
    req.end()
  })
}

export async function pms(path: string, query: Record<string, string | number | undefined> = {}, o: PmsOptions = {}): Promise<any> {
  const r = await pmsRaw(path, query, o)
  if (r.status === 401) throw new UserError('Plex rejected the token (401). Sign in with Plex again in Settings.', 502)
  if (r.status === 404) throw new UserError('Plex has no such item (404)', 404)
  if (r.status >= 400) throw new UserError(`Plex answered with HTTP ${r.status}`, 502)
  if (!r.body.length) return {}
  try {
    return JSON.parse(r.body.toString('utf8')).MediaContainer ?? {}
  } catch {
    throw new UserError('That address answered, but not like a Plex server does', 502)
  }
}

export async function testServer(url: string, token: string, verify: boolean) {
  try {
    const root = await pms('/', {}, { url, token, verify, timeout: 8000 })
    if (!root.machineIdentifier) throw new UserError('That address answered, but not like a Plex server does', 502)
    return {
      plex_machine_id: String(root.machineIdentifier),
      plex_name: String(root.friendlyName ?? 'Plex'),
      plex_version: String(root.version ?? ''),
      plex_platform: String(root.platform ?? ''),
      plex_pass: !!root.myPlexSubscription,
    }
  } catch (e: any) {
    if (e instanceof UserError) throw e
    const why: Record<string, string> = {
      ECONNREFUSED: 'nothing is listening on that port', ENOTFOUND: 'that hostname does not resolve', EHOSTUNREACH: 'that host is unreachable',
      DEPTH_ZERO_SELF_SIGNED_CERT: 'its certificate is self-signed. Turn off certificate checking or use http',
      ERR_TLS_CERT_ALTNAME_INVALID: 'its certificate is for a different name. Use the plex.direct address, turn off certificate checking, or use http',
    }
    throw new UserError(`Could not reach Plex: ${why[e.code] ?? e.message}`, 502)
  }
}

export const itemUrl = (ratingKey: number | string) =>
  `https://app.plex.tv/desktop/#!/server/${cfg.plex_machine_id}/details?key=${encodeURIComponent(`/library/metadata/${ratingKey}`)}`
