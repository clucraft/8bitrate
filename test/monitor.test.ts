import { until } from './setup.ts'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { PLAYERS, USERS } from '../demo/catalog.ts'
import { startFakePlex, TOKEN, type FakePlex, type FakeSession } from '../demo/plex.ts'

const { all, get, run } = await import('../server/db.ts')
const { bus, setSettings } = await import('../server/core.ts')
const mon = await import('../server/monitor.ts')

let plex: FakePlex
const events: string[] = []
bus.on('event', (e: string) => events.push(e))
const make = (o: Partial<FakeSession> = {}): FakeSession => ({ key: '1', user: USERS[1]!, item: plex.catalog.movies[0]!, player: PLAYERS[0]!, state: 'playing', offset: 1000, since: Date.now(), mode: 'direct play', ...o })
const backdate = (secs: number) => { for (const s of mon.sessions.values()) s.started -= secs }
const reset = async () => { plex.sessions.length = 0; await mon.poll(); await mon.poll(); await mon.poll(); run('DELETE FROM history'); events.length = 0 }

before(async () => {
  plex = await startFakePlex()
  setSettings({ plex_url: plex.url, plex_token: TOKEN, plex_admin_id: USERS[0].id, poll_interval: 300 })
  mon.startMonitor()
  await until(() => mon.server.socket, 5000, 'websocket')
})
after(async () => { mon.stopMonitor(); await plex.stop() })

test('a websocket event makes a new stream appear without waiting for the poll', async () => {
  const s = make(); plex.sessions.push(s); plex.playing(s)
  await until(() => mon.sessions.size === 1, 3000, 'session')
  const x = mon.activity().sessions[0]!
  assert.deepEqual([x.title, x.decision, x.location, x.video_resolution, x.state], [s.item.title, 'direct play', 'lan', s.item.res, 'playing'])
  assert.ok(events.includes('play'))
  await reset()
})

test('pausing is measured and a finished play is stored', async () => {
  const s = make({ offset: plex.catalog.movies[0]!.duration * 0.9 }); plex.sessions.push(s); await mon.poll()
  backdate(4000)
  s.state = 'paused'; await mon.poll()
  for (const x of mon.sessions.values()) x.paused_at! -= 600
  s.state = 'playing'; await mon.poll()
  plex.sessions.length = 0; plex.playing(s, 'stopped')
  await until(() => get('SELECT 1 FROM history'), 3000, 'history row')
  const h = get('SELECT * FROM history')!
  assert.equal(h.watched, 1)
  assert.ok(Math.abs(h.paused - 600) <= 2, `paused ${h.paused}`)
  assert.ok(Math.abs(h.seconds - 3400) <= 3, `seconds ${h.seconds}`)
  assert.equal(h.ref_id, h.id)
  for (const e of ['play', 'pause', 'resume', 'stop']) assert.ok(events.includes(e), e)
  await reset()
})

test('short plays are ignored', async () => {
  plex.sessions.push(make()); await mon.poll(); backdate(60)
  plex.sessions.length = 0; await mon.poll(); await mon.poll()
  assert.equal(all('SELECT * FROM history').length, 0)
  await reset()
})

test('resuming joins the earlier part, rewatching does not', async () => {
  const dur = plex.catalog.movies[0]!.duration
  for (const at of [0.4, 0.95, 0.95]) {
    plex.sessions.push(make({ offset: dur * at })); await mon.poll(); backdate(2000)
    plex.sessions.length = 0; await mon.poll(); await mon.poll()
  }
  const [a, b, c] = all('SELECT id, ref_id FROM history ORDER BY id')
  assert.equal(b!.ref_id, a!.id)
  assert.equal(c!.ref_id, c!.id)
  await reset()
})

test('autoplay on the same session key becomes a second play', async () => {
  const eps = plex.catalog.shows[0]!.children[0]!.children, s = make({ item: eps[0]!, offset: 100 })
  plex.sessions.push(s); await mon.poll(); backdate(1500)
  s.item = eps[1]!; await mon.poll()
  assert.deepEqual(all('SELECT title FROM history').map(r => r.title), [eps[0]!.title])
  assert.equal(mon.activity().sessions[0]!.title, eps[1]!.title)
  await reset()
})

test("the owner's local id 1 is mapped to the real account", async () => {
  plex.sessions.push(make({ user: USERS[0] })); await mon.poll()
  assert.equal(mon.activity().sessions[0]!.user_id, USERS[0].id)
  await reset()
})

test('a transcode reports source and delivered quality separately', async () => {
  plex.sessions.push(make({ mode: 'transcode' })); await mon.poll()
  const x = mon.activity().sessions[0]!
  assert.deepEqual([x.decision, x.video_resolution, x.stream_video_resolution, x.hw_encode, x.subtitle_decision], ['transcode', plex.catalog.movies[0]!.res, '720', 1, null])
  assert.equal(mon.activity().transcode, 1)
  await reset()
})

test('sessions survive a restart of the app', async () => {
  plex.sessions.push(make()); await mon.poll(); backdate(1000)
  mon.stopMonitor(); mon.sessions.clear()
  mon.startMonitor(); await mon.poll()
  const x = [...mon.sessions.values()][0]!
  assert.ok(Date.now() / 1000 - x.started >= 999)
  await reset()
})

test('an outage raises one alert, keeps sessions, and recovers', async () => {
  plex.sessions.push(make()); await mon.poll(); events.length = 0
  plex.state.down = true; await mon.poll(); await mon.poll()
  assert.equal(mon.server.up, false)
  assert.equal(mon.sessions.size, 1)
  plex.state.down = false; await mon.poll()
  assert.deepEqual(events.filter(e => e.startsWith('server')), ['server_down', 'server_up'])
  await reset()
})

test('stopping a stream passes the message on', async () => {
  plex.sessions.push(make()); await mon.poll()
  assert.equal(await mon.terminate('1', 'Maintenance & more'), true)
  assert.deepEqual(plex.state.terminated.at(-1), { id: 'sess-1', reason: 'Maintenance & more' })
  assert.equal(await mon.terminate('99', ''), false)
  await reset()
})

test('one slow answer from Plex is not an outage', async () => {
  events.length = 0
  plex.state.down = true; await mon.poll(); plex.state.down = false; await mon.poll()
  assert.deepEqual(events.filter(e => e.startsWith('server')), [])
})

test('time during which this app was off is not counted as watched', async () => {
  plex.sessions.push(make()); await mon.poll()
  const s = [...mon.sessions.values()][0]!, seen = s.last_seen - 8 * 3600
  s.started = seen - 600; s.last_seen = seen
  mon.stopMonitor(); mon.sessions.clear()
  mon.startMonitor(); await mon.poll()
  assert.deepEqual(all('SELECT seconds, stopped FROM history').map(r => ({ ...r })), [{ seconds: 600, stopped: seen }])
  assert.ok(Date.now() / 1000 - [...mon.sessions.values()][0]!.started < 10)
  await reset()
})

test('the next episode on the same screen is not a second stream', async () => {
  const eps = plex.catalog.shows[0]!.children[0]!.children
  plex.sessions.push(make({ item: eps[0]! })); await mon.poll(); events.length = 0
  plex.sessions[0]!.item = eps[1]!; await mon.poll()
  assert.deepEqual(events.filter(e => ['play', 'stop', 'concurrent'].includes(e)), ['stop', 'play'])
  plex.sessions.push(make({ key: '2', item: plex.catalog.movies[1]! })); await mon.poll()
  assert.ok(events.includes('concurrent'))
  await reset()
})

test('a broken alert never costs a play', async () => {
  const { startNotifier } = await import('../server/notify.ts')
  startNotifier()
  run(`INSERT INTO notifiers (name, agent, triggers, conditions, config) VALUES ('Broken', 'webhook', '["stop"]', '[{"field":"user","op":"nonsense"},null]', '{}')`)
  plex.sessions.push(make()); await mon.poll(); backdate(900)
  plex.sessions.length = 0; await mon.poll(); await mon.poll()
  assert.equal(all('SELECT id FROM history').length, 1)
  run('DELETE FROM notifiers'); await reset()
})
