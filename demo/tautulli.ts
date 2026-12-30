/** Writes a database laid out like Tautulli's, filled with two years of made-up viewing. */
import { rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { ipFor, PLAYERS, rng, SECTIONS, USERS, type Catalog, type Item } from './catalog.ts'

const cols = (s: string) => s.trim().split(/\s+/).join(', ')
export const TABLES: Record<string, string> = {
  session_history: cols(`reference_id started stopped rating_key user_id user ip_address paused_counter player product product_version platform platform_version profile machine_id bandwidth location quality_profile secure relayed
    parent_rating_key grandparent_rating_key media_type section_id live transcode_decision view_offset`),
  session_history_media_info: cols(`rating_key video_decision audio_decision transcode_decision duration container bitrate width height video_bitrate video_bit_depth video_codec video_width video_height video_resolution video_framerate video_full_resolution video_dynamic_range
    audio_bitrate audio_codec audio_channels audio_language subtitles subtitle_codec transcode_container transcode_video_codec transcode_audio_codec transcode_audio_channels transcode_height transcode_hw_decoding transcode_hw_encoding
    stream_container stream_bitrate stream_video_decision stream_video_codec stream_video_resolution stream_video_height stream_video_full_resolution stream_video_dynamic_range stream_audio_decision stream_audio_codec stream_audio_channels stream_subtitle_decision optimized_version`),
  session_history_metadata: cols(`rating_key parent_rating_key grandparent_rating_key title parent_title grandparent_title original_title full_title media_index parent_media_index thumb parent_thumb grandparent_thumb art media_type year originally_available_at
    added_at updated_at last_viewed_at content_rating summary tagline rating duration guid directors writers actors genres studio labels live marker_credits_first marker_credits_final`),
  users: cols('user_id username friendly_name thumb email is_active is_admin is_home_user is_restricted do_notify keep_history deleted_user user_token server_token'),
  library_sections: cols('server_id section_id section_name section_type agent thumb art count parent_count child_count is_active do_notify keep_history deleted_section'),
  newsletters: cols('agent_id agent_name agent_label id_name friendly_name newsletter_config email_config subject body message cron active'),
  notifiers: cols('agent_id agent_name agent_label friendly_name notifier_config on_play on_stop on_pause on_resume on_change on_buffer on_watched on_created on_intdown on_intup on_concurrent on_newdevice'),
}
export function createTautulli(path: string) {
  for (const s of ['', '-wal', '-shm']) rmSync(path + s, { force: true })
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode=WAL')
  for (const [t, c] of Object.entries(TABLES)) db.exec(`CREATE TABLE ${t} (id INTEGER PRIMARY KEY, ${c})`)
  const add = (t: string, v: Record<string, any>) => {
    const k = Object.keys(v)
    return Number(db.prepare(`INSERT INTO ${t} (${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`).run(...k.map(x => v[x] ?? null)).lastInsertRowid)
  }
  return { db, add }
}

export interface Play { user: (typeof USERS)[number]; item: Item; player: (typeof PLAYERS)[number]; started: number; paused: number; from: number; to: number; mode: 'direct play' | 'copy' | 'transcode'; ref?: number }
export function addPlay(add: ReturnType<typeof createTautulli>['add'], p: Play) {
  const i = p.item, s = i.parent, g = s?.parent, v = i.type !== 'track', t = p.mode === 'transcode', th = (x?: Item) => (x ? `/library/metadata/${x.ratingKey}/thumb/1` : '')
  const stopped = p.started + Math.round((p.to - p.from) / 1000) + p.paused
  const id = add('session_history', {
    started: p.started, stopped, rating_key: i.ratingKey, parent_rating_key: s?.ratingKey ?? '', grandparent_rating_key: g?.ratingKey ?? '', user_id: p.user.id, user: p.user.name, ip_address: ipFor(p.user.id, !!p.player.local), paused_counter: p.paused, player: p.player.title, product: p.player.product, product_version: '1.0', platform: p.player.platform, platform_version: p.player.version,
    machine_id: `${p.player.machine}-${p.user.id}`, bandwidth: t ? 4400 : i.bitrate, location: p.player.local ? 'lan' : 'wan', quality_profile: t ? '4 Mbps 720p' : 'Original', secure: 1, relayed: 0, media_type: i.type, section_id: i.section, live: 0, transcode_decision: p.mode, view_offset: p.to,
  })
  add('session_history_media_info', {
    id, rating_key: i.ratingKey, video_decision: v ? p.mode : '', audio_decision: p.mode, transcode_decision: p.mode, duration: i.duration, container: v ? 'mkv' : 'flac', bitrate: i.bitrate, video_codec: v ? i.vcodec : '', video_resolution: v ? i.res : '', video_full_resolution: v ? (i.res === '4k' ? '4k' : `${i.res}p`) : '', video_dynamic_range: v ? (i.hdr ? 'HDR10' : 'SDR') : '', video_framerate: v ? '24p' : '',
    audio_codec: i.acodec, audio_channels: i.channels, audio_language: 'English', stream_container: 'mkv', stream_bitrate: t ? 4000 : i.bitrate, stream_video_codec: v ? (t ? 'h264' : i.vcodec) : '', stream_video_resolution: v ? (t ? '720' : i.res) : '', stream_video_dynamic_range: v ? (t ? 'SDR' : i.hdr ? 'HDR10' : 'SDR') : '', stream_audio_codec: t ? 'aac' : i.acodec, stream_audio_channels: t ? 2 : i.channels, transcode_hw_decoding: t ? 1 : 0, transcode_hw_encoding: t ? 1 : 0, optimized_version: 0,
  })
  add('session_history_metadata', {
    id, rating_key: i.ratingKey, parent_rating_key: s?.ratingKey ?? '', grandparent_rating_key: g?.ratingKey ?? '', title: i.title, parent_title: s?.title ?? '', grandparent_title: g?.title ?? '', full_title: g ? `${g.title} - ${i.title}` : i.title, media_index: i.index ?? '', parent_media_index: s?.index ?? '', thumb: th(i.type === 'movie' ? i : s), parent_thumb: th(s), grandparent_thumb: th(g), art: '', media_type: i.type, year: i.year ?? '',
    added_at: i.addedAt, content_rating: v ? i.content : '', summary: i.summary, rating: String(i.rating), duration: i.duration, guid: `plex://${i.type}/demo${i.ratingKey}`, directors: v ? 'Ada Example' : '', writers: '', actors: v ? 'Robin Sample;Casey Placeholder' : '', genres: i.genres.join(';'), studio: 'Example Pictures', labels: '', live: 0, marker_credits_final: i.type === 'episode' ? Math.floor(i.duration * 0.93) : null,
  })
  add_ref: { const db = p.ref ?? id; addRef(add, id, db); break add_ref }
  return { id, stopped }
}
const refs = new WeakMap<Function, (id: number, ref: number) => void>()
const addRef = (add: Function, id: number, ref: number) => refs.get(add)?.(id, ref)

export function generate(path: string, catalog: Catalog, days = 730, seed = 7) {
  const { db, add } = createTautulli(path), r = rng(seed), now = Math.floor(Date.now() / 1000)
  const setRef = db.prepare('UPDATE session_history SET reference_id=? WHERE id=?')
  refs.set(add, (id, ref) => setRef.run(ref, id))
  db.exec('BEGIN')
  for (const u of USERS) add('users', { user_id: u.id, username: u.name, friendly_name: u.title, email: u.email, thumb: '', is_active: 1, is_admin: 'admin' in u ? 1 : 0, is_home_user: u.home, is_restricted: 0, do_notify: 1, keep_history: 1, deleted_user: 0, user_token: 'demo', server_token: 'demo' })
  for (const s of SECTIONS) add('library_sections', { server_id: 'demo', section_id: s.key, section_name: s.title, section_type: s.type, agent: 'tv.plex.agents.demo', count: 10, is_active: 1, do_notify: 1, keep_history: 1, deleted_section: 0 })
  add('newsletters', { agent_id: 0, agent_name: 'recently_added', agent_label: 'Recently Added', id_name: '', friendly_name: 'Friday Letter', cron: '0 17 * * 5', active: 1, subject: 'Recently Added to {server_name}! ({end_date})', body: '', message: 'Hello from the demo.', newsletter_config: JSON.stringify({ time_frame: 7, time_frame_units: 'days', incl_libraries: ['1', '2'] }), email_config: JSON.stringify({ from_name: 'Tautulli Newsletter', from: 'plex@example.com', to: ['pat@example.com'], cc: [], bcc: ['rose@example.com', 'theo@example.com'], smtp_server: '127.0.0.1', smtp_port: 2525, smtp_user: '', smtp_password: '', tls: 0 }) })
  add('notifiers', { agent_id: 20, agent_name: 'discord', agent_label: 'Discord', friendly_name: 'House channel', notifier_config: JSON.stringify({ hook: 'https://example.com/webhook', username: 'Palace' }), on_play: 1, on_created: 1 })
  const progress = new Map<string, number>(), eps = catalog.shows.map(s => s.children.flatMap(x => x.children)), tracks = catalog.artists.flatMap(a => a.children.flatMap(x => x.children))
  for (let d = days; d >= 0; d--) {
    const date = new Date((now - d * 86400) * 1000), weekend = [0, 5, 6].includes(date.getDay())
    USERS.forEach((u, ui) => {
      if (u.name === 'wendell' && d < 200) return
      const sum = u.love[0] + u.love[1] + u.love[2]
      if (r() > (weekend ? 0.8 : 0.5) * Math.min(1, sum / 8)) return
      const night = r() < u.night, hour = night ? (r() < 0.5 ? 0 : 23) : weekend ? 11 + Math.floor(r() * 9) : 17 + Math.floor(r() * 5)
      let t = Math.floor(new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour, Math.floor(r() * 60)).getTime() / 1000)
      const roll = r() * sum, kind = roll < u.love[0] ? 'movie' : roll < u.love[0] + u.love[1] ? 'tv' : 'music'
      const player = kind === 'music' ? PLAYERS[6]! : PLAYERS[u.home ? Math.floor(r() * 3) : 2 + Math.floor(r() * 4)]!
      const play = (item: Item, from: number, to: number, ref?: number) => {
        const mode = item.type === 'track' ? 'direct play' : r() < (player.platform === 'Chrome' || player.platform === 'Roku' ? 0.55 : 0.12) ? 'transcode' : r() < 0.12 ? 'copy' : 'direct play'
        const paused = item.type === 'track' ? 0 : r() < 0.35 ? Math.floor(r() * 900) : r() < 0.02 ? 2400 : 0
        if (t + (to - from) / 1000 + paused > now - 7200) return
        const x = addPlay(add, { user: u, item, player, started: t, paused, from, to, mode, ref }); t = x.stopped + 20
        return x.id
      }
      if (kind === 'movie') {
        const m = catalog.movies[Math.floor(r() ** 1.4 * catalog.movies.length + ui * 3) % catalog.movies.length]!
        if (m.addedAt > t) return
        if (r() < 0.18) { const cut = Math.floor(m.duration * (0.3 + r() * 0.3)), a = play(m, 0, cut); t += 3600; if (r() < 0.7) play(m, cut, Math.floor(m.duration * 0.97), a) } else play(m, 0, Math.floor(m.duration * (r() < 0.9 ? 0.96 : 0.2 + r() * 0.5)))
      } else if (kind === 'tv') {
        const si = (ui * 2 + Math.floor(d / 60) + (r() < 0.3 ? 1 : 0)) % eps.length, list = eps[si]!, k = `${u.id}:${si}`, n = r() < 0.08 ? 7 : 1 + Math.floor(r() * 3)
        for (let i = 0; i < n; i++) { const at = progress.get(k) ?? 0, e = list[at % list.length]!; progress.set(k, at + 1); play(e, 0, Math.floor(e.duration * 0.97)) }
      } else { const at = Math.floor(r() * tracks.length); for (let i = 0; i < 4 + Math.floor(r() * 9); i++) { const x = tracks[(at + i) % tracks.length]!; play(x, 0, x.duration) } }
    })
  }
  db.exec('COMMIT')
  const n = (db.prepare('SELECT COUNT(*) n FROM session_history').get() as any).n as number
  db.close()
  return n
}
