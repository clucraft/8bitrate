import { cfg } from './core.ts'
import { all, get, HISTORY_COLUMNS, insert, int, run, tx, type HistoryRow, type Row } from './db.ts'

export function threshold(mediaType: string) {
  return (mediaType === 'movie' ? cfg.movie_pct : mediaType === 'track' ? cfg.music_pct : cfg.tv_pct) / 100
}
export const isWatched = (mediaType: string, offset: number, duration: number) => duration > 0 && offset >= threshold(mediaType) * duration

/** Re-evaluate every row after the "counts as watched" percentages change. */
export function recomputeWatched() {
  run(`UPDATE history SET watched = CASE WHEN duration > 0 AND view_offset >= duration * (CASE media_type WHEN 'movie' THEN ? WHEN 'track' THEN ? ELSE ? END) / 100.0 THEN 1 ELSE 0 END`,
    cfg.movie_pct, cfg.music_pct, cfg.tv_pct)
}

/** Store a finished play and join it to the previous one when someone simply resumed. */
export function writePlay(values: Row): number {
  const row: Row = {}
  for (const c of HISTORY_COLUMNS) if (values[c] !== undefined) row[c] = values[c]
  row.seconds = Math.max(0, int(row.stopped) - int(row.started) - int(row.paused))
  row.watched = Number(isWatched(row.media_type, int(row.view_offset), int(row.duration)))
  return tx(() => {
    const id = insert('history', row)
    const prev = row.live
      ? get(`SELECT ref_id, 0 watched, guid, 0 view_offset FROM history WHERE user_id=? AND id<? AND live=1 AND started>? ORDER BY id DESC LIMIT 1`, row.user_id, id, row.stopped - 86400)
      : get('SELECT ref_id, watched, guid, view_offset FROM history WHERE user_id=? AND rating_key=? AND id<? ORDER BY started DESC, id DESC LIMIT 1', row.user_id, row.rating_key, id)
    const resumed = prev && !prev.watched && prev.view_offset <= int(row.view_offset) && (row.live ? prev.guid === row.guid : !(prev.guid && row.guid && prev.guid !== row.guid))
    run('UPDATE history SET ref_id=? WHERE id=?', resumed ? prev.ref_id : id, id)
    return id
  })
}

export interface HistoryFilter {
  user_id?: string; section_id?: string; media_type?: string; decision?: string; rating_key?: string; parent_rating_key?: string
  grandparent_rating_key?: string; any_key?: string; platform?: string; search?: string; after?: number; stopped_after?: number; before?: number; ref_id?: string; guid?: string; watched?: string
}
const list = (s: string) => s.split(',').map(x => x.trim()).filter(Boolean)

export function where(f: HistoryFilter, prefix = '') {
  const sql: string[] = ['1'], args: unknown[] = []
  const inList = (col: string, v?: string, numeric = true) => {
    if (!v) return
    const l = list(v)
    sql.push(`${prefix}${col} IN (${l.map(() => '?').join(',')})`)
    args.push(...(numeric ? l.map(x => int(x, -1)) : l))
  }
  inList('user_id', f.user_id); inList('section_id', f.section_id); inList('ref_id', f.ref_id)
  inList('rating_key', f.rating_key); inList('parent_rating_key', f.parent_rating_key); inList('grandparent_rating_key', f.grandparent_rating_key)
  if (f.media_type) {
    if (f.media_type === 'live') sql.push(`${prefix}live=1`)
    else { inList('media_type', f.media_type, false); sql.push(`COALESCE(${prefix}live,0)=0`) }
  }
  inList('decision', f.decision, false); inList('platform', f.platform, false); inList('guid', f.guid, false)
  if (f.any_key) { const k = int(f.any_key); sql.push(`(${prefix}rating_key=? OR ${prefix}parent_rating_key=? OR ${prefix}grandparent_rating_key=?)`); args.push(k, k, k) }
  if (f.watched) { sql.push(`${prefix}watched=?`); args.push(int(f.watched)) }
  if (f.after) { sql.push(`${prefix}started>=?`); args.push(f.after) }
  if (f.stopped_after) { sql.push(`${prefix}stopped>=?`); args.push(f.stopped_after) }
  if (f.before) { sql.push(`${prefix}started<?`); args.push(f.before) }
  if (f.search) {
    const s = `%${f.search.replace(/[\\%_]/g, '\\$&')}%`
    sql.push(`(${prefix}full_title LIKE ? ESCAPE '\\' OR ${prefix}player LIKE ? ESCAPE '\\' OR ${prefix}user LIKE ? ESCAPE '\\' OR ${prefix}ip LIKE ? ESCAPE '\\' OR ${prefix}user_id IN (SELECT user_id FROM users WHERE friendly_name LIKE ? ESCAPE '\\'))`)
    args.push(s, s, s, s, s)
  }
  return { sql: sql.join(' AND '), args }
}

const SORT_SQL: Record<string, string> = {
  // By the latest sitting: something begun months ago and resumed today belongs at the top.
  started: 'g.last_started', stopped: 'g.stopped', seconds: 'g.seconds', paused: 'g.paused', full_title: 'h.full_title COLLATE NOCASE',
  user: 'COALESCE(u.friendly_name, u.username, h.user) COLLATE NOCASE', player: 'h.player COLLATE NOCASE', platform: 'h.platform COLLATE NOCASE', product: 'h.product COLLATE NOCASE', ip: 'h.ip', percent: 'percent',
}

const LIST_COLS = `h.ref_id, h.media_type, h.live, h.rating_key, h.parent_rating_key, h.grandparent_rating_key, h.title, h.parent_title, h.grandparent_title, h.full_title,
  h.original_title, h.media_index, h.parent_media_index, h.year, h.thumb, h.parent_thumb, h.grandparent_thumb, h.user_id, h.ip, h.location, h.player, h.product, h.platform, h.machine_id,
  h.section_id, h.guid, h.secure, h.relayed, h.originally_available_at, h.source`

export function queryHistory(f: HistoryFilter, o: { grouped?: boolean; sort?: string; dir?: string; offset?: number; limit?: number } = {}) {
  const w = where(f, 'h.')
  const grouped = o.grouped !== false
  const sort = o.sort && o.sort in SORT_SQL ? o.sort : 'started', dir = o.dir === 'asc' ? 'ASC' : 'DESC'
  const limit = Math.min(Math.max(o.limit ?? 25, 1), 5000), offset = Math.max(o.offset ?? 0, 0)
  const groups = grouped
    ? `SELECT MAX(h.id) id, MIN(h.started) started, MAX(h.started) last_started, MAX(h.stopped) stopped, SUM(h.seconds) seconds, SUM(h.paused) paused, COUNT(*) parts, GROUP_CONCAT(h.id) ids,
        MAX(h.watched) watched, MAX(h.view_offset) reached, MAX(CASE h.decision WHEN 'transcode' THEN 2 WHEN 'copy' THEN 1 ELSE 0 END) worst
       FROM history h WHERE ${w.sql} GROUP BY h.ref_id`
    : `SELECT h.id, h.started, h.started last_started, h.stopped, h.seconds, h.paused, 1 parts, h.id ids, h.watched, h.view_offset reached,
        CASE h.decision WHEN 'transcode' THEN 2 WHEN 'copy' THEN 1 ELSE 0 END worst FROM history h WHERE ${w.sql}`
  // Aggregate first, then join the newest row of each group for its descriptive columns.
  const rows = all(`SELECT g.id, g.started, g.last_started, g.stopped, g.seconds, g.paused, g.parts, g.ids, g.watched, ${LIST_COLS},
      CASE g.worst WHEN 2 THEN 'transcode' WHEN 1 THEN 'copy' ELSE 'direct play' END decision,
      CASE WHEN h.duration > 0 THEN MIN(100, ROUND(g.reached * 100.0 / h.duration)) ELSE 0 END percent,
      COALESCE(NULLIF(u.friendly_name,''), u.username, h.user) user, u.sprite
    FROM (${groups}) g JOIN history h ON h.id = g.id LEFT JOIN users u ON u.user_id = h.user_id
    ORDER BY ${SORT_SQL[sort]} ${dir}, g.id ${dir} LIMIT ? OFFSET ?`, ...w.args, limit, offset)
  const total = get(`SELECT COUNT(${grouped ? 'DISTINCT h.ref_id' : '*'}) n, COALESCE(SUM(h.seconds),0) secs FROM history h WHERE ${w.sql}`, ...w.args)!
  return { rows, total: total.n as number, seconds: total.secs as number }
}

export const historyRow = (id: number) => get<HistoryRow & { friendly_name: string }>(
  'SELECT h.*, COALESCE(u.friendly_name, u.username, h.user) friendly_name, u.sprite FROM history h LEFT JOIN users u ON u.user_id=h.user_id WHERE h.id=?', id)

export function deleteHistory(ids: number[]) {
  if (!ids.length) return 0
  const marks = ids.map(() => '?').join(',')
  return tx(() => {
    const refs = all(`SELECT DISTINCT ref_id FROM history WHERE id IN (${marks})`, ...ids)
    const n = Number(run(`DELETE FROM history WHERE id IN (${marks})`, ...ids).changes)
    // If the leading row of a group went away, its survivors need a new leader.
    for (const { ref_id } of refs) run('UPDATE history SET ref_id=(SELECT MIN(id) FROM history WHERE ref_id=?) WHERE ref_id=?', ref_id, ref_id)
    return n
  })
}
