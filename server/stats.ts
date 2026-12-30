import { all, get, now, type Row } from './db.ts'
import { where, type HistoryFilter } from './history.ts'

const PLAYS = 'COUNT(DISTINCT h.ref_id)'
const NAME = "COALESCE(NULLIF(u.friendly_name,''), u.username, h.user)"
const localMidnight = (daysAgo: number) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - daysAgo); return Math.floor(d.getTime() / 1000) }
/** "Last 7 days" means today plus the six before it. 0 means everything. */
export const since = (days: number) => (days > 0 ? localMidnight(days - 1) : undefined)

/* ---------- leaderboards ---------- */

export type Metric = 'plays' | 'seconds'
const order = (m: Metric) => (m === 'seconds' ? 'seconds DESC, plays DESC' : 'plays DESC, seconds DESC')

/** Top titles. Grouped by title rather than rating key, because Plex hands out new keys when a file is replaced. */
function topTitles(type: 'movie' | 'episode' | 'track', by: string, w: { sql: string; args: unknown[] }, limit: number) {
  const [title, key, thumb] = type === 'movie' ? ['h.title', 'rating_key', 'thumb'] : ['h.grandparent_title', 'grandparent_rating_key', 'grandparent_thumb']
  const group = type === 'movie' ? 'h.title, h.year' : 'h.grandparent_title'
  return all(`SELECT g.*, x.${key} rating_key, x.${thumb} thumb, x.art, x.year, x.content_rating, x.section_id, x.guid FROM (
      SELECT ${title} title, ${PLAYS} plays, SUM(h.seconds) seconds, COUNT(DISTINCT h.user_id) users, MAX(h.started) last_play, MAX(h.id) last_id
      FROM history h WHERE ${w.sql} AND h.media_type='${type}' AND COALESCE(h.live,0)=0 AND ${title} IS NOT NULL GROUP BY ${group} ORDER BY ${by} LIMIT ?) g
    JOIN history x ON x.id = g.last_id ORDER BY ${by}`, ...w.args, limit)
}

export function homeStats(o: { days?: number; metric?: Metric; limit?: number } & HistoryFilter) {
  const { days = 30, metric = 'plays', limit = 5, ...f } = o
  const w = where({ ...f, after: f.after ?? since(days) }, 'h.')
  const popular = `users DESC, ${order(metric)}`
  return {
    top_movies: topTitles('movie', order(metric), w, limit),
    popular_movies: topTitles('movie', popular, w, limit),
    top_tv: topTitles('episode', order(metric), w, limit),
    popular_tv: topTitles('episode', popular, w, limit),
    top_music: topTitles('track', order(metric), w, limit),
    popular_music: topTitles('track', popular, w, limit),
    top_users: topUsers(w, metric, limit),
    top_platforms: all(`SELECT COALESCE(h.platform,'Unknown') title, ${PLAYS} plays, SUM(h.seconds) seconds, COUNT(DISTINCT h.user_id) users, MAX(h.started) last_play FROM history h WHERE ${w.sql} GROUP BY 1 ORDER BY ${order(metric)} LIMIT ?`, ...w.args, limit),
    top_libraries: all(`SELECT COALESCE(l.name,'Library '||h.section_id) title, h.section_id, l.type, l.thumb, l.art, ${PLAYS} plays, SUM(h.seconds) seconds, COUNT(DISTINCT h.user_id) users, MAX(h.started) last_play FROM history h LEFT JOIN libraries l USING (section_id) WHERE ${w.sql} AND h.section_id IS NOT NULL GROUP BY h.section_id ORDER BY ${order(metric)} LIMIT ?`, ...w.args, limit),
    last_watched: all(`SELECT h.id, h.full_title title, h.rating_key, COALESCE(h.grandparent_thumb, h.thumb) thumb, h.art, h.started last_play, h.media_type, h.section_id, h.year, h.user_id, ${NAME} user, u.sprite, h.player
      FROM history h LEFT JOIN users u USING (user_id) WHERE ${w.sql} AND h.watched=1 AND h.media_type IN ('movie','episode') ORDER BY h.started DESC LIMIT ?`, ...w.args, limit),
    most_concurrent: concurrency(w),
  }
}
export function topUsers(w: { sql: string; args: unknown[] }, metric: Metric, limit: number) {
  return all(`SELECT h.user_id, ${NAME} title, u.sprite, u.thumb, ${PLAYS} plays, SUM(h.seconds) seconds, MAX(h.started) last_play FROM history h LEFT JOIN users u USING (user_id) WHERE ${w.sql} GROUP BY h.user_id ORDER BY ${order(metric)} LIMIT ?`, ...w.args, limit)
}

/** Sweep over start/stop times to find the busiest moment, overall and per kind of stream. */
export function concurrency(w: { sql: string; args: unknown[] }) {
  const rows = all<{ started: number; stopped: number; decision: string }>(`SELECT h.started, h.stopped, h.decision FROM history h WHERE ${w.sql} AND h.stopped > h.started ORDER BY h.started`, ...w.args)
  const peak = (list: typeof rows) => {
    const ends = list.map(r => r.stopped).sort((a, b) => a - b)
    let e = 0, n = 0, best = 0, at = 0
    for (const r of list) {
      while (e < ends.length && ends[e]! <= r.started) { e++; n-- }
      if (++n > best) { best = n; at = r.started }
    }
    return { count: best, at }
  }
  return { total: peak(rows), direct: peak(rows.filter(r => r.decision === 'direct play')), copy: peak(rows.filter(r => r.decision === 'copy')), transcode: peak(rows.filter(r => r.decision === 'transcode')) }
}

/* ---------- graphs ---------- */

const TYPE = "CASE WHEN h.live=1 THEN 'live' WHEN h.media_type='movie' THEN 'movie' WHEN h.media_type='episode' THEN 'tv' WHEN h.media_type='track' THEN 'music' ELSE 'movie' END"
const DEC = "COALESCE(h.decision,'direct play')"
export const TYPE_SERIES = ['movie', 'tv', 'music', 'live'] as const
export const DECISION_SERIES = ['direct play', 'copy', 'transcode'] as const
const local = (fmt: string) => `strftime('${fmt}', h.started, 'unixepoch', 'localtime')`

export interface Chart { categories: string[]; series: { key: string; data: number[] }[] }
function pivot(rows: Row[], categories: string[], keys: readonly string[]): Chart {
  const at = new Map(categories.map((c, i) => [c, i]))
  const series = keys.map(key => ({ key, data: new Array<number>(categories.length).fill(0) }))
  const byKey = new Map(series.map(s => [s.key, s]))
  for (const r of rows) { const i = at.get(String(r.cat)), s = byKey.get(r.series); if (i !== undefined && s) s.data[i]! += r.v }
  return { categories, series }
}
const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export type GraphName = 'date' | 'month' | 'weekday' | 'hour' | 'platform' | 'user' | 'decision_date' | 'source_resolution' | 'stream_resolution' | 'decision_platform' | 'decision_user' | 'concurrent' | 'heatmap' | 'calendar'

export function graph(name: GraphName, o: { days: number; metric: Metric } & HistoryFilter): Chart {
  const { days, metric, ...f } = o
  const w = where({ ...f, after: f.after ?? since(days) }, 'h.')
  const v = metric === 'seconds' ? 'SUM(h.seconds)' : PLAYS
  const q = (cat: string, series: string, extra = '') => all(`SELECT ${cat} cat, ${series} series, ${v} v FROM history h ${extra} WHERE ${w.sql} GROUP BY 1, 2`, ...w.args)
  const dates = () => {
    const first = days > 0 ? since(days)! : get(`SELECT MIN(h.started) t FROM history h WHERE ${w.sql}`, ...w.args)?.t ?? now()
    const d = new Date(first * 1000), out: string[] = []
    d.setHours(12, 0, 0, 0)
    for (const end = new Date(); d <= end || ymd(d) === ymd(end); d.setDate(d.getDate() + 1)) out.push(ymd(d))
    return out
  }
  const top = (rows: Row[], keys: readonly string[], limit = 10) => {
    const totals = new Map<string, number>()
    for (const r of rows) totals.set(r.cat, (totals.get(r.cat) ?? 0) + r.v)
    return pivot(rows, [...totals].sort((a, b) => b[1] - a[1]).slice(0, limit).map(t => t[0]), keys)
  }
  const RES = (c: string) => `CASE WHEN h.${c} IS NULL OR h.${c}='' THEN 'Unknown' WHEN lower(h.${c})='sd' THEN 'SD' WHEN lower(h.${c})='4k' THEN '4K' WHEN h.${c} GLOB '[0-9]*' AND lower(h.${c}) NOT GLOB '*[pk]' THEN h.${c}||'p' ELSE h.${c} END`
  switch (name) {
    case 'date': return pivot(q(local('%Y-%m-%d'), TYPE), dates(), TYPE_SERIES)
    case 'decision_date': return pivot(q(local('%Y-%m-%d'), DEC), dates(), DECISION_SERIES)
    case 'month': {
      const w12 = where({ ...f, after: undefined }, 'h.'), rows = all(`SELECT ${local('%Y-%m')} cat, ${TYPE} series, ${v} v FROM history h WHERE ${w12.sql} GROUP BY 1,2`, ...w12.args)
      const cats: string[] = [], d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 11)
      for (let i = 0; i < 12; i++, d.setMonth(d.getMonth() + 1)) cats.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`)
      return pivot(rows, cats, TYPE_SERIES)
    }
    case 'weekday': return pivot(q(local('%w'), TYPE), ['1', '2', '3', '4', '5', '6', '0'], TYPE_SERIES)
    case 'hour': return pivot(q(local('%H'), TYPE), Array.from({ length: 24 }, (_, i) => pad(i)), TYPE_SERIES)
    case 'platform': return top(q("COALESCE(h.platform,'Unknown')", TYPE), TYPE_SERIES)
    case 'user': return top(q(NAME, TYPE, 'LEFT JOIN users u USING (user_id)'), TYPE_SERIES)
    case 'decision_platform': return top(q("COALESCE(h.platform,'Unknown')", DEC), DECISION_SERIES)
    case 'decision_user': return top(q(NAME, DEC, 'LEFT JOIN users u USING (user_id)'), DECISION_SERIES)
    case 'source_resolution': return top(q(RES('video_resolution'), DEC).filter(r => r.cat !== 'Unknown'), DECISION_SERIES)
    case 'stream_resolution': return top(q(RES('stream_video_resolution'), DEC).filter(r => r.cat !== 'Unknown'), DECISION_SERIES)
    case 'concurrent': {
      const cats = dates(), data = new Array<number>(cats.length).fill(0), idx = new Map(cats.map((c, i) => [c, i]))
      const rows = all<{ started: number; stopped: number }>(`SELECT h.started, h.stopped FROM history h WHERE ${w.sql} AND h.stopped>h.started ORDER BY h.started`, ...w.args)
      const ends = rows.map(r => r.stopped).sort((a, b) => a - b)
      let e = 0, n = 0
      for (const r of rows) {
        while (e < ends.length && ends[e]! <= r.started) { e++; n-- }
        n++
        const i = idx.get(ymd(new Date(r.started * 1000)))
        if (i !== undefined) data[i] = Math.max(data[i]!, n)
      }
      return { categories: cats, series: [{ key: 'streams', data }] }
    }
    case 'heatmap': {
      const rows = all(`SELECT ${local('%w')} d, ${local('%H')} hr, ${v} v FROM history h WHERE ${w.sql} GROUP BY 1,2`, ...w.args)
      const days = ['1', '2', '3', '4', '5', '6', '0']
      const series = days.map(key => ({ key, data: new Array<number>(24).fill(0) }))
      for (const r of rows) series[days.indexOf(r.d)]!.data[+r.hr] = r.v
      return { categories: Array.from({ length: 24 }, (_, i) => pad(i)), series }
    }
    case 'calendar': {
      const wy = where({ ...f, after: localMidnight(370) }, 'h.')
      const rows = all(`SELECT ${local('%Y-%m-%d')} cat, ${v} v FROM history h WHERE ${wy.sql} GROUP BY 1`, ...wy.args)
      const m = new Map(rows.map(r => [r.cat, r.v])), cats: string[] = []
      for (let i = 370; i >= 0; i--) { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - i); cats.push(ymd(d)) }
      return { categories: cats, series: [{ key: 'total', data: cats.map(c => m.get(c) ?? 0) }] }
    }
  }
}

/* ---------- users, libraries, items ---------- */

/** `rolling` counts back from this very moment, like Tautulli's API does, instead of in calendar days. */
export function watchTimes(f: HistoryFilter, days = [1, 7, 30, 0], rolling = false) {
  return days.map(d => {
    const w = where({ ...f, ...(rolling ? { stopped_after: d > 0 ? now() - d * 86400 : undefined } : { after: since(d) }) }, 'h.')
    const r = get(`SELECT ${PLAYS} plays, COALESCE(SUM(h.seconds),0) seconds FROM history h WHERE ${w.sql}`, ...w.args)!
    return { days: d, plays: r.plays as number, seconds: r.seconds as number }
  })
}
export function players(f: HistoryFilter) {
  const w = where(f, 'h.')
  return all(`SELECT h.player, h.platform, h.product, ${PLAYS} plays, SUM(h.seconds) seconds, MAX(h.started) last_play FROM history h WHERE ${w.sql} GROUP BY h.machine_id, h.player ORDER BY plays DESC LIMIT 12`, ...w.args)
}
export function addresses(f: HistoryFilter) {
  const w = where(f, 'h.')
  return all(`SELECT h.ip, MIN(h.started) first_seen, MAX(h.started) last_seen, ${PLAYS} plays, h.location FROM history h WHERE ${w.sql} AND h.ip IS NOT NULL GROUP BY h.ip ORDER BY last_seen DESC LIMIT 50`, ...w.args)
}
export function viewers(f: HistoryFilter, limit = 25) { return topUsers(where(f, 'h.'), 'plays', limit) }

const LAST = (col: string, id: string) => `LEFT JOIN history lh ON lh.id = (SELECT id FROM history WHERE ${col}=${id} ORDER BY started DESC LIMIT 1)`
export function usersTable() {
  return all(`SELECT x.*, g.plays, COALESCE(g.seconds,0) seconds, lh.started last_seen, lh.full_title last_title, lh.rating_key last_key, lh.player last_player, lh.platform last_platform, lh.ip last_ip
    FROM users x LEFT JOIN (SELECT user_id, COUNT(DISTINCT ref_id) plays, SUM(seconds) seconds FROM history GROUP BY user_id) g USING (user_id) ${LAST('user_id', 'x.user_id')}
    ORDER BY seconds DESC, x.username COLLATE NOCASE`)
}
export function librariesTable() {
  return all(`SELECT x.*, g.plays, COALESCE(g.seconds,0) seconds, lh.started last_seen, lh.full_title last_title, lh.rating_key last_key, COALESCE(lh.grandparent_thumb, lh.thumb) last_thumb
    FROM libraries x LEFT JOIN (SELECT section_id, COUNT(DISTINCT ref_id) plays, SUM(seconds) seconds FROM history GROUP BY section_id) g USING (section_id) ${LAST('section_id', 'x.section_id')}
    ORDER BY x.is_active DESC, seconds DESC, x.name`)
}

export function search(q: string) {
  const s = `%${q.replace(/[\\%_]/g, '\\$&')}%`
  return {
    users: all(`SELECT user_id, COALESCE(NULLIF(friendly_name,''), username) title, sprite FROM users WHERE friendly_name LIKE ?1 ESCAPE '\\' OR username LIKE ?1 ESCAPE '\\' LIMIT 5`, s),
    items: all(`SELECT * FROM (
        SELECT grandparent_title title, MAX(grandparent_rating_key) rating_key, NULL year, CASE media_type WHEN 'track' THEN 'artist' ELSE 'show' END type, grandparent_thumb thumb, COUNT(DISTINCT ref_id) plays FROM history WHERE grandparent_title LIKE ?1 ESCAPE '\\' GROUP BY grandparent_title
        UNION ALL SELECT title, MAX(rating_key), year, 'movie', thumb, COUNT(DISTINCT ref_id) FROM history WHERE media_type='movie' AND title LIKE ?1 ESCAPE '\\' GROUP BY title, year
        UNION ALL SELECT COALESCE(grandparent_title, title), COALESCE(grandparent_rating_key, rating_key), year, CASE media_type WHEN 'episode' THEN 'show' ELSE media_type END, COALESCE(grandparent_thumb, thumb), 0 FROM recent WHERE COALESCE(grandparent_title, title) LIKE ?1 ESCAPE '\\' GROUP BY 1
      ) GROUP BY title, type ORDER BY plays DESC LIMIT 12`, s),
  }
}
