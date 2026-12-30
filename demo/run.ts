/**
 * `npm run demo`: the whole app against a pretend Plex server, with invented people and films.
 * Nothing leaves the machine and no real server is contacted. Log in with demo / demodemo.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildCatalog, PLAYERS, USERS, type Item } from './catalog.ts'
import { startFakePlex, TOKEN, type FakePlex, type FakeSession } from './plex.ts'
import { generate } from './tautulli.ts'

const dir = join(tmpdir(), process.env.DEMO_SETUP ? '8bitrate-demo-setup' : '8bitrate-demo')
rmSync(dir, { recursive: true, force: true })
mkdirSync(join(dir, 'tautulli'), { recursive: true })
const catalog = buildCatalog(), plex = await startFakePlex(0, catalog)
console.log(`Demo: ${generate(join(dir, 'tautulli', 'tautulli.db'), catalog)} invented plays`)
writeFileSync(join(dir, 'tautulli', 'config.ini'), `[General]\napi_key = demo-key-0123456789abcdef\n[PMS]\npms_url = ${plex.url}\npms_token = ${TOKEN}\n`)

process.env.CONFIG_DIR = join(dir, 'config')
process.env.TAUTULLI_DIR = join(dir, 'tautulli')
process.env.PLEX_TV_URL = plex.url
process.env.BITRATE_DEMO = '1'
process.env.PORT ??= '8183'

let n = 0
const pick = <T>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)]!
function start(user: number, item: Item, player: number, mode: FakeSession['mode'], at = Math.random() * 0.7, state: FakeSession['state'] = 'playing') {
  const s: FakeSession = { key: String(++n), user: USERS[user]!, item, player: PLAYERS[player]!, mode, state, offset: Math.floor(item.duration * at), since: Date.now() }
  plex.sessions.push(s); plex.playing(s)
}
const ep = (s: number, i: number) => catalog.shows[s]!.children.at(-1)!.children[i]!
start(0, catalog.movies[6]!, 0, 'direct play', 0.42)
start(1, ep(1, 2), 1, 'direct play', 0.2)
start(2, ep(0, 4), 4, 'transcode', 0.61)
start(5, ep(6, 7), 3, 'copy', 0.33, 'paused')
start(6, catalog.movies[18]!, 2, 'transcode', 0.08)
start(4, catalog.artists[2]!.children[1]!.children[3]!, 6, 'direct play', 0.5)
if (!process.env.DEMO_STILL) setInterval(() => shuffle(plex), 25_000)

function shuffle(p: FakePlex) {
  for (const s of [...p.sessions]) if (s.state === 'playing' && s.offset + Date.now() - s.since > s.item.duration) { p.sessions.splice(p.sessions.indexOf(s), 1); p.playing(s, 'stopped') }
  const s = pick(p.sessions), roll = Math.random()
  if (s && roll < 0.4) {
    if (s.state === 'playing') { s.offset += Date.now() - s.since; s.state = 'paused' } else { s.since = Date.now(); s.state = 'playing' }
    p.playing(s)
  } else if (p.sessions.length < 7 && roll < 0.8) {
    const free = USERS.map((_, i) => i).filter(i => !p.sessions.some(x => x.user === USERS[i]))
    if (free.length) start(pick(free), Math.random() < 0.5 ? pick(catalog.movies) : pick(pick(pick(catalog.shows).children).children), Math.floor(Math.random() * 6), pick(['direct play', 'direct play', 'copy', 'transcode'] as const), 0.02)
  } else if (p.sessions.length > 4) { const x = p.sessions.shift()!; p.playing(x, 'stopped') }
}

const { setSettings } = await import('../server/core.ts')
const { setAdmin } = await import('../server/auth.ts')
const { testServer } = await import('../server/plex/pms.ts')
const { syncAll } = await import('../server/library.ts')
const { runImport } = await import('../server/importer.ts')
// DEMO_SETUP=1 starts as a fresh install, to try the first-run wizard.
if (!process.env.DEMO_SETUP) {
  await setAdmin('demo', 'demodemo')
  setSettings({ plex_url: plex.url, plex_token: TOKEN, setup_done: true, ...await testServer(plex.url, TOKEN, true) })
  await syncAll()
  await runImport('mount', { newsletters: true, notifiers: true })
}
await import('../server/index.ts')
