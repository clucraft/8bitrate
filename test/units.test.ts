import './setup.ts'
import assert from 'node:assert/strict'
import { inflateSync } from 'node:zlib'
import { test } from 'node:test'
import { critter, ICONS } from '../shared/pixels.ts'

const { parseCron } = await import('../server/cron.ts')
const { ranges, episodeRange } = await import('../server/library.ts')
const { appIcon, emailBanner } = await import('../server/png.ts')
const { passes } = await import('../server/notify.ts')
const { insert, run } = await import('../server/db.ts')
const { awardAchievements, level } = await import('../server/achievements.ts')
const { concurrency } = await import('../server/stats.ts')

const next = (e: string, from: Date) => parseCron(e).next(from)!.toString()
test('cron: next run', () => {
  const wed = new Date(2026, 11, 30, 10, 15, 30)
  assert.equal(next('0 9 * * 5', wed), new Date(2027, 0, 1, 9, 0).toString())
  assert.equal(next('0 0 * * 0', wed), new Date(2027, 0, 3, 0, 0).toString())
  assert.equal(next('0 0 * * 7', wed), new Date(2027, 0, 3, 0, 0).toString())
  assert.equal(next('*/20 * * * *', wed), new Date(2026, 11, 30, 10, 20).toString())
  assert.equal(next('30 8 1 * *', wed), new Date(2027, 0, 1, 8, 30).toString())
  assert.equal(next('0 6 * * mon-fri', new Date(2027, 0, 1, 7)), new Date(2027, 0, 4, 6).toString())
  assert.equal(next('0 0 29 2 *', wed), new Date(2028, 1, 29).toString())
  assert.equal(parseCron('0 0 31 2 *').next(wed), null)
})
test('cron: nonsense is refused', () => { for (const e of ['', '* * * *', '61 * * * *', '* 25 * * *', 'x * * * *', '5-1 * * * *', '*/0 * * * *']) assert.throws(() => parseCron(e), Error, e) })

test('episode ranges read naturally', () => {
  assert.equal(ranges([3, 1, 2, 5, 5, 9, 10]), '01-03, 05, 09-10')
  assert.equal(episodeRange([{ parent_media_index: 2, media_index: 1 }, { parent_media_index: 1, media_index: 12 }, { parent_media_index: 2, media_index: 2 }]), 'S01 E12 · S02 E01-02')
})

test('PNG output is structurally valid', () => {
  for (const png of [emailBanner("Pat's Plex Ünïcode", 5), appIcon(12)]) {
    assert.equal(png.subarray(1, 4).toString(), 'PNG')
    const w = png.readUInt32BE(16), h = png.readUInt32BE(20), len = png.readUInt32BE(33)
    assert.equal(inflateSync(png.subarray(41, 41 + len)).length, (w * 3 + 1) * h)
  }
})
test('sprites are 12x12, symmetrical where expected and stable per user', () => {
  for (const [k, i] of Object.entries(ICONS)) { assert.equal(i.length, 12, `${k} rows`); for (const r of i) assert.equal(r.length, 12, `${k}: "${r}"`) }
  for (let u = 0; u < 200; u++) { const g = critter(u); assert.equal(g.length, 12); for (const r of g) { assert.equal(r.length, 12); assert.deepEqual(r, r.toReversed()) } }
  assert.deepEqual(critter(1001), critter(1001))
  assert.notDeepEqual(critter(1001, 1), critter(1001))
})

test('alert conditions', () => {
  const p = { user: 'Pat', decision: 'transcode', percent: 40 }
  const c = (field: string, op: any, value: string) => ({ field, op, value })
  assert.ok(passes({ logic: 'all', conditions: [] }, p))
  assert.ok(passes({ logic: 'all', conditions: [c('user', 'is', 'theo, pat'), c('percent', 'gt', '30')] }, p))
  assert.ok(!passes({ logic: 'all', conditions: [c('user', 'is_not', 'pat')] }, p))
  assert.ok(passes({ logic: 'any', conditions: [c('user', 'is', 'x'), c('decision', 'contains', 'trans')] }, p))
})

test('achievements: thresholds, streaks, no doubles', () => {
  const day = 86400, t0 = Math.floor(new Date(2026, 0, 1, 20).getTime() / 1000)
  const play = (user_id: number, d: number, extra = {}) => { const id = insert('history', { user_id, started: t0 + d * day, stopped: t0 + d * day + 3600, seconds: 3600, media_type: 'movie', title: `T${d}`, year: 1950 + d, rating_key: d, watched: 1, decision: 'direct play', ...extra }); run('UPDATE history SET ref_id=id WHERE id=?', id) }
  run("INSERT INTO users (user_id, username) VALUES (1,'a'),(2,'b')")
  for (let d = 0; d < 7; d++) play(1, d)
  for (let d = 0; d < 12; d += 2) play(2, d)
  assert.ok(awardAchievements(true) > 0)
  assert.equal(awardAchievements(true), 0)
  const has = (u: number, k: string) => !!run('UPDATE achievements SET key=key WHERE user_id=? AND key=?', u, k).changes
  assert.ok(has(1, 'coin') && has(1, 'streak7')); assert.ok(has(2, 'coin') && !has(2, 'streak7')); assert.ok(!has(1, 'plays100'))
})
test('levels grow and never lose progress', () => {
  let prev = 0
  for (let xp = 0; xp < 5000; xp += 7) { const l = level(xp); assert.ok(l.level >= prev && l.into >= 0 && l.into < l.need); prev = l.level }
})
test('concurrency counts overlaps, not touching ends', () => {
  run('DELETE FROM history')
  for (const [a, b, d] of [[0, 100, 'transcode'], [50, 150, 'direct play'], [100, 200, 'direct play'], [120, 130, 'copy']] as const) insert('history', { started: a, stopped: b, decision: d })
  const c = concurrency({ sql: '1', args: [] })
  assert.deepEqual([c.total.count, c.total.at, c.direct.count, c.transcode.count], [3, 120, 2, 1])
})
