import { randomBytes } from 'node:crypto'
import { createWriteStream, readFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { getConnInfo } from '@hono/node-server/conninfo'
import { Hono, type Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { streamSSE } from 'hono/streaming'
import { ACHIEVEMENTS, scoreboard } from '../achievements.ts'
import { closeSession, login, openSession, setAdmin, validSession } from '../auth.ts'
import { backup, backupPath, backups } from '../backup.ts'
import { bus, cfg, DEFAULTS, log, logLines, publicSettings, setSettings, UserError, type EventName, type Settings } from '../core.ts'
import { parseCron } from '../cron.ts'
import { all, get, insert, int, json, now, patch, run, type Row } from '../db.ts'
import { VERSION } from '../env.ts'
import { deleteHistory, historyRow, queryHistory, recomputeWatched, type HistoryFilter } from '../history.ts'
import { clearImages, image, imageType } from '../images.ts'
import { detect, inspect, mountedConnection, progress, runImport, UPLOAD_PATH, type Source } from '../importer.ts'
import { syncAll } from '../library.ts'
import { mailer, mailError } from '../mail.ts'
import { activity, restartMonitor, terminate } from '../monitor.ts'
import { NEWSLETTER_DEFAULTS, type NewsletterConfig } from '../newsletter/build.ts'
import { isEmail, newsletter, newsletters, preview, readArchive, recipients, send } from '../newsletter/send.ts'
import { AGENTS, deliver, EVENTS, FIELDS, hydrateNotifier, type Notifier } from '../notify.ts'
import { itemUrl, pms, testServer } from '../plex/pms.ts'
import { checkPin, createPin, geo, servers } from '../plex/tv.ts'
import { addresses, graph, homeStats, librariesTable, players, search, usersTable, viewers, watchTimes, type GraphName } from '../stats.ts'

const COOKIE = 'bitrate_session'
const secure = (c: Context) => new URL(c.req.url).protocol === 'https:' || (cfg.trust_proxy && c.req.header('x-forwarded-proto') === 'https')
const ip = (c: Context) => (cfg.trust_proxy && c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim()) || getConnInfo(c).remote.address || '?'
/** The owner's own browser comes through a proxy, but its headers are ignored: everybody shares one address for the login limit. */
let proxied = false
const noteProxy = (c: Context) => { proxied = !cfg.trust_proxy && !!c.req.header('x-forwarded-for') }
const settingsView = () => ({ ...publicSettings(), proxy_hint: proxied && !cfg.trust_proxy })
const origin = (u: string) => { try { return new URL(u).origin } catch { return '' } }
const body = async <T = Row>(c: Context): Promise<T> => { try { return (await c.req.json()) as T } catch { throw new UserError('Expected a JSON body') } }
const id = (c: Context, k = 'id') => { const n = int(c.req.param(k), -1); if (n < 0) throw new UserError('Bad id'); return n }

function filter(q: Record<string, string | undefined>): HistoryFilter {
  const date = (v?: string, add = 0) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(v ?? ''); return m ? Math.floor(new Date(+m[1]!, +m[2]! - 1, +m[3]! + add).getTime() / 1000) : undefined }
  const f: HistoryFilter = {}
  for (const k of ['user_id', 'section_id', 'media_type', 'decision', 'rating_key', 'any_key', 'platform', 'search', 'ref_id', 'watched'] as const) if (q[k]) f[k] = q[k]
  return { ...f, after: date(q.from), before: date(q.to, 1) }
}

/** Plex tokens obtained during sign-in stay on the server; the browser only ever holds this handle. */
const pending = new Map<string, { token: string; at: number }>()

export function apiRoutes(app: Hono) {
  const api = new Hono()

  /* ---------- gate ---------- */
  api.use('*', async (c, next) => {
    // A custom header can't be sent cross-site without a CORS preflight, which we never grant.
    if (!['GET', 'HEAD'].includes(c.req.method) && c.req.header('x-requested-with') !== '8bitrate') return c.json({ error: 'Missing X-Requested-With header' }, 403)
    c.header('Cache-Control', 'no-store')
    const path = c.req.path.replace(/^\/api/, '')
    if (['/state', '/login', '/setup'].includes(path)) return next()
    if (!cfg.admin_hash) return c.json({ error: 'Set up an account first' }, 401)
    if (!validSession(getCookie(c, COOKIE))) return c.json({ error: 'Please log in' }, 401)
    noteProxy(c)
    return next()
  })
  const signIn = (c: Context) => setCookie(c, COOKIE, openSession(c.req.header('user-agent') ?? ''), { httpOnly: true, sameSite: 'Lax', secure: secure(c), path: '/', maxAge: 60 * 86400 })

  api.get('/state', c => {
    const authed = validSession(getCookie(c, COOKIE))
    if (authed) noteProxy(c)
    return c.json({ version: VERSION, needs_admin: !cfg.admin_hash, authed, needs_setup: authed && !cfg.setup_done, ...(authed && { settings: settingsView(), demo: !!process.env.BITRATE_DEMO }) })
  })
  api.post('/setup', async c => {
    if (cfg.admin_hash) throw new UserError('An account already exists', 409)
    const b = await body(c)
    await setAdmin(String(b.user ?? ''), String(b.password ?? ''), true)
    signIn(c)
    return c.json({ ok: true })
  })
  api.post('/login', async c => { const b = await body(c); await login(String(b.user ?? ''), String(b.password ?? ''), ip(c)); signIn(c); return c.json({ ok: true }) })
  api.post('/logout', c => { closeSession(getCookie(c, COOKIE)); deleteCookie(c, COOKIE, { path: '/' }); return c.json({ ok: true }) })
  api.post('/password', async c => {
    const b = await body(c)
    await login(cfg.admin_user, String(b.current ?? ''), ip(c))
    await setAdmin(String(b.user || cfg.admin_user), String(b.password ?? ''))
    signIn(c)
    return c.json({ ok: true })
  })

  /* ---------- live ---------- */
  api.get('/events', c => streamSSE(c, async stream => {
    const queue: string[] = []
    let wake = () => {}
    const on = (e: unknown) => { queue.push(JSON.stringify(e)); wake() }
    bus.on('sse', on)
    let open = true
    stream.onAbort(() => { open = false; wake() })
    on({ type: 'activity', data: activity() })
    try {
      while (open) {
        while (queue.length) await stream.writeSSE({ data: queue.shift()! })
        const timer = new Promise<void>(r => { const t = setTimeout(r, 25_000); wake = () => { clearTimeout(t); r() } })
        if (queue.length) continue
        await timer
        if (open && !queue.length) await stream.writeSSE({ event: 'ping', data: '' })
      }
    } finally { bus.off('sse', on) }
  }))
  api.get('/activity', c => c.json(activity()))
  api.post('/activity/:key/stop', async c => {
    if (!cfg.plex_pass) throw new UserError('Plex only allows this with an active Plex Pass on the server')
    const b = await body(c)
    if (!await terminate(c.req.param('key')!, String(b.reason ?? ''))) throw new UserError('That stream has already ended', 404)
    return c.json({ ok: true })
  })

  /* ---------- history and stats ---------- */
  api.get('/history', c => { const q = c.req.query(); return c.json(queryHistory(filter(q), { grouped: q.grouped !== '0', sort: q.sort, dir: q.dir, offset: int(q.offset), limit: int(q.limit, 25) })) })
  api.get('/history.csv', c => {
    const f = filter(c.req.query()), rows: Row[] = []
    f.before ??= now() + 1 // so a play that ends during the export can't shift the pages
    for (let page: Row[]; ; ) {
      page = queryHistory(f, { grouped: false, limit: 5000, offset: rows.length }).rows
      for (const r of page) rows.push(r)
      if (page.length < 5000) break
    }
    const cols = ['started', 'stopped', 'user', 'full_title', 'media_type', 'year', 'seconds', 'percent', 'decision', 'player', 'platform', 'ip', 'location']
    // Leading = + - @ would be run as a formula by spreadsheet apps.
    const cell = (v: any) => { const s = String(v ?? '').replace(/^([=+\-@\t])/, "'$1"); return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s }
    const csv = [cols.join(','), ...rows.map(r => cols.map(k => cell(k === 'started' || k === 'stopped' ? new Date(r[k] * 1000).toISOString() : r[k])).join(','))].join('\r\n')
    return c.body(csv, 200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="8bitrate-history.csv"' })
  })
  api.get('/history/:id', async c => {
    const r = historyRow(id(c)); if (!r) throw new UserError('No such entry', 404)
    return c.json({ ...r, extra: json(r.extra, {}), geo: r.ip ? await geo(r.ip).catch(() => ({})) : {} })
  })
  api.post('/history/delete', async c => c.json({ deleted: deleteHistory(((await body(c)).ids ?? []).map((x: any) => int(x)).slice(0, 5000)) }))
  api.get('/stats/home', c => { const q = c.req.query(); return c.json(homeStats({ days: int(q.days, 30), metric: q.metric === 'seconds' ? 'seconds' : 'plays', limit: Math.min(int(q.limit, 5), 50), ...filter(q) })) })
  api.get('/stats/graph/:name', c => {
    const q = c.req.query(), f = filter(q)
    delete f.after; delete f.before
    return c.json(graph(c.req.param('name') as GraphName, { days: int(q.days, 30), metric: q.metric === 'seconds' ? 'seconds' : 'plays', ...f }) ?? null)
  })
  api.get('/scoreboard', c => c.json({ players: scoreboard(), achievements: ACHIEVEMENTS }))
  api.get('/search', c => c.json(search((c.req.query('q') ?? '').slice(0, 100))))

  /* ---------- people ---------- */
  api.get('/users', c => c.json(usersTable()))
  api.get('/users/:id', c => {
    const u = get('SELECT * FROM users WHERE user_id=?', id(c)); if (!u) throw new UserError('No such user', 404)
    const f = { user_id: String(u.user_id) }
    const stats = homeStats({ days: 0, limit: 5, ...f })
    return c.json({ user: u, times: watchTimes(f), players: players(f), addresses: addresses(f), top: { movies: stats.top_movies, tv: stats.top_tv, music: stats.top_music }, score: scoreboard().find(x => x.user_id === u.user_id) ?? null, achievements: ACHIEVEMENTS })
  })
  api.put('/users/:id', async c => {
    const b = await body(c), v: Row = {}
    if ('friendly_name' in b) v.friendly_name = String(b.friendly_name).slice(0, 80)
    if ('email' in b) { if (b.email && !isEmail(b.email)) throw new UserError('That is not a valid email address')
      // From here on the address is the owner's choice, and the Plex refresh leaves it alone.
      if ((b.email || '') !== (get('SELECT email FROM users WHERE user_id=?', id(c))?.email || '')) { v.email = b.email || ''; v.email_custom = 1 }
    }
    for (const k of ['keep_history', 'do_notify']) if (k in b) v[k] = Number(!!b[k])
    if ('sprite' in b) v.sprite = int(b.sprite)
    patch('users', 'user_id', id(c), v)
    return c.json({ ok: true })
  })
  api.delete('/users/:id/history', c => c.json({ deleted: Number(run('DELETE FROM history WHERE user_id=?', id(c)).changes) }))
  api.get('/geo/:ip', async c => c.json(await geo(c.req.param('ip')!).catch(() => ({}))))

  /* ---------- libraries and items ---------- */
  api.get('/libraries', c => c.json(librariesTable()))
  api.get('/libraries/:id', c => {
    const l = get('SELECT * FROM libraries WHERE section_id=?', id(c)); if (!l) throw new UserError('No such library', 404)
    const f = { section_id: String(l.section_id) }, h = homeStats({ days: 0, limit: 10, ...f })
    return c.json({ library: l, times: watchTimes(f), viewers: viewers(f, 10), top: [...h.top_movies, ...h.top_tv, ...h.top_music].sort((a: any, b: any) => b.plays - a.plays).slice(0, 10), recent: all('SELECT * FROM recent WHERE section_id=? ORDER BY added_at DESC LIMIT 24', l.section_id) })
  })
  api.put('/libraries/:id', async c => { const b = await body(c), v: Row = {}; for (const k of ['keep_history', 'do_notify']) if (k in b) v[k] = Number(!!b[k]); patch('libraries', 'section_id', id(c), v); return c.json({ ok: true }) })
  api.get('/recent', c => {
    // One card per show or album artist, the way people think about "what's new".
    const rows = all(`SELECT r.*, l.name library_name, COUNT(*) items, MAX(added_at) added_at FROM recent r JOIN libraries l USING (section_id) WHERE (?1=0 OR section_id=?1) GROUP BY COALESCE(CASE media_type WHEN 'episode' THEN grandparent_rating_key END, rating_key) ORDER BY added_at DESC LIMIT ?2`, int(c.req.query('section_id')), Math.min(int(c.req.query('limit'), 24), 100))
    return c.json(rows)
  })
  api.get('/items/:id', async c => {
    const key = id(c), f = { any_key: String(key) }
    const [meta, kids] = await Promise.all([pms(`/library/metadata/${key}`).then(m => m.Metadata?.[0] ?? null).catch(() => null), pms(`/library/metadata/${key}/children`).then(m => m.Metadata ?? []).catch(() => [])])
    // When Plex no longer has the item, its history still knows what it was.
    const h = get('SELECT * FROM history WHERE rating_key=?1 OR parent_rating_key=?1 OR grandparent_rating_key=?1 ORDER BY started DESC LIMIT 1', key)
    if (!meta && !h) throw new UserError('No such item', 404)
    const lvl = !h ? '' : h.rating_key === key ? '' : h.parent_rating_key === key ? 'parent_' : 'grandparent_'
    const m = meta?.Media?.[0]
    const tag = (a: any, n = 8) => (a ?? []).slice(0, n).map((t: any) => t.tag)
    const item = meta ? {
      rating_key: key, type: meta.type, title: meta.title, parent_title: meta.parentTitle, grandparent_title: meta.grandparentTitle, parent_key: int(meta.parentRatingKey) || null, grandparent_key: int(meta.grandparentRatingKey) || null, index: meta.index, parent_index: meta.parentIndex,
      year: meta.year, summary: meta.summary, tagline: meta.tagline, content_rating: meta.contentRating, rating: Number(meta.audienceRating ?? meta.rating) || null, duration: int(meta.duration), thumb: meta.thumb ?? meta.parentThumb, art: meta.art, studio: meta.studio, added_at: int(meta.addedAt), section_id: int(meta.librarySectionID), library: meta.librarySectionTitle,
      genres: tag(meta.Genre), directors: tag(meta.Director, 3), actors: tag(meta.Role), url: itemUrl(key), missing: false, leaves: int(meta.leafCount) || null,
      file: m ? { container: m.container, bitrate: m.bitrate, resolution: m.videoResolution, video: m.videoCodec, audio: m.audioCodec, channels: m.audioChannels, size: int(m.Part?.[0]?.size), path: m.Part?.[0]?.file } : null,
    } : { rating_key: key, type: lvl === 'grandparent_' ? (h!.media_type === 'track' ? 'artist' : 'show') : lvl === 'parent_' ? (h!.media_type === 'track' ? 'album' : 'season') : h!.media_type, title: h![`${lvl}title`], year: h!.year, thumb: h![`${lvl}thumb`], art: h!.art, genres: String(h!.genres ?? '').split(';').filter(Boolean), directors: [], actors: String(h!.actors ?? '').split(';').filter(Boolean).slice(0, 8), content_rating: h!.content_rating, section_id: h!.section_id, missing: true, file: null }
    const children = (kids as any[]).filter(k => k.ratingKey).map(k => ({ rating_key: int(k.ratingKey), title: k.title, index: k.index, thumb: k.thumb ?? meta?.thumb, type: k.type, year: k.year, leaves: k.leafCount, duration: int(k.duration) }))
    const plays = children.length ? new Map(all(`SELECT k, COUNT(DISTINCT ref_id) n FROM (SELECT rating_key k, ref_id FROM history WHERE parent_rating_key=?1 UNION ALL SELECT parent_rating_key, ref_id FROM history WHERE grandparent_rating_key=?1) GROUP BY k`, key).map(r => [r.k, r.n])) : new Map()
    return c.json({ item, children: children.map(k => ({ ...k, plays: plays.get(k.rating_key) ?? 0 })), times: watchTimes(f), viewers: viewers(f, 12) })
  })
  app.get('/img', async c => {
    if (!validSession(getCookie(c, COOKIE))) return c.body(null, 401)
    const b = await image(c.req.query('p') ?? '', int(c.req.query('w'), 200), int(c.req.query('h'), 300))
    return b ? new Response(new Uint8Array(b), { headers: { 'Content-Type': imageType(b), 'Cache-Control': 'private, max-age=604800', 'X-Content-Type-Options': 'nosniff' } }) : c.body(null, 404)
  })

  /* ---------- Plex connection ---------- */
  api.post('/plex/pin', async c => c.json(await createPin()))
  api.get('/plex/pin/:id', async c => {
    const token = await checkPin(id(c))
    if (!token) return c.json({ ready: false })
    const handle = randomBytes(16).toString('hex')
    for (const [k, v] of pending) if (now() - v.at > 1800) pending.delete(k)
    pending.set(handle, { token, at: now() })
    return c.json({ ready: true, handle, servers: await servers(token) })
  })
  api.get('/plex/servers', async c => c.json(cfg.plex_token ? await servers(cfg.plex_token) : []))
  api.post('/plex/connect', async c => {
    const b = await body(c)
    let url = String(b.url ?? '').trim(), token = cfg.plex_token
    if (b.from === 'tautulli') { const m = mountedConnection(); if (!m) throw new UserError('No connection found in the Tautulli folder', 404); url = m.url; token = m.token }
    else if (b.handle) { const p = pending.get(b.handle); if (!p) throw new UserError('That sign-in has expired. Sign in with Plex again.'); token = p.token }
    else if (b.token) token = String(b.token).trim()
    if (!token) throw new UserError('Sign in with Plex first')
    if (!/^https?:\/\/[^\s/]+/.test(url)) throw new UserError('The address must look like http://192.168.1.10:32400')
    // The saved token only goes to the server it was saved for, or to an address plex.tv lists for this account.
    if (!b.from && !b.handle && !b.token && origin(url) !== origin(cfg.plex_url)) {
      const listed = (await servers(token).catch(() => [])).filter(x => x.owned).flatMap(x => x.connections.map((k: { uri: string }) => origin(k.uri)))
      if (!listed.includes(origin(url))) throw new UserError('Plex does not list this address for your server. Sign in with Plex again, or enter the token too.')
    }
    const verify = b.verify_tls !== false
    const info = await testServer(url, token, verify)
    setSettings({ plex_url: url.replace(/\/+$/, ''), plex_token: token, plex_verify_tls: verify, ...info })
    if (b.handle) pending.delete(b.handle)
    restartMonitor()
    void syncAll()
    return c.json(info)
  })
  api.post('/plex/sync', async c => { await syncAll(); return c.json({ ok: true }) })

  /* ---------- settings ---------- */
  const EDITABLE: (keyof Settings)[] = ['setup_done', 'api_enabled', 'public_url', 'poll_interval', 'min_play_seconds', 'movie_pct', 'tv_pct', 'music_pct', 'buffer_warnings', 'concurrent_threshold', 'recent_delay', 'geo_lookup', 'trust_proxy', 'newsletter_public', 'backup_keep', 'fx_scanlines', 'fx_pixel_posters', 'clock24']
  api.get('/settings', c => c.json(settingsView()))
  api.put('/settings', async c => {
    const b = await body(c), v: Row = {}
    for (const k of EDITABLE) if (k in b) {
      const d = DEFAULTS[k]
      v[k] = typeof d === 'number' ? Math.max(0, int(b[k], d)) : typeof d === 'boolean' ? !!b[k] : String(b[k])
    }
    for (const k of ['movie_pct', 'tv_pct', 'music_pct']) if (k in v && (v[k] < 50 || v[k] > 100)) throw new UserError('"Counts as watched" must be between 50 and 100%')
    if (v.public_url && !/^https?:\/\//.test(v.public_url)) throw new UserError('The public address must start with http:// or https://')
    if ('poll_interval' in v) v.poll_interval = Math.min(Math.max(v.poll_interval, 3), 300)
    const pct = ['movie_pct', 'tv_pct', 'music_pct'].some(k => k in v && v[k] !== (cfg as any)[k]), interval = v.poll_interval && v.poll_interval !== cfg.poll_interval
    setSettings(v)
    if (pct) recomputeWatched()
    if (interval) restartMonitor()
    return c.json(settingsView())
  })
  const smtpPass = (b: Row) => {
    if (b.pass) return String(b.pass)
    // The saved password only ever goes to the server it was saved for.
    if (String(b.host ?? '').trim().toLowerCase() === cfg.smtp.host.toLowerCase()) return cfg.smtp.pass
    if (cfg.smtp.pass && b.user) throw new UserError('This is a different mail server. Enter its password.')
    return ''
  }
  const smtpBody = (b: Row) => ({ host: String(b.host ?? '').trim(), port: int(b.port, 587), user: String(b.user ?? ''), pass: smtpPass(b), security: (['ssl', 'starttls', 'none'].includes(b.security) ? b.security : 'starttls') as 'ssl', from: String(b.from ?? '').trim(), from_name: String(b.from_name ?? ''), reply_to: String(b.reply_to ?? '').trim() })
  api.put('/settings/smtp', async c => { setSettings({ smtp: smtpBody(await body(c)) }); return c.json(settingsView()) })
  api.post('/settings/smtp/test', async c => {
    const b = await body(c)
    if (!isEmail(b.to ?? '')) throw new UserError('Enter the address the test should go to')
    const m = mailer(smtpBody(b.smtp ?? {}))
    try { await m.send({ to: b.to, subject: '8-Bitrate test', text: 'If you can read this, your mail settings work.' }) } catch (e) { throw new UserError(mailError(e), 502) } finally { m.close() }
    return c.json({ ok: true })
  })
  api.get('/settings/api-key', c => c.json({ api_key: cfg.api_key }))
  api.post('/settings/api-key', c => { setSettings({ api_key: randomBytes(16).toString('hex') }); return c.json({ api_key: cfg.api_key }) })
  api.get('/logs', c => c.json(logLines.slice(-400).reverse()))
  api.get('/backups', c => c.json(backups()))
  api.post('/backups', c => c.json({ name: backup() }))
  api.get('/backups/:name', c => {
    const p = backupPath(c.req.param('name')!); if (!p) throw new UserError('No such backup', 404)
    return c.body(new Uint8Array(readFileSync(p)), 200, { 'Content-Type': 'application/vnd.sqlite3', 'Content-Disposition': `attachment; filename="${c.req.param('name')}"` })
  })
  api.post('/cache/clear', c => { clearImages(); return c.json({ ok: true }) })

  /* ---------- import ---------- */
  const source = (s: unknown): Source => (s === 'upload' ? 'upload' : 'mount')
  api.get('/import', c => c.json({ ...detect(), progress, last: cfg.last_import }))
  api.get('/import/inspect', c => c.json(inspect(source(c.req.query('source')))))
  api.put('/import/upload', async c => {
    if (!c.req.raw.body) throw new UserError('Empty upload')
    try { await pipeline(Readable.fromWeb(c.req.raw.body as any), createWriteStream(UPLOAD_PATH)) } catch (e) { await rm(UPLOAD_PATH, { force: true }); throw e }
    try { return c.json(inspect('upload')) } catch (e) { await rm(UPLOAD_PATH, { force: true }); throw e }
  })
  api.post('/import/run', async c => {
    const b = await body(c)
    if (progress.state === 'running') throw new UserError('An import is already running', 409)
    void runImport(source(b.source), { connection: !!b.connection, api_key: !!b.api_key, newsletters: !!b.newsletters, notifiers: !!b.notifiers }).then(p => { if (p.extras.includes('Plex connection')) { restartMonitor(); void syncAll() } })
    return c.json({ ok: true })
  })

  /* ---------- newsletters ---------- */
  const view = (n: ReturnType<typeof newsletter>) => { let next: number | null = null; try { next = n.active ? Math.floor((parseCron(n.cron).next()?.getTime() ?? 0) / 1000) || null : null } catch { /* shown as "no next issue" */ } return { ...n, next, recipient_count: recipients(n.config).length } }
  const config = (b: Row): NewsletterConfig => {
    const d = NEWSLETTER_DEFAULTS, ids = (v: any) => (Array.isArray(v) ? v.map(x => int(x)).filter(x => x > 0) : [])
    const list = (Array.isArray(b.recipients) ? b.recipients : []).map((s: any) => String(s).trim()).filter(Boolean)
    const bad = list.find((s: string) => !isEmail(s)); if (bad) throw new UserError(`"${bad}" is not a valid email address`)
    return { subject: String(b.subject || d.subject).replace(/[\r\n]+/g, ' ').slice(0, 200), intro: String(b.intro ?? '').slice(0, 4000), libraries: ids(b.libraries), window_days: Math.min(Math.max(int(b.window_days, 7), 1), 90), recipients: list, user_ids: ids(b.user_ids), all_users: !!b.all_users, skip_empty: b.skip_empty !== false, show_summaries: b.show_summaries !== false, show_top: b.show_top !== false, show_stats: b.show_stats !== false }
  }
  const cron = (s: unknown) => { try { parseCron(String(s)); return String(s) } catch (e: any) { throw new UserError(`Schedule: ${e.message}`) } }
  api.get('/newsletters', c => c.json({ list: newsletters().map(view), defaults: NEWSLETTER_DEFAULTS, log: all('SELECT l.*, n.name FROM newsletter_log l LEFT JOIN newsletters n ON n.id=l.newsletter_id ORDER BY l.id DESC LIMIT 50'), smtp_ready: !!(cfg.smtp.host && cfg.smtp.from) }))
  api.post('/newsletters', async c => { const b = await body(c); return c.json(view(newsletter(insert('newsletters', { name: String(b.name || 'Weekly newsletter').slice(0, 80), active: Number(!!b.active), cron: cron(b.cron ?? '0 9 * * 5'), config: config(b.config ?? {}), last_run: now() })))) })
  api.put('/newsletters/:id', async c => {
    const b = await body(c), old = newsletter(id(c)), cr = cron(b.cron ?? old.cron), active = Number(!!b.active)
    // Switching on or rescheduling must never fire a run whose time has already passed.
    const restart = (active && !old.active) || cr !== old.cron
    patch('newsletters', 'id', old.id, { name: String(b.name || old.name).slice(0, 80), active, cron: cr, config: config(b.config ?? old.config), ...(restart && { last_run: now() }) })
    return c.json(view(newsletter(old.id)))
  })
  api.delete('/newsletters/:id', c => { run('DELETE FROM newsletters WHERE id=?', id(c)); return c.json({ ok: true }) })
  api.post('/newsletters/preview', async c => c.json(await preview(config(await body(c)))))
  api.post('/newsletters/:id/send', async c => { const b = await body(c), n = newsletter(id(c)); return c.json(await send(n, b.test_to ? 'test' : 'manual', b.test_to ? String(b.test_to) : undefined)) })
  api.get('/newsletters/archive/:uuid', c => { const h = readArchive(c.req.param('uuid')!); return h ? c.html(h) : c.text('Not found', 404) })
  app.get('/newsletter/:uuid', c => { const h = cfg.newsletter_public ? readArchive(c.req.param('uuid')) : null; return h ? c.html(h, 200, { 'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'", 'X-Robots-Tag': 'noindex' }) : c.text('Not found', 404) })

  /* ---------- alerts ---------- */
  const notifier = (b: Row): Row => {
    if (!AGENTS[b.agent]) throw new UserError('Pick where the alert should go')
    return {
      name: String(b.name || AGENTS[b.agent]!.label).slice(0, 80), agent: b.agent, active: Number(b.active !== false && b.active !== 0), logic: b.logic === 'any' ? 'any' : 'all',
      config: JSON.stringify(Object.fromEntries(AGENTS[b.agent]!.fields.map(f => [f.key, String(b.config?.[f.key] ?? '').trim()]))),
      triggers: JSON.stringify((b.triggers ?? []).filter((t: string) => t in EVENTS)), templates: JSON.stringify(b.templates ?? {}), conditions: JSON.stringify((b.conditions ?? []).filter((x: any) => FIELDS.includes(x.field)).slice(0, 20)),
    }
  }
  api.get('/notifiers', c => c.json({
    list: all('SELECT * FROM notifiers ORDER BY id').map(hydrateNotifier), agents: Object.entries(AGENTS).map(([key, a]) => ({ key, label: a.label, fields: a.fields })), events: Object.entries(EVENTS).map(([key, e]) => ({ key, ...e })), fields: FIELDS, log: all('SELECT * FROM notify_log ORDER BY id DESC LIMIT 60'),
  }))
  api.post('/notifiers', async c => c.json({ id: insert('notifiers', notifier(await body(c))) }))
  api.put('/notifiers/:id', async c => { patch('notifiers', 'id', id(c), notifier(await body(c))); return c.json({ ok: true }) })
  api.delete('/notifiers/:id', c => { run('DELETE FROM notifiers WHERE id=?', id(c)); return c.json({ ok: true }) })
  api.post('/notifiers/test', async c => {
    const b = await body(c), n = hydrateNotifier({ id: 0, ...notifier(b) }) as Notifier, ev = (n.triggers[0] ?? 'play') as EventName
    const sample = get('SELECT * FROM history ORDER BY id DESC LIMIT 1') ?? { title: 'Test movie', full_title: 'Test movie', media_type: 'movie' }
    const err = await deliver(n, ev, { ...sample, user: 'Test user', view_offset: 50, duration: 100, watching: 600, user_streams: 2, buffer_count: 3, error: 'This is a test', downtime: 60, achievement: 'Insert Coin', achievement_text: 'This is a test' })
    if (err) throw new UserError(err, 502)
    return c.json({ ok: true })
  })

  const onError = (e: Error, c: Context) => {
    if (e instanceof UserError) return c.json({ error: e.message }, e.status)
    log.error(`${c.req.method} ${c.req.path}:`, e.stack ?? e.message)
    return c.json({ error: 'Something broke on the server. Settings → Log has the details.' }, 500)
  }
  api.onError(onError)
  api.all('*', c => c.json({ error: 'Not found' }, 404))
  app.route('/api', api)
}
