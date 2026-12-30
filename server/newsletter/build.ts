import { cfg } from '../core.ts'
import { all, get, int, now } from '../db.ts'
import { addedSince, episodeRange } from '../library.ts'
import { itemUrl, pms } from '../plex/pms.ts'
import { where } from '../history.ts'
import { homeStats } from '../stats.ts'

export interface NewsletterConfig {
  subject: string
  intro: string
  /** Library ids to include. Empty means all of them. */
  libraries: number[]
  window_days: number
  recipients: string[]
  user_ids: number[]
  all_users: boolean
  skip_empty: boolean
  show_summaries: boolean
  show_top: boolean
  show_stats: boolean
}
export const NEWSLETTER_DEFAULTS: NewsletterConfig = {
  subject: 'New on {server_name}: {summary}', intro: '', libraries: [], window_days: 7, recipients: [], user_ids: [], all_users: false,
  skip_empty: true, show_summaries: true, show_top: true, show_stats: true,
}

export interface Entry { rating_key: number; title: string; sub: string; meta: string[]; summary: string; thumb: string | null; url: string; detail?: string }
export interface Issue {
  start: number; end: number; server: string
  movies: Entry[]; shows: Entry[]; albums: Entry[]
  counts: { movies: number; shows: number; episodes: number; albums: number }
  top: { title: string; plays: number; users: number; type: 'movie' | 'tv' }[]
  stats: { plays: number; hours: number; viewers: number; busiest: string } | null
}

const minutes = (ms: number) => { const m = Math.round(ms / 60000); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60 ? `${m % 60}m` : ''}`.trim() : m ? `${m}m` : '' }
const tagList = (a: any, n = 3) => (Array.isArray(a) ? a.slice(0, n).map((t: any) => t.tag).join(', ') : '')
const rating = (m: any) => { const r = Number(m.audienceRating ?? m.rating); return r > 0 ? `★ ${r.toFixed(1)}` : '' }

/** Collect everything that was added in the window, straight from Plex. */
export async function buildIssue(c: NewsletterConfig, end = now()): Promise<Issue> {
  const start = end - c.window_days * 86400
  const libs = all<{ section_id: number; type: string }>('SELECT section_id, type FROM libraries WHERE is_active=1').filter(l => !c.libraries.length || c.libraries.includes(l.section_id))
  const movies: any[] = [], episodes: any[] = [], albums: any[] = []
  for (const l of libs) {
    const items = (await addedSince(l, start)).filter(m => int(m.addedAt) <= end)
    if (l.type === 'movie') movies.push(...items)
    else if (l.type === 'show') episodes.push(...items)
    else if (l.type === 'artist') albums.push(...items)
  }
  const byShow = [...Map.groupBy(episodes, e => String(e.grandparentRatingKey))]
  const shows: Entry[] = []
  for (let i = 0; i < byShow.length; i += 6) {
    shows.push(...await Promise.all(byShow.slice(i, i + 6).map(async ([key, eps]) => {
      const show = await pms(`/library/metadata/${key}`).then(m => m.Metadata?.[0] ?? {}).catch(() => ({}))
      const range = episodeRange(eps.map(e => ({ parent_media_index: int(e.parentIndex), media_index: int(e.index) })))
      const one = eps.length === 1 ? eps[0] : null
      return {
        rating_key: int(key), title: show.title ?? eps[0].grandparentTitle, sub: range,
        meta: [show.year, `${eps.length} new episode${eps.length > 1 ? 's' : ''}`, tagList(show.Genre), rating(show)].filter(Boolean).map(String),
        summary: (one ? one.summary : show.summary) ?? '', detail: one ? `"${one.title}"` : undefined, thumb: show.thumb ?? eps[0].grandparentThumb ?? null, url: itemUrl(one ? one.ratingKey : key),
      } satisfies Entry
    })))
  }
  const entry = (m: any, sub: string, meta: (string | number | undefined)[]): Entry => ({ rating_key: int(m.ratingKey), title: m.title, sub, meta: meta.filter(Boolean).map(String), summary: m.summary ?? '', thumb: m.thumb ?? null, url: itemUrl(m.ratingKey) })
  // Titles from a library that was left out must not slip in through the statistics.
  const window = { after: start, before: end, section_id: c.libraries.join(',') || undefined }, w = where(window)
  const h = c.show_top ? homeStats({ days: 0, limit: 3, ...window }) : null
  const s = c.show_stats ? get("SELECT COUNT(DISTINCT ref_id) plays, COALESCE(SUM(seconds),0) secs, COUNT(DISTINCT user_id) viewers FROM history WHERE " + w.sql, ...w.args)! : null
  const busiest = s?.plays ? get("SELECT strftime('%w', started, 'unixepoch', 'localtime') d FROM history WHERE " + w.sql + ' GROUP BY 1 ORDER BY SUM(seconds) DESC LIMIT 1', ...w.args)?.d : null
  return {
    start, end, server: cfg.plex_name || 'Plex',
    movies: movies.map(m => entry(m, '', [m.year, minutes(int(m.duration)), m.contentRating, tagList(m.Genre), rating(m)])),
    shows, albums: albums.map(a => entry(a, a.parentTitle ?? '', [a.year, tagList(a.Genre)])),
    counts: { movies: movies.length, shows: shows.length, episodes: episodes.length, albums: albums.length },
    top: h ? [...h.top_movies.map(x => ({ ...x, type: 'movie' })), ...h.top_tv.map(x => ({ ...x, type: 'tv' }))].sort((a: any, b: any) => b.plays - a.plays).slice(0, 5).map((x: any) => ({ title: x.title, plays: x.plays, users: x.users, type: x.type })) : [],
    stats: s?.plays ? { plays: s.plays, hours: Math.round(s.secs / 3600), viewers: s.viewers, busiest: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][+busiest!]! } : null,
  }
}
export const isEmpty = (i: Issue) => !i.movies.length && !i.shows.length && !i.albums.length

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
export const summaryLine = (i: Issue) => [i.counts.movies && plural(i.counts.movies, 'movie'), i.counts.episodes && plural(i.counts.episodes, 'episode'), i.counts.albums && plural(i.counts.albums, 'album')].filter(Boolean).join(', ') || 'nothing new this time'
export const shortDate = (t: number, year = false) => new Date(t * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}) })
export const fill = (s: string, i: Issue) => {
  const v: Record<string, string> = { server_name: i.server, summary: summaryLine(i), start_date: shortDate(i.start, true), end_date: shortDate(i.end, true), movie_count: String(i.counts.movies), show_count: String(i.counts.shows), episode_count: String(i.counts.episodes), album_count: String(i.counts.albums) }
  return s.replace(/\{(\w+)\}/g, (m, k) => v[k] ?? m)
}
