/**
 * Speaks enough of Tautulli's v2 API that dashboards and request managers keep working
 * after nothing but a URL change. Written from the public API docs; shapes and the
 * string-typed numbers in get_activity follow Tautulli on purpose.
 */
import type { Hono } from 'hono'
import { safeEqual } from '../auth.ts'
import { cfg, log } from '../core.ts'
import { all, get, int, type Row } from '../db.ts'
import { VERSION } from '../env.ts'
import { queryHistory, type HistoryFilter } from '../history.ts'
import { image, imageType } from '../images.ts'
import { syncLibraries, syncUsers } from '../library.ts'
import { activity, server, terminate } from '../monitor.ts'
import { geo } from '../plex/tv.ts'
import { graph, homeStats, librariesTable, players, usersTable, viewers, watchTimes, type GraphName, type Metric } from '../stats.ts'

const COMPAT_VERSION = 'v2.15.0'
const s = (v: unknown) => (v === null || v === undefined ? '' : String(v))
const span = (n: number) => { const d = Math.floor(n / 86400), h = Math.floor((n % 86400) / 3600), m = Math.floor((n % 3600) / 60); return [d && `${d} day${d > 1 ? 's' : ''}`, h && `${h} hr${h > 1 ? 's' : ''}`, `${m} min${m === 1 ? '' : 's'}`].filter(Boolean).join(' ') }
const day = (v?: string, add = 0) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(v ?? ''); return m ? Math.floor(new Date(+m[1]!, +m[2]! - 1, +m[3]! + add).getTime() / 1000) : undefined }
const bool = (v?: string) => v === '1' || v === 'true'

function session(x: ReturnType<typeof activity>['sessions'][number]) {
  const u = get('SELECT * FROM users WHERE user_id=?', x.user_id)
  const pct = x.duration ? Math.min(100, Math.round((x.view_offset / x.duration) * 100)) : 0
  const res = (r?: string | null) => (!r ? '' : /^\d+$/.test(r) ? `${r}p` : r)
  return {
    session_key: s(x.session_key), session_id: s(x.session_id), media_type: x.live ? 'episode' : s(x.media_type), state: x.state, view_offset: s(x.view_offset), duration: s(x.duration), progress_percent: s(pct),
    user: s(u?.username ?? x.user), username: s(u?.username ?? x.user), friendly_name: s(x.user), user_id: x.user_id, user_thumb: s(u?.thumb), email: s(u?.email), is_admin: u?.is_admin ?? 0,
    title: s(x.title), parent_title: s(x.parent_title), grandparent_title: s(x.grandparent_title), full_title: s(x.full_title), original_title: s(x.original_title),
    media_index: s(x.media_index), parent_media_index: s(x.parent_media_index), year: s(x.year), summary: s(x.summary), content_rating: s(x.content_rating), originally_available_at: s(x.originally_available_at),
    rating_key: s(x.rating_key), parent_rating_key: s(x.parent_rating_key), grandparent_rating_key: s(x.grandparent_rating_key), guid: s(x.guid), section_id: s(x.section_id), library_name: s(x.library_name), live: int(x.live),
    thumb: s(x.thumb), parent_thumb: s(x.parent_thumb), grandparent_thumb: s(x.grandparent_thumb), art: s(x.art), genres: s(x.genres).split(';').filter(Boolean), directors: s(x.directors).split(';').filter(Boolean), actors: s(x.actors).split(';').filter(Boolean), studio: s(x.studio),
    player: s(x.player), product: s(x.product), product_version: s(x.product_version), platform: s(x.platform), platform_name: s(x.platform).toLowerCase(), platform_version: s(x.platform_version), device: s(x.device), machine_id: s(x.machine_id),
    ip_address: s(x.ip), ip_address_public: s(x.public_ip), location: s(x.location), local: x.location === 'lan' ? '1' : '0', secure: s(x.secure), relayed: s(x.relayed), bandwidth: s(x.bandwidth), quality_profile: s(x.quality_profile),
    transcode_decision: x.decision, video_decision: s(x.video_decision), audio_decision: s(x.audio_decision), subtitle_decision: s(x.subtitle_decision), stream_video_decision: s(x.video_decision), stream_audio_decision: s(x.audio_decision), stream_subtitle_decision: s(x.subtitle_decision),
    container: s(x.container), bitrate: s(x.bitrate), video_codec: s(x.video_codec), video_resolution: s(x.video_resolution), video_full_resolution: res(x.video_resolution), video_dynamic_range: s(x.video_range), audio_codec: s(x.audio_codec), audio_channels: s(x.audio_channels),
    stream_container: s(x.stream_container), stream_bitrate: s(x.stream_bitrate), stream_video_codec: s(x.stream_video_codec), stream_video_resolution: s(x.stream_video_resolution), stream_video_full_resolution: res(x.stream_video_resolution), stream_video_dynamic_range: s(x.stream_video_range), stream_audio_codec: s(x.stream_audio_codec), stream_audio_channels: s(x.stream_audio_channels),
    subtitles: x.subtitle_codec ? 1 : 0, subtitle_codec: s(x.subtitle_codec), subtitle_language: s(x.subtitle_language), transcode_key: s(x.transcode?.key), transcode_progress: Math.round(x.transcode?.progress ?? 0), transcode_speed: s(x.transcode?.speed), transcode_throttled: Number(x.transcode?.throttled ?? 0),
    transcode_hw_decoding: int(x.hw_decode), transcode_hw_encoding: int(x.hw_encode), transcode_container: x.transcode ? s(x.stream_container) : '', transcode_video_codec: x.video_decision === 'transcode' ? s(x.stream_video_codec) : '', transcode_audio_codec: x.audio_decision === 'transcode' ? s(x.stream_audio_codec) : '',
    started: x.started, file: s(x.file),
  }
}

const historyFilter = (q: Row): HistoryFilter => ({
  user_id: q.user_id || (q.user ? all(`SELECT user_id FROM users WHERE username IN (${String(q.user).split(',').map(() => '?').join(',')})`, ...String(q.user).split(',').map(x => x.trim())).map(u => u.user_id).join(',') || '-1' : undefined),
  rating_key: q.rating_key, parent_rating_key: q.parent_rating_key, grandparent_rating_key: q.grandparent_rating_key, section_id: q.section_id, media_type: q.media_type, decision: q.transcode_decision, guid: q.guid, search: q.search,
  after: day(q.start_date) ?? day(q.after), before: day(q.start_date, 1) ?? day(q.before, 1),
})
const SORT: Record<string, string> = { date: 'started', friendly_name: 'user', ip_address: 'ip', paused_counter: 'paused', duration: 'seconds' }

function statRows(id: string, rows: Row[]) {
  return rows.map(r => ({
    title: r.title ?? '', total_plays: r.plays, total_duration: r.seconds, users_watched: id.startsWith('popular') ? r.users : '', last_play: r.last_play, rating_key: r.rating_key ?? '', year: r.year ?? '',
    grandparent_thumb: /tv|music/.test(id) ? r.thumb ?? '' : '', thumb: r.thumb ?? '', art: r.art ?? '', content_rating: r.content_rating ?? '', guid: r.guid ?? '', section_id: r.section_id ?? '', media_type: r.media_type ?? (/movie/.test(id) ? 'movie' : /tv/.test(id) ? 'episode' : /music/.test(id) ? 'track' : ''), live: 0, labels: [],
    user: id === 'top_users' ? r.title : r.user ?? '', friendly_name: id === 'top_users' ? r.title : r.user ?? '', user_id: r.user_id ?? '', user_thumb: id === 'top_users' ? r.thumb ?? '' : '',
    platform: id === 'top_platforms' ? r.title : '', platform_name: id === 'top_platforms' ? String(r.title).toLowerCase() : '', section_name: id === 'top_libraries' ? r.title : '', section_type: r.type ?? '', row_id: r.id ?? '', last_watch: r.last_play, player: r.player ?? '',
  }))
}

const chart = (name: GraphName) => (q: Row) => {
  const c = graph(name, { days: int(q.time_range, 30) || 30, metric: (q.y_axis === 'duration' ? 'seconds' : 'plays') as Metric, user_id: q.user_id })
  const names: Record<string, string> = { movie: 'Movies', tv: 'TV', music: 'Music', live: 'Live TV', 'direct play': 'Direct Play', copy: 'Direct Stream', transcode: 'Transcode' }
  return { categories: c.categories, series: c.series.map(x => ({ name: names[x.key] ?? x.key, data: x.data })) }
}
const days = (q: Row) => (q.query_days ? String(q.query_days).split(',').map(x => int(x)) : [1, 7, 30, 0])
const times = (f: HistoryFilter, q: Row) => watchTimes(f, days(q), true).map(t => ({ query_days: t.days, total_plays: t.plays, total_time: t.seconds }))
const page = (rows: Row[], q: Row) => { const f = q.search ? rows.filter(r => JSON.stringify(r).toLowerCase().includes(String(q.search).toLowerCase())) : rows, a = int(q.start); return { draw: int(q.draw, 1), recordsTotal: rows.length, recordsFiltered: f.length, data: f.slice(a, a + int(q.length, 25)) } }
const userRow = (u: Row) => ({ row_id: u.user_id, user_id: u.user_id, username: u.username, friendly_name: u.friendly_name || u.username, email: s(u.email), thumb: s(u.thumb), user_thumb: s(u.thumb), is_active: u.is_active, is_admin: u.is_admin, is_home_user: u.is_home, is_restricted: u.is_restricted, keep_history: u.keep_history, do_notify: u.do_notify, allow_guest: 0, deleted_user: 0 })

const COMMANDS: Record<string, (q: Row) => unknown> = {
  arnold: () => "It's not a tumor!",
  status: () => ({}),
  server_status: () => ({ connected: server.up }),
  get_tautulli_info: () => ({ tautulli_version: COMPAT_VERSION, tautulli_install_type: 'docker', tautulli_branch: 'master', tautulli_commit: `8bitrate-${VERSION}`, tautulli_platform: 'Linux', tautulli_platform_device_name: '8-Bitrate' }),
  get_server_info: () => { const u = cfg.plex_url ? new URL(cfg.plex_url) : null; return { pms_identifier: cfg.plex_machine_id, pms_name: cfg.plex_name, pms_version: cfg.plex_version, pms_platform: cfg.plex_platform, pms_plexpass: Number(cfg.plex_pass), pms_ip: u?.hostname ?? '', pms_port: int(u?.port, 32400), pms_ssl: Number(u?.protocol === 'https:'), pms_url: cfg.plex_url, pms_url_manual: 0 } },
  get_server_id: () => ({ identifier: cfg.plex_machine_id }),
  get_server_friendly_name: () => cfg.plex_name,
  get_activity: q => {
    const a = activity(), list = a.sessions.map(session)
    if (q.session_key || q.session_id) return list.find(x => x.session_key === String(q.session_key) || x.session_id === q.session_id) ?? {}
    return { stream_count: String(list.length), stream_count_direct_play: a.direct, stream_count_direct_stream: a.copy, stream_count_transcode: a.transcode, total_bandwidth: a.lan + a.wan, lan_bandwidth: a.lan, wan_bandwidth: a.wan, sessions: list }
  },
  get_history: q => {
    const grouped = q.grouping === undefined || bool(q.grouping), f = historyFilter(q)
    const r = queryHistory(f, { grouped, sort: SORT[q.order_column] ?? q.order_column, dir: q.order_dir, offset: int(q.start), limit: int(q.length, 25) })
    const total = queryHistory({}, { grouped, limit: 1 })
    return {
      draw: int(q.draw, 1), recordsTotal: total.total, recordsFiltered: r.total, total_duration: span(total.seconds), filter_duration: span(r.seconds),
      data: r.rows.map(h => ({
        date: h.last_started, started: h.started, stopped: h.stopped, duration: h.seconds, play_duration: h.seconds, paused_counter: h.paused, reference_id: h.ref_id, row_id: h.id, id: h.id, group_count: h.parts, group_ids: h.ids,
        user_id: h.user_id, user: h.user, friendly_name: h.user, player: h.player, platform: h.platform, product: h.product, ip_address: h.ip, location: h.location, machine_id: h.machine_id, secure: h.secure, relayed: h.relayed,
        media_type: h.media_type, live: h.live ?? 0, rating_key: h.rating_key, parent_rating_key: h.parent_rating_key ?? '', grandparent_rating_key: h.grandparent_rating_key ?? '', title: h.title, parent_title: s(h.parent_title), grandparent_title: s(h.grandparent_title), full_title: h.full_title, original_title: s(h.original_title),
        media_index: h.media_index ?? '', parent_media_index: h.parent_media_index ?? '', year: h.year ?? '', originally_available_at: s(h.originally_available_at), guid: s(h.guid), thumb: s(h.grandparent_thumb ?? h.thumb), transcode_decision: h.decision, percent_complete: h.percent, watched_status: h.watched ? 1 : h.percent >= 75 ? 0.75 : h.percent >= 50 ? 0.5 : h.percent >= 25 ? 0.25 : 0,
        session_key: null, state: null,
      })),
    }
  },
  get_home_stats: q => {
    const metric: Metric = q.stats_type === 'duration' || q.stats_type === '1' ? 'seconds' : 'plays'
    const st = homeStats({ days: int(q.time_range, 30), metric, limit: int(q.stats_count, 10) + int(q.stats_start), user_id: q.user_id, section_id: q.section_id, ...(q.after && { after: day(q.after) }), ...(q.before && { before: day(q.before, 1) }) }) as Record<string, any>
    const out = Object.entries(st).map(([stat_id, rows]) => stat_id === 'most_concurrent'
      ? { stat_id, stat_title: 'Most Concurrent Streams', rows: [['Concurrent Streams', rows.total], ['Concurrent Transcodes', rows.transcode], ['Concurrent Direct Streams', rows.copy], ['Concurrent Direct Plays', rows.direct]].map(([title, p]: any) => ({ title, count: p.count, started: p.at || '', stopped: '' })) }
      : { stat_id, ...(/^top/.test(stat_id) ? { stat_type: metric === 'plays' ? 'total_plays' : 'total_duration' } : {}), rows: statRows(stat_id, rows).slice(int(q.stats_start)) })
    return q.stat_id ? out.find(x => x.stat_id === q.stat_id) ?? {} : out
  },
  get_libraries: () => all('SELECT * FROM libraries WHERE is_active=1').map(l => ({ section_id: s(l.section_id), section_name: l.name, section_type: l.type, agent: l.agent, thumb: l.thumb, art: l.art, count: s(l.count), is_active: l.is_active, ...(l.parent_count != null && { parent_count: s(l.parent_count) }), ...(l.child_count != null && { child_count: s(l.child_count) }) })),
  get_library_names: () => all('SELECT section_id, name section_name, type section_type FROM libraries'),
  get_libraries_table: q => page(librariesTable().map(l => ({ row_id: l.section_id, section_id: l.section_id, section_name: l.name, section_type: l.type, count: l.count, parent_count: l.parent_count, child_count: l.child_count, library_thumb: s(l.thumb), library_art: s(l.art), thumb: s(l.last_thumb), plays: l.plays ?? 0, duration: l.seconds, last_accessed: l.last_seen, last_played: l.last_title, rating_key: l.last_key, is_active: l.is_active, keep_history: l.keep_history, do_notify: l.do_notify })), q),
  get_library: q => { const l = get('SELECT * FROM libraries WHERE section_id=?', int(q.section_id)); return l ? { section_id: l.section_id, section_name: l.name, section_type: l.type, count: l.count, parent_count: l.parent_count, child_count: l.child_count, is_active: l.is_active, keep_history: l.keep_history } : {} },
  get_library_watch_time_stats: q => times({ section_id: s(q.section_id) }, q),
  get_library_user_stats: q => viewers({ section_id: s(q.section_id) }).map(v => ({ user_id: v.user_id, friendly_name: v.title, username: v.title, user_thumb: s(v.thumb), total_plays: v.plays, total_time: v.seconds })),
  get_users: () => all('SELECT * FROM users').map(userRow),
  get_user_names: () => all("SELECT user_id, COALESCE(NULLIF(friendly_name,''),username) friendly_name FROM users"),
  get_user: q => { const u = get('SELECT * FROM users WHERE user_id=?', int(q.user_id)); return u ? { ...userRow(u), ...(bool(q.include_last_seen) && { last_seen: get('SELECT MAX(started) t FROM history WHERE user_id=?', u.user_id)?.t ?? null }) } : {} },
  get_users_table: q => page(usersTable().map(u => ({ ...userRow(u), plays: u.plays ?? 0, duration: u.seconds, last_seen: u.last_seen, last_played: u.last_title, rating_key: u.last_key, player: u.last_player, platform: u.last_platform, ip_address: u.last_ip })), q),
  get_user_watch_time_stats: q => times({ user_id: s(q.user_id) }, q),
  get_user_player_stats: q => players({ user_id: s(q.user_id) }).map((p, i) => ({ result_id: i + 1, player_name: p.player, platform: p.platform, platform_name: s(p.platform).toLowerCase(), total_plays: p.plays, total_time: p.seconds })),
  get_item_watch_time_stats: q => times({ any_key: s(q.rating_key) }, q),
  get_item_user_stats: q => viewers({ any_key: s(q.rating_key) }).map(v => ({ user_id: v.user_id, username: v.title, friendly_name: v.title, user_thumb: s(v.thumb), total_plays: v.plays, total_time: v.seconds })),
  get_recently_added: q => ({ recently_added: all(`SELECT r.*, l.name library_name FROM recent r LEFT JOIN libraries l USING (section_id) WHERE (?1='' OR media_type=?1) AND (?2=0 OR section_id=?2) ORDER BY added_at DESC LIMIT ?3 OFFSET ?4`, q.media_type === 'show' ? 'episode' : q.media_type === 'artist' ? 'album' : s(q.media_type), int(q.section_id), int(q.count, 25), int(q.start)).map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, s(v)]))) }),
  get_plays_by_date: chart('date'), get_plays_by_dayofweek: chart('weekday'), get_plays_by_hourofday: chart('hour'), get_plays_per_month: chart('month'), get_plays_by_stream_type: chart('decision_date'),
  get_plays_by_top_10_platforms: chart('platform'), get_plays_by_top_10_users: chart('user'), get_plays_by_source_resolution: chart('source_resolution'), get_plays_by_stream_resolution: chart('stream_resolution'),
  get_stream_type_by_top_10_platforms: chart('decision_platform'), get_stream_type_by_top_10_users: chart('decision_user'), get_concurrent_streams_by_stream_type: chart('concurrent'),
  get_geoip_lookup: async q => { const g = await geo(s(q.ip_address)); return { city: g.city ?? null, region: g.region ?? null, country: g.country ?? 'n/a', code: g.code ?? null, latitude: g.lat ?? null, longitude: g.lon ?? null } },
  terminate_session: async q => { if (!await terminate(s(q.session_key ?? q.session_id), s(q.message))) throw new Error('Session not found'); return null },
  refresh_users_list: async () => { await syncUsers(); return null },
  refresh_libraries_list: async () => { await syncLibraries(); return null },
  get_date_formats: () => ({ date_format: 'YYYY-MM-DD', time_format: cfg.clock24 ? 'HH:mm' : 'h:mm a' }),
}

export function compatRoutes(app: Hono) {
  app.on(['GET', 'POST'], '/api/v2', async c => {
    const q: Row = { ...c.req.query(), ...(c.req.method === 'POST' && /form/.test(c.req.header('content-type') ?? '') ? await c.req.parseBody() : {}) }
    const reply = (code: 200 | 400 | 401 | 500, result: 'success' | 'error', data: unknown, message: string | null = null) => c.json({ response: { result, message, data } }, code)
    if (!cfg.api_enabled) return reply(400, 'error', {}, 'API not enabled')
    if (!safeEqual(s(q.apikey ?? c.req.header('x-api-key')), cfg.api_key)) return reply(401, 'error', {}, 'Invalid apikey')
    if (q.cmd === 'pms_image_proxy') {
      const b = await image(s(q.img || (q.rating_key && `/library/metadata/${int(q.rating_key)}/thumb`)), int(q.width, 300), int(q.height, 450))
      return b ? new Response(new Uint8Array(b), { headers: { 'Content-Type': imageType(b), 'Cache-Control': 'max-age=86400' } }) : reply(400, 'error', {}, 'Image not found')
    }
    const cmd = Object.hasOwn(COMMANDS, s(q.cmd)) ? COMMANDS[s(q.cmd)] : undefined
    if (!cmd) { log.debug(`Compat API: unsupported command "${s(q.cmd).slice(0, 60)}"`); return reply(400, 'error', {}, `Unknown command: ${s(q.cmd).slice(0, 60)}`) }
    try { return reply(200, 'success', await cmd(q)) } catch (e: any) { return reply(500, 'error', {}, e.message) }
  })
}
export const COMPAT_COMMANDS = Object.keys(COMMANDS)
