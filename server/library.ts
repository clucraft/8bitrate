import { broadcast, cfg, fire, log, setSettings } from './core.ts'
import { all, get, int, now, run, tx, upsert } from './db.ts'
import { metaColumns } from './plex/normalize.ts'
import { pms, testServer } from './plex/pms.ts'
import { account, friends } from './plex/tv.ts'

/* ---------- users and libraries ---------- */

export async function syncUsers() {
  const me = await account()
  setSettings({ plex_admin_id: me.user_id })
  const list = [{ ...me, is_home: 1, is_restricted: 0, is_admin: 1 }, ...(await friends()).map(f => ({ ...f, is_admin: 0 }))]
  tx(() => {
    run('UPDATE users SET is_active=0')
    for (const u of list) {
      // Keep a friendly name or address the admin chose; refresh everything that comes from Plex.
      const own = get('SELECT email_custom FROM users WHERE user_id=?', u.user_id)?.email_custom
      upsert('users', 'user_id', { ...u, is_active: 1 }, ['username', ...(own ? [] : ['email']), 'thumb', 'is_admin', 'is_home', 'is_restricted', 'is_active'])
      run("UPDATE users SET friendly_name=? WHERE user_id=? AND COALESCE(friendly_name,'')=''", u.friendly_name, u.user_id)
    }
  })
  return list.length
}

const TYPE_NUM: Record<string, [number, number?, number?]> = { movie: [1], show: [2, 3, 4], artist: [8, 9, 10], photo: [13] }
export async function syncLibraries() {
  const dirs: any[] = (await pms('/library/sections')).Directory ?? []
  // Plex answers with an empty list while it is still starting up.
  if (!dirs.length && get('SELECT 1 FROM libraries WHERE is_active=1')) throw new Error('Plex returned no libraries')
  const rows = await Promise.all(dirs.map(async d => {
    const count = async (type?: number) => type === undefined ? null
      : int((await pms(`/library/sections/${d.key}/all`, { type, 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 0 }).catch(() => ({}))).totalSize)
    const t = TYPE_NUM[d.type] ?? []
    const [c, p, ch] = await Promise.all([count(t[0]), count(t[1]), count(t[2])])
    return { section_id: int(d.key), name: d.title, type: d.type, agent: d.agent, thumb: d.thumb, art: d.art, count: c, parent_count: p, child_count: ch, is_active: 1 }
  }))
  tx(() => {
    run('UPDATE libraries SET is_active=0')
    for (const r of rows) upsert('libraries', 'section_id', r)
  })
  return rows.length
}

export async function syncAll() {
  if (!cfg.plex_url || !cfg.plex_token) return
  await testServer(cfg.plex_url, cfg.plex_token, cfg.plex_verify_tls).then(setSettings).catch(e => log.warn(e.message))
  await syncUsers().catch(e => log.warn('Could not refresh users:', e.message))
  await syncLibraries().catch(e => log.warn('Could not refresh libraries:', e.message))
  await syncRecent().catch(e => log.warn('Could not refresh recently added:', e.message))
  broadcast('library')
}

/* ---------- recently added ---------- */

const LEAF: Record<string, number> = { movie: 1, show: 4, artist: 9 }
/** Walk a library newest-first until items are older than `since`. */
export async function addedSince(section: { section_id: number; type: string }, since: number, max = 1000): Promise<any[]> {
  const type = LEAF[section.type]
  if (!type) return []
  const out: any[] = []
  for (let start = 0; start < max; start += 100) {
    const page: any[] = (await pms(`/library/sections/${section.section_id}/all`, { type, sort: 'addedAt:desc', 'X-Plex-Container-Start': start, 'X-Plex-Container-Size': 100 })).Metadata ?? []
    const fresh = page.filter(m => int(m.addedAt) >= since)
    out.push(...fresh.map(m => ({ ...m, librarySectionID: section.section_id })))
    if (page.length < 100 || fresh.length < page.length) break
  }
  return out
}

let syncTimer: NodeJS.Timeout | undefined
/** Plex reports every single file of a season. Wait until a batch has settled before looking. */
export function scheduleRecentSync() {
  clearTimeout(syncTimer)
  syncTimer = setTimeout(() => void syncRecent().catch(e => log.warn('Recently added:', e.message)), 20_000)
}

export async function syncRecent() {
  const first = !get('SELECT 1 FROM recent LIMIT 1')
  const newest = get('SELECT MAX(added_at) t FROM recent')?.t ?? 0
  const since = first ? now() - 90 * 86400 : Math.min(newest, now()) - 3 * 86400
  const libs = all<{ section_id: number; type: string }>('SELECT section_id, type FROM libraries WHERE is_active=1')
  let added = 0
  for (const lib of libs) {
    const items = await addedSince(lib, since, first ? 500 : 1000)
    tx(() => {
      for (const m of items) {
        const c = metaColumns(m)
        if (get('SELECT 1 FROM recent WHERE rating_key=?', c.rating_key)) continue
        added++
        upsert('recent', 'rating_key', {
          rating_key: c.rating_key, added_at: int(m.addedAt), section_id: lib.section_id, media_type: c.media_type, parent_rating_key: c.parent_rating_key, grandparent_rating_key: c.grandparent_rating_key,
          title: c.title, parent_title: c.parent_title, grandparent_title: c.grandparent_title, media_index: c.media_index, parent_media_index: c.parent_media_index, year: c.year,
          thumb: c.thumb, parent_thumb: c.parent_thumb, grandparent_thumb: c.grandparent_thumb, art: c.art, summary: m.summary, duration: c.duration, notified: Number(first),
        })
      }
    })
  }
  if (added) { log.info(`${added} new item${added > 1 ? 's' : ''} in the library`); broadcast('library') }
  return added
}

/** Send one alert per movie, album or show, however many episodes arrived together. */
export function announceRecent() {
  const pending = all(`SELECT r.*, l.name library_name, l.do_notify FROM recent r LEFT JOIN libraries l USING (section_id) WHERE notified=0 AND added_at<=? ORDER BY added_at`, now() - cfg.recent_delay)
  if (!pending.length) return
  const groups = new Map<string, any[]>()
  for (const r of pending) {
    const k = r.media_type === 'episode' ? `s${r.grandparent_rating_key}` : `i${r.rating_key}`
    groups.set(k, [...(groups.get(k) ?? []), r])
  }
  run(`UPDATE recent SET notified=1 WHERE rating_key IN (${pending.map(() => '?').join(',')})`, ...pending.map(p => p.rating_key))
  for (const g of groups.values()) {
    const r = g[0]
    if (r.do_notify === 0 || now() - r.added_at > 2 * 86400) continue
    const eps = r.media_type === 'episode' ? episodeRange(g) : ''
    fire('recently_added', { ...r, count: g.length, episodes: eps, full_title: r.media_type === 'episode' ? `${r.grandparent_title} ${eps}` : r.media_type === 'album' ? `${r.parent_title} - ${r.title}` : r.title })
  }
}

const p2 = (n: number) => String(n).padStart(2, '0')
/** [1,2,3,5] -> "01-03, 05" */
export function ranges(nums: number[]) {
  const s = [...new Set(nums)].sort((a, b) => a - b)
  const out: string[] = []
  for (let i = 0; i < s.length; i++) {
    const a = s[i]!
    while (s[i + 1] === s[i]! + 1) i++
    out.push(a === s[i] ? p2(a) : `${p2(a)}-${p2(s[i]!)}`)
  }
  return out.join(', ')
}
export function episodeRange(eps: { parent_media_index: number; media_index: number }[]) {
  const seasons = Map.groupBy(eps, e => e.parent_media_index ?? 0)
  return [...seasons].sort((a, b) => a[0] - b[0]).map(([s, e]) => `S${p2(s)} E${ranges(e.map(x => x.media_index ?? 0))}`).join(' · ')
}
