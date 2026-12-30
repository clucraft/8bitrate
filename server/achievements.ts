import { broadcast, fire } from './core.ts'
import { all, get, insert, tx } from './db.ts'

export interface Achievement { key: string; name: string; text: string; xp: number; icon: string }
/** `sql` yields one row per qualifying event as (user_id, t). The badge is earned at the nth one. */
interface Rule extends Achievement { n: number; sql: string }

const H = 'FROM history h WHERE'
const START = "strftime('%H', h.started, 'unixepoch', 'localtime')"
const DAY = "date(h.started, 'unixepoch', 'localtime')"
/** One event per grouped play, dated by its first part. */
const plays = (cond: string) => `SELECT h.user_id, MIN(h.started) t ${H} ${cond} GROUP BY h.user_id, h.ref_id`
const hours = (n: number) => `SELECT user_id, MIN(started) t FROM (SELECT user_id, started, SUM(seconds) OVER (PARTITION BY user_id ORDER BY started, id) s FROM history) WHERE s >= ${n * 3600} GROUP BY user_id`
/** Runs of consecutive days with at least one play ("gaps and islands"). */
const streak = (n: number) => `SELECT user_id, MIN(t) t FROM (
  SELECT user_id, t, COUNT(*) OVER (PARTITION BY user_id, isle ORDER BY t) len FROM (
    SELECT user_id, t, julianday(d) - ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY d) isle FROM (
      SELECT h.user_id, ${DAY} d, MIN(h.started) t FROM history h GROUP BY 1, 2))) WHERE len >= ${n} GROUP BY user_id`

const RULES: Rule[] = [
  { key: 'coin', name: 'Insert Coin', text: 'Play something for the first time', xp: 10, icon: 'coin', n: 1, sql: plays('1') },
  { key: 'plays100', name: 'Regular', text: '100 plays', xp: 50, icon: 'ticket', n: 100, sql: plays('1') },
  { key: 'plays1000', name: 'Season Ticket', text: '1,000 plays', xp: 250, icon: 'ticket', n: 1000, sql: plays('1') },
  { key: 'hours100', name: 'Couch Cadet', text: '100 hours watched', xp: 100, icon: 'couch', n: 1, sql: hours(100) },
  { key: 'hours500', name: 'Couch Captain', text: '500 hours watched', xp: 250, icon: 'couch', n: 1, sql: hours(500) },
  { key: 'hours2000', name: 'Part of the Furniture', text: '2,000 hours watched', xp: 1000, icon: 'couch', n: 1, sql: hours(2000) },
  { key: 'owl', name: 'Night Owl', text: '25 plays started between midnight and 5', xp: 75, icon: 'moon', n: 25, sql: plays(`${START} BETWEEN '00' AND '04'`) },
  { key: 'lark', name: 'Early Bird', text: '25 plays started between 5 and 8 in the morning', xp: 75, icon: 'sun', n: 25, sql: plays(`${START} BETWEEN '05' AND '07'`) },
  { key: 'binge', name: 'Just One More', text: '6 episodes of one show in a day', xp: 50, icon: 'tv', n: 1, sql: `SELECT h.user_id, MAX(h.started) t ${H} h.media_type='episode' GROUP BY h.user_id, h.grandparent_title, ${DAY} HAVING COUNT(DISTINCT h.rating_key) >= 6` },
  { key: 'megabinge', name: 'Season Speedrun', text: '12 episodes of one show in a day', xp: 150, icon: 'tv', n: 1, sql: `SELECT h.user_id, MAX(h.started) t ${H} h.media_type='episode' GROUP BY h.user_id, h.grandparent_title, ${DAY} HAVING COUNT(DISTINCT h.rating_key) >= 12` },
  { key: 'marathon', name: 'Marathon', text: '10 hours watched in one day', xp: 150, icon: 'flame', n: 1, sql: `SELECT h.user_id, MAX(h.started) t ${H} 1 GROUP BY h.user_id, ${DAY} HAVING SUM(h.seconds) >= 36000` },
  { key: 'streak7', name: 'On a Roll', text: 'Watch something 7 days in a row', xp: 50, icon: 'bolt', n: 1, sql: streak(7) },
  { key: 'streak30', name: 'Unbroken', text: 'Watch something 30 days in a row', xp: 300, icon: 'bolt', n: 1, sql: streak(30) },
  { key: 'double', name: 'Double Feature', text: 'Finish 2 movies in one day', xp: 40, icon: 'film', n: 1, sql: `SELECT h.user_id, MAX(h.started) t ${H} h.media_type='movie' AND h.watched=1 GROUP BY h.user_id, ${DAY} HAVING COUNT(DISTINCT h.rating_key) >= 2` },
  { key: 'credits', name: 'Stayed for the Credits', text: 'Finish 50 different movies', xp: 150, icon: 'film', n: 50, sql: `SELECT h.user_id, MIN(h.started) t ${H} h.media_type='movie' AND h.watched=1 GROUP BY h.user_id, h.title, h.year` },
  { key: 'comfort', name: 'Comfort Food', text: 'Play the same movie 5 times', xp: 60, icon: 'heart', n: 1, sql: `SELECT h.user_id, MAX(h.started) t ${H} h.media_type='movie' GROUP BY h.user_id, h.title, h.year HAVING COUNT(DISTINCT h.ref_id) >= 5` },
  { key: 'snack', name: 'Snack Run', text: 'Pause for over 30 minutes and still come back', xp: 20, icon: 'pause', n: 1, sql: plays('h.paused >= 1800') },
  { key: 'devices', name: 'Any Screen Will Do', text: 'Watch on 5 different players', xp: 60, icon: 'gamepad', n: 5, sql: `SELECT h.user_id, MIN(h.started) t ${H} h.machine_id IS NOT NULL GROUP BY h.user_id, h.machine_id` },
  { key: 'decades', name: 'Time Traveller', text: 'Movies from 6 different decades', xp: 100, icon: 'hourglass', n: 6, sql: `SELECT h.user_id, MIN(h.started) t ${H} h.media_type='movie' AND h.year > 1880 GROUP BY h.user_id, h.year / 10` },
  { key: 'purist', name: 'Purist', text: '100 direct plays', xp: 75, icon: 'gem', n: 100, sql: plays("h.decision='direct play' AND h.media_type<>'track'") },
  { key: 'boiler', name: 'Boiler Room', text: '100 transcodes. The server felt that', xp: 25, icon: 'chimney', n: 100, sql: plays("h.decision='transcode'") },
  { key: 'jukebox', name: 'Jukebox', text: '250 tracks played', xp: 75, icon: 'music', n: 250, sql: plays("h.media_type='track'") },
  { key: 'uhd', name: 'Pixel Peeper', text: '25 plays in untouched 4K', xp: 100, icon: 'star', n: 25, sql: plays("h.video_resolution='4k' AND h.decision='direct play'") },
]
export const ACHIEVEMENTS: Achievement[] = RULES.map(({ n: _n, sql: _s, ...a }) => a)
const XP = new Map(RULES.map(r => [r.key, r.xp]))

/** Hand out everything that has been earned. `quiet` is used after an import, so years of history don't cause an alert storm. */
export function awardAchievements(quiet = false) {
  const fresh: { user_id: number; key: string }[] = []
  tx(() => {
    for (const r of RULES) {
      const rows = all(`SELECT user_id, t FROM (SELECT user_id, t, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY t) n FROM (${r.sql})) WHERE n=${r.n} AND user_id IS NOT NULL AND user_id<>0`)
      for (const x of rows) {
        if (get('SELECT 1 FROM achievements WHERE user_id=? AND key=?', x.user_id, r.key)) continue
        insert('achievements', { user_id: x.user_id, key: r.key, earned: x.t })
        fresh.push({ user_id: x.user_id, key: r.key })
      }
    }
  })
  if (!quiet) for (const f of fresh) {
    const a = ACHIEVEMENTS.find(x => x.key === f.key)!, u = get("SELECT COALESCE(NULLIF(friendly_name,''), username) n, sprite FROM users WHERE user_id=?", f.user_id)
    fire('achievement', { user_id: f.user_id, user: u?.n ?? 'Someone', achievement: a.name, achievement_text: a.text })
    broadcast('achievement', { user_id: f.user_id, user: u?.n, sprite: u?.sprite ?? 0, ...a })
  }
  return fresh.length
}

/** 1 XP per 5 minutes watched plus badge bonuses. Each level needs a little more than the last. */
export function level(xp: number) {
  const at = (l: number) => 25 * (l - 1) * l
  let l = 1
  while (at(l + 1) <= xp) l++
  return { level: l, xp, into: xp - at(l), need: at(l + 1) - at(l) }
}

export function scoreboard() {
  const badges = Map.groupBy(all<{ user_id: number; key: string; earned: number }>('SELECT * FROM achievements ORDER BY earned'), a => a.user_id)
  return all(`SELECT u.user_id, COALESCE(NULLIF(u.friendly_name,''), u.username) name, u.sprite, COUNT(DISTINCT h.ref_id) plays, SUM(h.seconds) seconds, MAX(h.started) last_seen
    FROM users u JOIN history h USING (user_id) WHERE u.user_id<>0 GROUP BY u.user_id`).map(u => {
    const mine = badges.get(u.user_id) ?? []
    return { ...u, badges: mine.map(({ key, earned }) => ({ key, earned })), ...level(Math.floor(u.seconds / 300) + mine.reduce((n, b) => n + (XP.get(b.key) ?? 0), 0)) } as any
  }).sort((a, b) => b.xp - a.xp)
}
