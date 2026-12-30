import { dir } from './setup.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { request } from 'node:http'
import net from 'node:net'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { serve } from '@hono/node-server'
import { startFakePlex, TOKEN, type FakePlex } from '../demo/plex.ts'
import { generate } from '../demo/tautulli.ts'

const plex: FakePlex = await startFakePlex()
process.env.PLEX_TV_URL = plex.url
const { createApp } = await import('../server/app.ts')
const { cfg, setSettings } = await import('../server/core.ts')
const { all, get, patch, run } = await import('../server/db.ts')
const { stopMonitor } = await import('../server/monitor.ts')
const { buildIssue, NEWSLETTER_DEFAULTS } = await import('../server/newsletter/build.ts')
const { newsletters, recipients, runDue } = await import('../server/newsletter/send.ts')
const { syncAll } = await import('../server/library.ts')
const { COMPAT_COMMANDS } = await import('../server/routes/compat.ts')

const http = serve({ fetch: createApp().fetch, port: 0, hostname: '127.0.0.1' })
await new Promise(r => http.once('listening', r))
const base = `http://127.0.0.1:${(http.address() as net.AddressInfo).port}`
let cookie = ''
async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const r = await fetch(base + path, { method, headers: { cookie, 'x-requested-with': '8bitrate', ...(body !== undefined && { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await r.text()
  let json: any = text; try { json = JSON.parse(text) } catch { /* not json */ }
  const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0]!
  return { status: r.status, json, headers: r.headers }
}

/** A mail server that accepts everything and remembers it. */
const inbox: { to: string; data: string }[] = []
let mailDown = false, mailDelay = 0
const smtp = net.createServer(s => {
  let data = '', reading = false, to = ''
  if (mailDown) return void s.destroy()
  s.write('220 test\r\n')
  s.on('error', () => {})
  s.on('data', d => {
    data += d.toString('latin1')
    for (;;) {
      if (reading) { const e = data.indexOf('\r\n.\r\n'); if (e < 0) return; inbox.push({ to, data: data.slice(0, e) }); data = data.slice(e + 5); reading = false; setTimeout(() => s.write('250 ok\r\n'), mailDelay); continue }
      const e = data.indexOf('\r\n'); if (e < 0) return
      const l = data.slice(0, e); data = data.slice(e + 2)
      if (/^EHLO|^HELO/i.test(l)) s.write('250 test\r\n')
      else if (/^RCPT/i.test(l)) { to = /<(.*?)>/.exec(l)![1]!; if (to.startsWith('drop')) return void s.destroy(); s.write(to.startsWith('bad') ? '550 no such user\r\n' : '250 ok\r\n') }
      else if (/^DATA/i.test(l)) { reading = true; s.write('354 go\r\n') }
      else if (/^QUIT/i.test(l)) { s.end('221 bye\r\n') } else s.write('250 ok\r\n')
    }
  })
})
before(async () => { generate(join(dir, 'tautulli', 'tautulli.db'), plex.catalog, 120); await new Promise<void>(r => smtp.listen(0, '127.0.0.1', r)) })
after(async () => { stopMonitor(); smtp.close(); http.close(); (http as any).closeAllConnections(); await plex.stop() })

test('nothing is readable before an account exists, and only one can be created', async () => {
  assert.equal((await call('GET', '/api/history')).status, 401)
  assert.equal((await call('POST', '/api/setup', { user: 'admin', password: 'short' })).status, 400)
  const both = await Promise.all([1, 2].map(() => call('POST', '/api/setup', { user: 'admin', password: 'correct horse' })))
  assert.deepEqual(both.map(r => r.status).sort(), [200, 409])
  assert.equal((await call('POST', '/api/setup', { user: 'evil', password: 'correct horse' })).status, 409)
  assert.equal((await call('GET', '/api/history')).status, 200)
})

test('requests from other sites and without login are refused', async () => {
  assert.equal((await fetch(`${base}/api/logout`, { method: 'POST', headers: { cookie } })).status, 403)
  const keep = cookie; cookie = ''
  for (const p of ['/api/settings', '/api/users', '/api/backups', '/api/logs', '/api/import', '/api/settings/api-key', '/api/events']) assert.equal((await call('GET', p)).status, 401, p)
  assert.equal((await call('GET', '/img?p=/library/metadata/100/thumb/1')).status, 401)
  assert.equal((await call('POST', '/api/login', { user: 'admin', password: 'wrong wrong' })).status, 401)
  cookie = keep
})

test('connecting to Plex through sign-in never shows the browser a token', async () => {
  const pin = await call('POST', '/api/plex/pin')
  assert.match(pin.json.url, /^https:\/\/app\.plex\.tv\/auth/)
  const ready = await call('GET', `/api/plex/pin/${pin.json.id}`)
  assert.ok(ready.json.ready && ready.json.handle)
  assert.equal(ready.json.servers[0].name, 'Pixel Palace')
  const con = await call('POST', '/api/plex/connect', { handle: ready.json.handle, url: ready.json.servers[0].connections[0].uri })
  assert.equal(con.json.plex_name, 'Pixel Palace')
  const st = await call('GET', '/api/state')
  assert.ok(!JSON.stringify([pin.json, ready.json, con.json, st.json]).includes(TOKEN))
  assert.equal(st.json.settings.plex_token_set, true)
  assert.equal(cfg.plex_token, TOKEN)
  await syncAll()
  assert.equal(get('SELECT COUNT(*) n FROM users WHERE is_active=1')!.n, 8)
  assert.equal(get('SELECT friendly_name f FROM users WHERE user_id=1006')!.f, 'Kit & Bo')
})

test('import through the API', async () => {
  const look = await call('GET', '/api/import/inspect?source=mount')
  assert.ok(look.json.rows > 500)
  await call('POST', '/api/import/run', { source: 'mount', newsletters: true, notifiers: true })
  for (let i = 0; i < 200 && (await call('GET', '/api/import')).json.progress.state === 'running'; i++) await new Promise(r => setTimeout(r, 50))
  const p = (await call('GET', '/api/import')).json.progress
  assert.equal(p.state, 'done'); assert.equal(p.imported, look.json.rows)
})

test('uploading a database works too', async () => {
  const up = await fetch(`${base}/api/import/upload`, { method: 'PUT', headers: { cookie, 'x-requested-with': '8bitrate' }, body: readFileSync(join(dir, 'tautulli', 'tautulli.db')) })
  assert.equal(up.status, 200)
  assert.ok(((await up.json()) as any).already > 500)
  const bad = await fetch(`${base}/api/import/upload`, { method: 'PUT', headers: { cookie, 'x-requested-with': '8bitrate' }, body: 'nope' })
  assert.equal(bad.status, 400)
})

test('every read endpoint answers', async () => {
  const graphs = ['date', 'month', 'weekday', 'hour', 'platform', 'user', 'decision_date', 'source_resolution', 'stream_resolution', 'decision_platform', 'decision_user', 'concurrent', 'heatmap', 'calendar']
  const paths = ['/activity', '/history?limit=5', '/history?grouped=0&search=light&sort=user&dir=asc', '/history?from=2026-01-01&to=2026-12-31', '/history/1', '/stats/home', '/stats/home?metric=seconds&days=0', '/scoreboard', '/search?q=light', '/users', '/users/1001', '/libraries', '/libraries/2', '/recent', '/recent?section_id=2', '/items/100', '/items/132', '/plex/servers', '/settings', '/settings/api-key', '/logs', '/backups', '/import', '/newsletters', '/notifiers', ...graphs.flatMap(g => [`/stats/graph/${g}?days=30`, `/stats/graph/${g}?days=0&metric=seconds&user_id=1001`])]
  for (const p of paths) { const r = await call('GET', `/api${p}`); assert.equal(r.status, 200, `${p}: ${JSON.stringify(r.json).slice(0, 200)}`) }
  for (const p of ['/users/5', '/history/999999', '/items/999999', '/nope']) assert.equal((await call('GET', `/api${p}`)).status, 404, p)
})

test('graphs and history agree with each other', async () => {
  const h = (await call('GET', '/api/history?limit=1')).json, g = (await call('GET', '/api/stats/graph/weekday?days=0&metric=seconds')).json
  assert.equal(g.series.flatMap((s: any) => s.data).reduce((a: number, b: number) => a + b, 0), h.seconds)
})

test('CSV export cannot smuggle in formulas', async () => {
  run("UPDATE history SET full_title='=HYPERLINK(1)' WHERE id=1")
  const r = await call('GET', '/api/history.csv')
  assert.match(r.json, /'=HYPERLINK/)
})

test('deleting part of a group keeps the rest reachable', async () => {
  const g = get('SELECT ref_id, COUNT(*) n FROM history GROUP BY ref_id HAVING n>1')!
  assert.equal((await call('POST', '/api/history/delete', { ids: [g.ref_id] })).json.deleted, 1)
  assert.equal(get('SELECT COUNT(*) n FROM history h WHERE NOT EXISTS (SELECT 1 FROM history l WHERE l.id=h.ref_id)')!.n, 0)
})

test('images come through the proxy, other Plex paths do not', async () => {
  const ok = await call('GET', '/img?p=/library/metadata/100/thumb/1&w=100&h=150')
  assert.equal(ok.headers.get('content-type'), 'image/png')
  for (const p of ['/status/sessions', '/library/metadata/100', '/library/metadata/100/thumb/../../../../identity', 'http://example.com/x.png', '//example.com/x.png']) assert.equal((await call('GET', `/img?p=${encodeURIComponent(p)}`)).status, 404, p)
})

test('static files cannot escape the web folder', async () => {
  for (const p of ['/..%2f..%2fpackage.json', '/%2e%2e/%2e%2e/package.json', '/assets/..%5c..%5cpackage.json']) assert.notEqual((await call('GET', p)).status, 200, p)
})

test('newsletter preview holds the new things and is self-contained', async () => {
  const r = await call('POST', '/api/newsletters/preview', { intro: 'Hi <b>all</b>', recipients: [] })
  assert.equal(r.status, 200, JSON.stringify(r.json).slice(0, 300))
  assert.match(r.json.html, /Moth Season/); assert.match(r.json.html, /The Night Shift Bakery/); assert.match(r.json.html, /S04 E01-06/); assert.match(r.json.html, /Saint Voltage/)
  assert.match(r.json.html, /Hi &lt;b&gt;all/)
  assert.ok(!/src="(?!data:)/.test(r.json.html))
  assert.ok(!r.json.html.includes(TOKEN))
})

test('newsletter goes out once per person, on schedule, with pictures attached', async () => {
  const s = { host: '127.0.0.1', port: (smtp.address() as net.AddressInfo).port, security: 'none', from: 'plex@example.com', from_name: 'Palace' }
  await call('PUT', '/api/settings/smtp', s)
  const n = newsletters()[0]!
  assert.equal(n.active, 0)
  const test1 = await call('POST', `/api/newsletters/${n.id}/send`, { test_to: 'me@example.com' })
  assert.equal(test1.json.sent, 1, JSON.stringify(test1.json))
  assert.match(inbox[0]!.data, /Subject: \[Test\]/); assert.match(inbox[0]!.data, /Content-ID: <banner>/i)
  inbox.length = 0
  const config = { ...n.config, recipients: ['a@example.com', 'A@example.com', 'b@example.com'], user_ids: [1003] }
  // Friday 17:00 has just passed when it is switched on: it must wait for next week.
  const friday = new Date(2027, 0, 8, 17, 0, 20)
  const put = await call('PUT', `/api/newsletters/${n.id}`, { ...n, active: true, config })
  assert.equal(put.json.recipient_count, 3)
  patch('newsletters', 'id', n.id, { last_run: friday.getTime() / 1000 - 5 })
  await runDue(friday); assert.equal(inbox.length, 0)
  await runDue(new Date(2027, 0, 15, 16, 59, 50)); assert.equal(inbox.length, 0)
  await runDue(new Date(2027, 0, 15, 17, 0, 10))
  const log1 = get("SELECT * FROM newsletter_log WHERE kind='scheduled' ORDER BY id DESC")!
  // The window lies in the present, so there is something to send.
  assert.equal(log1.ok, 1, log1.error)
  assert.deepEqual(inbox.map(m => m.to).sort(), ['a@example.com', 'b@example.com', 'rose@example.com'])
  assert.ok(!inbox[0]!.data.includes('b@example.com') || !inbox[0]!.data.includes('rose@example.com'))
  await runDue(new Date(2027, 0, 15, 17, 0, 40)); assert.equal(inbox.length, 3)
  assert.equal((await call('GET', `/api/newsletters/archive/${log1.uuid}`)).status, 200)
  assert.equal((await call('GET', `/newsletter/${log1.uuid}`)).status, 404)
})

test('one bad address does not stop the others and is reported', async () => {
  inbox.length = 0
  const n = newsletters()[0]!
  await call('PUT', `/api/newsletters/${n.id}`, { ...n, config: { ...n.config, user_ids: [], recipients: ['bad@example.com', 'good@example.com'] } })
  const r = await call('POST', `/api/newsletters/${n.id}/send`, {})
  assert.deepEqual([r.json.sent, r.json.failed], [1, ['bad@example.com']])
  const l = get('SELECT ok, error FROM newsletter_log ORDER BY id DESC')!
  assert.equal(l.ok, 0); assert.match(l.error, /1 of 2 failed/)
})

test('a dropped connection does not cost the others their newsletter', async () => {
  inbox.length = 0
  const n = newsletters()[0]!
  await call('PUT', `/api/newsletters/${n.id}`, { ...n, config: { ...n.config, user_ids: [], recipients: ['a@example.com', 'drop@example.com', 'b@example.com', 'c@example.com'] } })
  const r = await call('POST', `/api/newsletters/${n.id}/send`, {})
  assert.deepEqual([r.json.sent, r.json.failed], [3, ['drop@example.com']])
  assert.deepEqual(inbox.map(m => m.to), ['a@example.com', 'b@example.com', 'c@example.com'])
})

test('a scheduled newsletter is retried when the mail server was down, and never sent twice', async () => {
  inbox.length = 0
  const n = newsletters()[0]!, at = (h: number, m: number, s = 0) => new Date(2027, 0, 22, h, m, s)
  await call('PUT', `/api/newsletters/${n.id}`, { ...n, active: true, config: { ...n.config, recipients: ['a@example.com', 'b@example.com'] } })
  patch('newsletters', 'id', n.id, { last_run: at(16, 0).getTime() / 1000 })
  mailDown = true; await runDue(at(17, 0, 10))
  const l = get('SELECT * FROM newsletter_log ORDER BY id DESC')!
  assert.deepEqual([l.kind, l.ok], ['scheduled', 0])
  mailDown = false; await runDue(at(17, 2)); assert.equal(inbox.length, 0)
  // Two rounds at once, as happens when sending takes longer than the interval.
  mailDelay = 40
  await Promise.all([runDue(at(17, 6)), runDue(at(17, 6, 30))]); await runDue(at(17, 7)); await runDue(at(17, 40))
  mailDelay = 0
  assert.deepEqual(inbox.map(m => m.to), ['a@example.com', 'b@example.com'])
})

test('two newsletters due together go out once each, however slow the mail server is', async () => {
  inbox.length = 0
  const n = newsletters()[0]!, b = (await call('POST', '/api/newsletters', { name: 'Second', active: true, cron: n.cron, config: { ...n.config, recipients: ['second@example.com'] } })).json
  for (const x of [n.id, b.id]) patch('newsletters', 'id', x, { last_run: new Date(2027, 0, 29, 16).getTime() / 1000 })
  mailDelay = 40
  await Promise.all([runDue(new Date(2027, 0, 29, 17, 0, 10)), new Promise(r => setTimeout(r, 60)).then(() => runDue(new Date(2027, 0, 29, 17, 0, 40)))])
  mailDelay = 0
  assert.deepEqual(inbox.map(m => m.to).sort(), ['a@example.com', 'b@example.com', 'second@example.com'])
  await call('DELETE', `/api/newsletters/${b.id}`)
})

test('an address the owner changed survives a Plex refresh, and former users get no mail', async () => {
  const mail = (id: number) => get('SELECT email FROM users WHERE user_id=?', id)!.email
  await call('PUT', '/api/users/1003', { email: 'new-rose@example.com' })
  await call('PUT', '/api/users/1002', { email: '' })
  await call('PUT', '/api/users/1004', { email: 'theo@example.com' })
  await syncAll()
  assert.deepEqual([mail(1003), mail(1002), mail(1004)], ['new-rose@example.com', '', 'theo@example.com'])
  assert.deepEqual(recipients({ ...NEWSLETTER_DEFAULTS, user_ids: [1002, 1003] }), ['new-rose@example.com'])
  run('UPDATE users SET is_active=0 WHERE user_id=1003')
  assert.deepEqual(recipients({ ...NEWSLETTER_DEFAULTS, user_ids: [1003] }), [])
  await syncAll()
})

test('a newsletter for one library says nothing about the others', async () => {
  const lib = (t: string) => get('SELECT section_id FROM libraries WHERE type=?', t)!.section_id
  const all90 = await buildIssue({ ...NEWSLETTER_DEFAULTS, window_days: 90 }), tv = await buildIssue({ ...NEWSLETTER_DEFAULTS, window_days: 90, libraries: [lib('show')] })
  assert.ok(all90.top.some(t => t.type === 'movie'))
  assert.ok(tv.top.length && tv.top.every(t => t.type === 'tv'))
  assert.ok(tv.stats!.plays < all90.stats!.plays)
})

test('saved secrets are not sent to a different server', async () => {
  let hits = 0
  const trap = net.createServer(s => { hits++; s.destroy() })
  await new Promise<void>(r => trap.listen(0, '127.0.0.1', r))
  const port = (trap.address() as net.AddressInfo).port
  const r = await call('POST', '/api/plex/connect', { url: `http://127.0.0.1:${port}` })
  assert.equal(r.status, 400); assert.match(r.json.error, /Sign in with Plex again/)
  setSettings({ smtp: { ...cfg.smtp, user: 'me', pass: 'mail-password' } })
  const m = await call('POST', '/api/settings/smtp/test', { to: 'x@example.com', smtp: { host: 'localhost', port, user: 'me', security: 'none' } })
  assert.equal(m.status, 400); assert.match(m.json.error, /different mail server/)
  assert.equal(hits, 0)
  assert.equal((await call('POST', '/api/plex/connect', { url: cfg.plex_url })).status, 200)
  setSettings({ smtp: { ...cfg.smtp, user: '', pass: '' } })
  trap.close()
})

test('oversized requests are refused before they fill the memory', async () => {
  const big = Buffer.alloc(8 * 1024 ** 2, 'x')
  // The server may hang up before everything is sent; for the sender that shows as a reset instead of the 413.
  const post = (path: string, headers: Record<string, string | number>) => new Promise<number | string>(done => {
    const q = request(base + path, { method: 'POST', agent: false, headers: { 'x-requested-with': '8bitrate', ...headers } }, r => { r.resume(); done(r.statusCode!) })
    q.on('error', (e: any) => done(e.code)); q.end(big)
  })
  const refused = [413, 'ECONNRESET', 'EPIPE', 'ECONNABORTED']
  for (const [path, headers] of [['/api/login', { 'content-length': big.length }], ['/api/login', { 'transfer-encoding': 'chunked' }], ['/api/v2', { 'content-length': big.length, 'content-type': 'application/x-www-form-urlencoded' }]] as const) {
    const r = await post(path, headers as any)
    assert.ok(refused.includes(r), `${path}: ${r}`)
  }
  assert.equal((await call('GET', '/api/state')).status, 200)
})

test('the CSV export holds every row', async () => {
  const add = (n: number) => run("WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM c WHERE i<?) INSERT INTO history (ref_id, source, started, stopped, seconds, title, full_title, media_type, user_id) SELECT -i, 'bulk', 1000+i, 1100+i, 100, 'Bulk', 'Bulk', 'movie', 1001 FROM c", n)
  add(12_000)
  const csv = await call('GET', '/api/history.csv')
  assert.equal(csv.json.split('\r\n').length - 1, get('SELECT COUNT(*) n FROM history')!.n)
  run("DELETE FROM history WHERE source='bulk'")
})

test('Tautulli-style API: key required, all commands answer', async () => {
  assert.equal((await call('GET', '/api/v2?cmd=get_activity&apikey=wrong')).status, 401)
  const v2 = (q: string) => call('GET', `/api/v2?apikey=${cfg.api_key}&${q}`)
  const skip = new Set(['terminate_session'])
  for (const c of COMPAT_COMMANDS) if (!skip.has(c)) { const r = await v2(`cmd=${c}&user_id=1001&section_id=2&rating_key=100&ip_address=203.0.113.5`); assert.equal(r.status, 200, `${c}: ${JSON.stringify(r.json)}`); assert.equal(r.json.response.result, 'success') }
  const h = (await v2('cmd=get_history&length=3&user=pixelpat')).json.response.data
  assert.equal(h.data.length, 3); assert.ok(h.data.every((x: any) => x.user_id === 1001)); assert.ok(h.recordsFiltered < h.recordsTotal)
  assert.equal((await v2('cmd=constructor')).status, 400)
  assert.equal((await v2('cmd=pms_image_proxy&img=/library/metadata/100/thumb/1')).headers.get('content-type'), 'image/png')
})

test('a resumed play is listed by its latest sitting, and days count back from now', async () => {
  const key = cfg.api_key, now = Math.floor(Date.now() / 1000), v2 = async (q: string) => (await call('GET', `/api/v2?apikey=${key}&${q}`)).json.response.data
  const add = (id: number, ref: number, rk: number, started: number) => run("INSERT INTO history (id, ref_id, source, started, stopped, seconds, title, full_title, media_type, rating_key, user_id) VALUES (?, ?, 'order', ?, ?, 600, 'T', 'T', 'movie', ?, 987654)", id, ref, started, started + 600, rk)
  add(900001, 900001, 71, now - 60 * 86400); add(900002, 900002, 72, now - 5 * 86400); add(900003, 900001, 71, now - 86400 - 300)
  const h = (await v2('cmd=get_history&grouping=1&order_column=date&order_dir=desc&user_id=987654')).data
  assert.deepEqual(h.map((r: any) => [r.rating_key, r.date, r.started]), [[71, now - 86400 - 300, now - 60 * 86400], [72, now - 5 * 86400, now - 5 * 86400]])
  assert.deepEqual((await call('GET', '/api/history?user_id=987654')).json.rows.map((r: any) => r.rating_key), [71, 72])
  // Began more than a day ago but ended within it: Tautulli counts that.
  assert.deepEqual((await v2('cmd=get_user_watch_time_stats&user_id=987654&grouping=1')).map((t: any) => [t.query_days, t.total_plays]), [[1, 1], [7, 2], [30, 2], [0, 2]])
  run("DELETE FROM history WHERE source='order'")
})

test('Tautulli page addresses lead to the matching page', async () => {
  const to = async (p: string) => (await fetch(base + p, { redirect: 'manual' })).headers.get('location')
  assert.deepEqual([await to('/info?rating_key=123'), await to('/user?user_id=5'), await to('/library?section_id=2'), await to('/info?rating_key=//evil.example')], ['/item/123', '/users/5', '/libraries/2', '/'])
})

test('secrets stay out of settings and logs', async () => {
  setSettings({ smtp: { ...cfg.smtp, pass: 'hunter2hunter2' } })
  const { log } = await import('../server/core.ts')
  log.info(`oops ${TOKEN} and hunter2hunter2 and http://x/?X-Plex-Token=abcdef`)
  const s = JSON.stringify([(await call('GET', '/api/settings')).json, (await call('GET', '/api/logs')).json])
  for (const x of [TOKEN, 'hunter2hunter2', 'abcdef', cfg.admin_hash]) assert.ok(!s.includes(x), x)
  await call('PUT', '/api/settings/smtp', { ...cfg.smtp, pass: '' })
  assert.equal(cfg.smtp.pass, 'hunter2hunter2')
})

test('backups can be made and fetched, but only backups', async () => {
  const b = await call('POST', '/api/backups')
  assert.match(b.json.name, /^8bitrate-.*\.db$/)
  assert.equal((await call('GET', `/api/backups/${b.json.name}`)).status, 200)
  assert.equal((await call('GET', '/api/backups/..%2f8bitrate.db')).status, 404)
})

test('login is throttled, also for guesses sent all at once', async () => {
  assert.equal((await call('POST', '/api/login', { user: 'admin', password: 'correct horse' })).status, 200)
  const codes = await Promise.all(Array.from({ length: 40 }, () => call('POST', '/api/login', { user: 'admin', password: 'nope nope' }).then(r => r.status)))
  assert.deepEqual([codes.filter(c => c === 401).length, codes.filter(c => c === 429).length], [8, 32])
  assert.equal((await call('POST', '/api/login', { user: 'admin', password: 'nope nope' })).status, 429)
  void all
})
