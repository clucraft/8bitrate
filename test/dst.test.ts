process.env.TZ = 'Europe/Berlin'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseCron } from '../server/cron.ts'

/** Every run between two moments, given as UTC. */
const runs = (expr: string, from: string, to: string) => {
  const out: string[] = [], c = parseCron(expr), end = new Date(to)
  for (let d = new Date(from); ;) { const n = c.next(d); if (!n || n > end) return out; assert.ok(n > d, 'must move forward'); out.push(n.toISOString().slice(0, 16)); d = n }
}
test('autumn: an hour that happens twice is used once', () => {
  assert.deepEqual(runs('30 2 * * 0', '2026-10-24T12:00Z', '2026-10-26T12:00Z'), ['2026-10-25T00:30'])
  assert.equal(parseCron('30 2 * * 0').next(new Date('2026-10-25T01:10Z'))!.toISOString().slice(0, 16), '2026-11-01T01:30')
})
test('spring: an hour that is skipped still runs', () => assert.deepEqual(runs('30 2 * * 0', '2026-03-28T12:00Z', '2026-03-30T12:00Z'), ['2026-03-29T01:30']))
test('ordinary times keep their place on the clock', () => assert.deepEqual(runs('0 9 * * 5', '2026-10-20T00:00Z', '2026-11-01T00:00Z'), ['2026-10-23T07:00', '2026-10-30T08:00']))
