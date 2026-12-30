/** A pretend Plex server (and a pretend plex.tv) for the demo and the tests. */
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { WebSocketServer } from 'ws'
import { poster } from './art.ts'
import { buildCatalog, ipFor, PLAYERS, SECTIONS, USERS, type Catalog, type Item } from './catalog.ts'

export const TOKEN = 'demo-token-not-a-secret'
export const MACHINE = 'demo0000machine0000identifier000'

export interface FakeSession { key: string; user: (typeof USERS)[number]; item: Item; player: (typeof PLAYERS)[number]; state: 'playing' | 'paused' | 'buffering'; offset: number; since: number; mode: 'direct play' | 'copy' | 'transcode' }

const thumb = (i: Item) => `/library/metadata/${i.ratingKey}/thumb/1`
const tag = (l: string[]) => l.map(t => ({ tag: t }))
export function meta(i: Item, full = false): any {
  const p = i.parent, g = p?.parent, vid = i.type === 'movie' || i.type === 'episode', sec = SECTIONS.find(s => s.key === i.section)!
  const height = i.res === '4k' ? 2160 : +i.res
  return {
    ratingKey: String(i.ratingKey), key: `/library/metadata/${i.ratingKey}`, guid: `plex://${i.type}/demo${i.ratingKey}`, type: i.type, title: i.title, summary: i.summary, year: i.year, thumb: thumb(i.type === 'episode' || i.type === 'track' ? i.parent! : i), art: `/library/metadata/${(g ?? p ?? i).ratingKey}/art/1`,
    index: i.index, duration: i.duration || undefined, addedAt: i.addedAt, contentRating: vid || i.type === 'show' ? i.content : undefined, audienceRating: i.type !== 'track' ? i.rating : undefined, Genre: tag(i.genres), studio: 'Example Pictures',
    ...(p && { parentRatingKey: String(p.ratingKey), parentTitle: p.title, parentIndex: p.index, parentThumb: thumb(p) }), ...(g && { grandparentRatingKey: String(g.ratingKey), grandparentTitle: g.title, grandparentThumb: thumb(g) }),
    librarySectionID: i.section, librarySectionTitle: sec.title, leafCount: i.children.length ? i.children.reduce((n, c) => n + (c.children.length || 1), 0) : undefined,
    ...(full && (vid || i.type === 'track') && {
      Director: vid ? tag(['Ada Example']) : undefined, Role: vid ? tag(['Robin Sample', 'Casey Placeholder', 'Noor Fictional']) : undefined, Marker: i.type === 'episode' ? [{ type: 'credits', startTimeOffset: Math.floor(i.duration * 0.93), endTimeOffset: i.duration, final: true }] : undefined,
      Media: [{ id: i.ratingKey * 10, container: vid ? 'mkv' : 'flac', bitrate: i.bitrate, videoCodec: vid ? i.vcodec : undefined, videoResolution: vid ? i.res : undefined, width: vid ? Math.round(height * 16 / 9) : undefined, height: vid ? height : undefined, audioCodec: i.acodec, audioChannels: i.channels,
        Part: [{ id: i.ratingKey * 10 + 1, container: vid ? 'mkv' : 'flac', size: Math.round((i.duration / 1000) * i.bitrate * 125), file: vid ? `/media/${i.type === 'movie' ? `Movies/${i.title} (${i.year})/${i.title}.mkv` : `TV/${g!.title}/${p!.title}/${i.title}.mkv`}` : `/media/Music/${g!.title}/${p!.title}/${i.title}.flac`,
          Stream: [...(vid ? [{ id: i.ratingKey * 10 + 2, streamType: 1, codec: i.vcodec, bitDepth: i.hdr ? 10 : 8, height, colorTrc: i.hdr ? 'smpte2084' : 'bt709', selected: true, displayTitle: `${i.res === '4k' ? '4K' : `${i.res}p`}${i.hdr ? ' HDR10' : ''} (${i.vcodec.toUpperCase()})` }] : []), { id: i.ratingKey * 10 + 3, streamType: 2, codec: i.acodec, channels: i.channels, language: 'English', selected: true, displayTitle: `English (${i.acodec.toUpperCase()} ${i.channels === 6 ? '5.1' : 'Stereo'})` }] }] }],
    }),
  }
}

export function sessionMeta(s: FakeSession): any {
  const m = meta(s.item, true), media = m.Media[0], part = media.Part[0], video = s.item.type !== 'track'
  const offset = Math.min(s.item.duration - 1000, s.offset + (s.state === 'playing' ? Date.now() - s.since : 0))
  const t = s.mode === 'transcode', out = t && video ? { videoResolution: '720', height: 720, bitrate: 4000, videoCodec: 'h264' } : {}
  delete m.Genre; delete m.Director; delete m.Role
  return {
    ...m, sessionKey: s.key, viewOffset: Math.max(0, Math.floor(offset)),
    Media: [{ ...media, ...out, selected: true, Part: [{ ...part, selected: true, decision: t ? 'transcode' : 'directplay', Stream: part.Stream.map((x: any) => ({ ...x, ...(t && x.streamType === 1 ? { codec: 'h264', height: 720, colorTrc: 'bt709' } : {}), decision: t ? 'transcode' : s.mode === 'copy' ? 'copy' : undefined })) }] }],
    User: { id: s.user.id === USERS[0].id ? '1' : String(s.user.id), title: s.user.name, thumb: '' },
    Player: { title: s.player.title, platform: s.player.platform, product: s.player.product, machineIdentifier: `${s.player.machine}-${s.user.id}`, version: s.player.version, platformVersion: s.player.version, state: s.state, address: ipFor(s.user.id, !!s.player.local), remotePublicAddress: s.player.local ? undefined : ipFor(s.user.id, false), local: !!s.player.local, secure: true, relayed: false, device: s.player.platform },
    Session: { id: `sess-${s.key}`, bandwidth: Math.round((t && video ? 4000 : s.item.bitrate) * 1.1), location: s.player.local ? 'lan' : 'wan' },
    ...(s.mode !== 'direct play' && { TranscodeSession: { key: `/transcode/sessions/${s.key}`, progress: Math.min(100, (offset / s.item.duration) * 100 + 12), speed: 3.4, throttled: true, videoDecision: video ? (t ? 'transcode' : 'copy') : undefined, audioDecision: 'transcode' === s.mode ? 'transcode' : 'copy', container: 'mkv', videoCodec: 'h264', audioCodec: 'aac', audioChannels: 2, protocol: 'hls', transcodeHwDecoding: t ? 'vaapi' : undefined, transcodeHwEncoding: t ? 'vaapi' : undefined } }),
  }
}

export async function startFakePlex(port = 0, catalog: Catalog = buildCatalog()) {
  const sessions: FakeSession[] = [], requests: string[] = [], state = { down: false, terminated: [] as { id: string; reason: string }[] }
  const leaves = (type: Item['type'], sec: number) => [...catalog.items.values()].filter(i => i.type === type && i.section === sec)
  const NUM: Record<string, Item['type']> = { 1: 'movie', 2: 'show', 3: 'season', 4: 'episode', 8: 'artist', 9: 'album', 10: 'track' }
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url!, 'http://x'), p = u.pathname, q = u.searchParams
    requests.push(p)
    const send = (o: any, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)) }
    const mc = (o: any) => send({ MediaContainer: o })
    const xml = (s: string) => { res.writeHead(200, { 'Content-Type': 'application/xml' }); res.end(s) }
    if (state.down) return void req.socket.destroy()
    // plex.tv side
    if (p === '/api/v2/pins') return send({ id: 777, code: 'demo-code' })
    if (p === '/api/v2/pins/777') return send({ id: 777, authToken: TOKEN })
    if (req.headers['x-plex-token'] !== TOKEN) return send({ error: 'unauthorized' }, 401)
    if (p === '/api/v2/user') return send({ id: USERS[0].id, username: USERS[0].name, title: USERS[0].title, email: USERS[0].email, thumb: '' })
    if (p === '/api/users') return xml(`<MediaContainer>${USERS.slice(1).map(x => `<User id="${x.id}" title="${x.title.replace('&', '&amp;')}" username="${x.name}" email="${x.email}" home="${x.home}" restricted="0" thumb=""><Server id="1" name="Demo"/></User>`).join('')}</MediaContainer>`)
    if (p === '/api/v2/geoip') return xml('<location code="NL" country="Netherlands" city="Utrecht" subdivisions="Utrecht" coordinates="52.09, 5.12"/>')
    if (p === '/api/v2/resources') return send([{ name: 'Pixel Palace', provides: 'server', owned: true, clientIdentifier: MACHINE, productVersion: '1.42.0', connections: [{ protocol: 'http', address: '127.0.0.1', port: (srv.address() as AddressInfo).port, uri: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, local: true }] }])
    // server side
    if (p === '/') return mc({ machineIdentifier: MACHINE, friendlyName: 'Pixel Palace', version: '1.42.0.9999', platform: 'Linux', myPlexSubscription: true })
    if (p === '/status/sessions') return mc({ size: sessions.length, Metadata: sessions.map(sessionMeta) })
    if (p === '/status/sessions/terminate') { state.terminated.push({ id: q.get('sessionId')!, reason: q.get('reason') ?? '' }); const i = sessions.findIndex(s => `sess-${s.key}` === q.get('sessionId')); if (i >= 0) sessions.splice(i, 1); return mc({}) }
    if (p === '/library/sections') return mc({ Directory: SECTIONS.map(s => ({ key: String(s.key), title: s.title, type: s.type, agent: 'tv.plex.agents.demo', thumb: `/:/resources/${s.type}.png`, art: `/:/resources/${s.type}-fanart.jpg` })) })
    let m = /^\/library\/sections\/(\d+)\/all$/.exec(p)
    if (m) {
      const all = leaves(NUM[q.get('type') ?? '1']!, +m[1]!).sort((a, b) => b.addedAt - a.addedAt), start = +(q.get('X-Plex-Container-Start') ?? 0), size = +(q.get('X-Plex-Container-Size') ?? 100)
      return mc({ totalSize: all.length, size: Math.min(size, all.length), Metadata: all.slice(start, start + size).map(i => meta(i)) })
    }
    m = /^\/library\/metadata\/(\d+)(\/children)?$/.exec(p)
    if (m) { const i = catalog.items.get(+m[1]!); return i ? mc({ Metadata: m[2] ? i.children.map(c => meta(c)) : [meta(i, true)] }) : send({}, 404) }
    if (p === '/photo/:/transcode') {
      const k = /metadata\/(\d+)/.exec(q.get('url') ?? ''), i = k && catalog.items.get(+k[1]!)
      if (!i) return send({}, 404)
      const root = i.type === 'season' ? i.parent! : i
      res.writeHead(200, { 'Content-Type': 'image/png' }); return void res.end(poster(i.ratingKey, root.title, i.type === 'album' || i.type === 'artist'))
    }
    send({}, 404)
  })
  const wss = new WebSocketServer({ server: srv, path: '/:/websockets/notifications' })
  await new Promise<void>(r => srv.listen(port, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
  const notify = (c: unknown) => wss.clients.forEach(w => w.send(JSON.stringify({ NotificationContainer: c })))
  const playing = (s: FakeSession, st: string = s.state) => notify({ type: 'playing', size: 1, PlaySessionStateNotification: [{ sessionKey: s.key, ratingKey: String(s.item.ratingKey), viewOffset: Math.floor(s.offset), state: st }] })
  return {
    url, catalog, sessions, requests, state, notify, playing,
    stop: () => new Promise<void>(r => { wss.clients.forEach(w => w.terminate()); wss.close(); srv.closeAllConnections(); srv.close(() => r()) }),
  }
}
export type FakePlex = Awaited<ReturnType<typeof startFakePlex>>
