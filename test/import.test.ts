import { dir } from './setup.ts'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { before, test } from 'node:test'
import { buildCatalog, PLAYERS, USERS } from '../demo/catalog.ts'
import { addPlay, createTautulli, generate } from '../demo/tautulli.ts'

const { all, get, insert, run } = await import('../server/db.ts')
const { inspect, mapRow, readIni, runImport } = await import('../server/importer.ts')
const { cfg, setSettings } = await import('../server/core.ts')
const { newsletters } = await import('../server/newsletter/send.ts')

const path = join(dir, 'tautulli', 'tautulli.db'), catalog = buildCatalog()
let total = 0
before(() => { total = generate(path, catalog, 200) })

test('imports every row, and importing twice changes nothing', async () => {
  assert.equal(inspect('mount').rows, total)
  const a = await runImport('mount', { newsletters: true, notifiers: true })
  assert.equal(a.error, undefined)
  assert.deepEqual([a.state, a.imported, a.skipped], ['done', total, 0])
  assert.equal(get('SELECT COUNT(*) n FROM history')!.n, total)
  const b = await runImport('mount', { newsletters: true, notifiers: true })
  assert.deepEqual([b.imported, b.skipped], [0, total])
  assert.equal(get('SELECT COUNT(*) n FROM history')!.n, total)
  assert.equal(get('SELECT COUNT(*) n FROM newsletters')!.n, 1)
  assert.equal(get('SELECT COUNT(*) n FROM notifiers')!.n, 1)
})

test('totals match the source database exactly', () => {
  const src = new DatabaseSync(path)
  const q = 'SELECT COUNT(DISTINCT %r) plays, SUM(stopped - started - %p) secs, COUNT(DISTINCT user_id) users, SUM(view_offset) vo FROM %t'
  const theirs = src.prepare(q.replace('%r', 'reference_id').replace('%p', 'paused_counter').replace('%t', 'session_history')).get()
  const ours = get(q.replace('%r', 'ref_id').replace('%p', 'paused').replace('%t', 'history'))
  assert.deepEqual({ ...ours }, { ...theirs })
  // Grouping: the same rows belong together.
  const g1 = src.prepare('SELECT GROUP_CONCAT(id) ids FROM (SELECT * FROM session_history ORDER BY id) GROUP BY reference_id HAVING COUNT(*)>1 ORDER BY MIN(id)').all().map((r: any) => r.ids)
  const g2 = all('SELECT GROUP_CONCAT(source_id) ids FROM (SELECT * FROM history ORDER BY id) GROUP BY ref_id HAVING COUNT(*)>1 ORDER BY MIN(source_id)').map(r => r.ids)
  assert.ok(g1.length > 0)
  assert.deepEqual(g2, g1)
  src.close()
})

test('every row leads to an existing group', () => {
  assert.equal(get('SELECT COUNT(*) n FROM history h WHERE NOT EXISTS (SELECT 1 FROM history l WHERE l.id=h.ref_id)')!.n, 0)
})

test('newsletter and mail server come along, switched off', () => {
  const n = newsletters()[0]!
  assert.equal(n.active, 0)
  assert.equal(n.cron, '0 17 * * 5')
  assert.deepEqual(n.config.libraries, [1, 2])
  assert.deepEqual(n.config.recipients, ['pat@example.com', 'rose@example.com', 'theo@example.com'])
  assert.equal(cfg.smtp.host, '127.0.0.1')
  assert.equal(cfg.smtp.security, 'none')
  assert.equal(get('SELECT active FROM notifiers')!.active, 0)
})

test('user tokens are never copied', () => {
  assert.ok(!JSON.stringify(all('SELECT * FROM users')).includes('"demo"'))
})

test('plays that 8-Bitrate saw itself are not duplicated', async () => {
  const { db, add } = createTautulli(path), item = catalog.movies[0]!, started = 1_800_000_000
  addPlay(add, { user: USERS[1]!, item, player: PLAYERS[0]!, started, paused: 0, from: 0, to: 3_600_000, mode: 'direct play' })
  addPlay(add, { user: USERS[1]!, item, player: PLAYERS[0]!, started: started + 90_000, paused: 0, from: 0, to: 3_600_000, mode: 'direct play' })
  db.close()
  run('DELETE FROM history')
  insert('history', { source: 'live', user_id: USERS[1]!.id, rating_key: item.ratingKey, machine_id: `${PLAYERS[0]!.machine}-${USERS[1]!.id}`, started: started + 12, stopped: started + 3600, seconds: 3588, ref_id: 1 })
  const p = await runImport('mount')
  assert.deepEqual([p.imported, p.skipped], [1, 1])
})

test('an old database with missing columns still imports', async () => {
  const { db } = createTautulli(path)
  db.exec('DROP TABLE session_history_media_info; DROP TABLE session_history_metadata; DROP TABLE session_history; DROP TABLE users; DROP TABLE newsletters; DROP TABLE library_sections; DROP TABLE notifiers')
  db.exec('CREATE TABLE session_history (id INTEGER PRIMARY KEY, reference_id, started, stopped, rating_key, user_id, user, ip_address, paused_counter, player, platform, machine_id, media_type, view_offset); CREATE TABLE session_history_media_info (id INTEGER PRIMARY KEY, video_decision, audio_decision, duration); CREATE TABLE session_history_metadata (id INTEGER PRIMARY KEY, title, full_title, duration)')
  db.exec("INSERT INTO session_history VALUES (5, 5, 1400000000, 1400003600, 9, 4242, 'oldtimer', '192.168.1.9', NULL, 'TV', 'Roku', 'x', 'movie', 3600000); INSERT INTO session_history_media_info VALUES (5, 'transcode', 'copy', 4000000); INSERT INTO session_history_metadata VALUES (5, 'Old Film', 'Old Film', 4000000)")
  db.close()
  run('DELETE FROM history')
  const p = await runImport('mount')
  assert.equal(p.error, undefined)
  const h = get('SELECT * FROM history')!
  assert.deepEqual([h.title, h.decision, h.seconds, h.watched, h.duration], ['Old Film', 'transcode', 3600, 1, 4_000_000])
  assert.equal(get('SELECT username FROM users WHERE user_id=4242')!.username, 'oldtimer')
})

test('a file that is not from Tautulli is refused with a clear message', async () => {
  const { db } = createTautulli(path)
  db.exec('DROP TABLE session_history'); db.close()
  assert.throws(() => inspect('mount'), /not one made by Tautulli/)
  writeFileSync(path, 'hello, I am not a database')
  assert.throws(() => inspect('mount'), /Could not read/)
  assert.equal((await runImport('mount')).state, 'error')
})

test('unmapped columns survive in extra', () => {
  const r = mapRow({ id: 1, started: 10, stopped: 20, user_id: 1, media_type: 'movie', profile: 'Fancy' }, { video_framerate: '24p', video_bit_depth: 10 }, { tagline: 'Hm.', title: 'X' })
  assert.deepEqual(JSON.parse(r.extra), { video_framerate: '24p', video_bit_depth: 10, tagline: 'Hm.', profile: 'Fancy' })
})

test('config.ini values are read with and without quotes', () => {
  const c = readIni('[PMS]\npms_url = http://192.168.1.2:32400\npms_token = "ab=c\'d"\n[General]\nmovie_watched_percent = 90\n')
  assert.deepEqual([c.pms_url, c.pms_token, c.movie_watched_percent], ['http://192.168.1.2:32400', "ab=c'd", '90'])
})

test('changing the watched threshold re-evaluates history', async () => {
  const { recomputeWatched } = await import('../server/history.ts')
  setSettings({ movie_pct: 95 }); recomputeWatched()
  assert.equal(get('SELECT watched FROM history LIMIT 1')!.watched, 0)
  setSettings({ movie_pct: 85 }); recomputeWatched()
  assert.equal(get('SELECT watched FROM history LIMIT 1')!.watched, 1)
})

test('a second Tautulli database is added in full, and shared rows are not doubled', async () => {
  const make = (starts: number[]) => {
    const { db, add } = createTautulli(path)
    for (const started of starts) addPlay(add, { user: USERS[1]!, item: catalog.movies[0]!, player: PLAYERS[0]!, started, paused: 0, from: 0, to: 600_000, mode: 'direct play' })
    db.close()
  }
  run('DELETE FROM history')
  const t = 1_700_000_000, day = 86400
  make([t, t + day, t + 2 * day, t + 3 * day])
  assert.equal((await runImport('mount')).imported, 4)
  // Restored from an old backup after the first play: same row numbers, other plays.
  make([t, t + 10 * day, t + 11 * day])
  const r = await runImport('mount')
  assert.deepEqual([r.error, r.imported, r.skipped], [undefined, 2, 1])
  assert.deepEqual([(await runImport('mount')).imported, get('SELECT COUNT(DISTINCT started) n FROM history')!.n], [0, 6])
})
