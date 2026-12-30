import { bus, cfg, log, UserError, type EventName } from './core.ts'
import { all, get, insert, json, now, run, type Row } from './db.ts'
import { image, imageType } from './images.ts'
import { mailer, mailError } from './mail.ts'
import { itemUrl } from './plex/pms.ts'

export const EVENTS: Record<EventName, { label: string; subject: string; body: string; color: number }> = {
  play: { label: 'Playback starts', subject: '{user} started watching', body: '{title} on {player} ({decision})', color: 0x45a85a },
  stop: { label: 'Playback stops', subject: '{user} stopped watching', body: '{title} at {percent}%', color: 0x949dc2 },
  pause: { label: 'Playback pauses', subject: '{user} paused', body: '{title} at {percent}%', color: 0xcf861c },
  resume: { label: 'Playback resumes', subject: '{user} resumed', body: '{title} on {player}', color: 0x45a85a },
  watched: { label: 'Finished watching', subject: '{user} finished', body: '{title}', color: 0x4d86ea },
  change: { label: 'Stream quality changes', subject: '{user}: stream changed', body: '{title} went from {previous_decision} to {decision} ({resolution})', color: 0xcf861c },
  buffer: { label: 'Buffering', subject: '{user} is buffering', body: '{title} on {player} has buffered {buffer_count} times', color: 0xe0524d },
  concurrent: { label: 'Several streams by one user', subject: '{user} has {user_streams} streams running', body: 'Latest: {title} on {player} from {ip}', color: 0xcf861c },
  new_device: { label: 'New device', subject: '{user} is using a new device', body: '{player} ({platform}) from {ip}, playing {title}', color: 0xb03a78 },
  recently_added: { label: 'New in the library', subject: 'New in {library}', body: '{title}', color: 0xffb84d },
  server_down: { label: 'Plex goes down', subject: '{server} is not answering', body: '{error}', color: 0xe0524d },
  server_up: { label: 'Plex comes back', subject: '{server} is back', body: 'It was away for {downtime}', color: 0x45a85a },
  achievement: { label: 'Badge earned', subject: '{user} earned the "{achievement}" badge', body: '{achievement_text}', color: 0xffb84d },
}
export const FIELDS = ['user', 'title', 'media_type', 'library', 'player', 'platform', 'product', 'ip', 'location', 'decision', 'resolution', 'percent', 'year', 'count'] as const
export interface Condition { field: string; op: 'is' | 'is_not' | 'contains' | 'not_contains' | 'gt' | 'lt'; value: string }
export interface Notifier { id: number; name: string; agent: string; active: number; config: Row; triggers: EventName[]; templates: Partial<Record<EventName, { subject?: string; body?: string }>>; conditions: Condition[]; logic: 'all' | 'any' }

export const hydrateNotifier = (r: any): Notifier => ({ ...r, config: json(r.config, {}), triggers: json(r.triggers, []), templates: json(r.templates, {}), conditions: json(r.conditions, []) })

const dur = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : s >= 60 ? `${Math.floor(s / 60)} min` : `${s}s`)
export function params(event: EventName, d: Row): Row {
  const lib = d.library_name ?? (d.section_id ? get('SELECT name FROM libraries WHERE section_id=?', d.section_id)?.name : '')
  const ep = d.media_type === 'episode' && d.media_index != null && !d.episodes ? ` (S${String(d.parent_media_index ?? 0).padStart(2, '0')}E${String(d.media_index).padStart(2, '0')})` : ''
  return {
    event, server: cfg.plex_name || 'Plex', user: d.user ?? '', title: (d.full_title ?? d.title ?? '') + ep, media_type: d.live ? 'live' : d.media_type ?? '', year: d.year ?? '', summary: d.summary ?? '',
    show: d.grandparent_title ?? '', season: d.parent_media_index ?? '', episode: d.media_index ?? '', library: lib ?? '', count: d.count ?? 1,
    player: d.player ?? '', platform: d.platform ?? '', product: d.product ?? '', ip: d.ip ?? '', location: d.location ?? '',
    decision: d.decision === 'copy' ? 'direct stream' : d.decision ?? '', previous_decision: d.previous_decision === 'copy' ? 'direct stream' : d.previous_decision ?? '', resolution: d.stream_video_resolution ?? '', bandwidth: d.bandwidth ?? '',
    percent: d.duration ? Math.min(100, Math.round((d.view_offset ?? 0) * 100 / d.duration)) : 0, watched_time: dur(d.watching ?? 0),
    buffer_count: d.buffer_count ?? '', user_streams: d.user_streams ?? '', error: d.error ?? '', downtime: d.downtime ? dur(d.downtime) : '',
    achievement: d.achievement ?? '', achievement_text: d.achievement_text ?? '', url: d.rating_key && cfg.plex_machine_id ? itemUrl(d.rating_key) : '',
    time: new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: !cfg.clock24 }), date: new Date().toISOString().slice(0, 10),
  }
}
const fill = (s: string, p: Row) => s.replace(/\{(\w+)\}/g, (m, k) => (k in p ? String(p[k]) : m))

export function passes(n: Pick<Notifier, 'conditions' | 'logic'>, p: Row) {
  const test = (c: Condition) => {
    const a = String(p[c.field] ?? '').toLowerCase(), values = String(c.value ?? '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean)
    if (!values.length) return true
    switch (c.op) {
      case 'is': return values.includes(a)
      case 'is_not': return !values.includes(a)
      case 'contains': return values.some(v => a.includes(v))
      case 'not_contains': return !values.some(v => a.includes(v))
      case 'gt': return Number(a) > Number(values[0])
      case 'lt': return Number(a) < Number(values[0])
    }
  }
  return !n.conditions.length || (n.logic === 'any' ? n.conditions.some(test) : n.conditions.every(test))
}

interface Message { subject: string; body: string; event: EventName; params: Row; poster: Buffer | null }
async function post(url: string, body: unknown, headers: Record<string, string> = {}) {
  if (!/^https?:\/\//.test(url ?? '')) throw new UserError('The address must start with http:// or https://')
  const form = body instanceof FormData || typeof body === 'string'
  const r = await fetch(url, { method: 'POST', body: form ? (body as any) : JSON.stringify(body), headers: { ...(form ? {} : { 'Content-Type': 'application/json' }), ...headers }, signal: AbortSignal.timeout(15_000) })
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`)
}
const need = (c: Row, ...keys: string[]) => { for (const k of keys) if (!c[k]) throw new UserError(`"${k}" is missing`) }

export const AGENTS: Record<string, { label: string; fields: { key: string; label: string; secret?: boolean; hint?: string }[]; send(c: Row, m: Message): Promise<void> }> = {
  discord: {
    label: 'Discord', fields: [{ key: 'url', label: 'Webhook URL', secret: true, hint: 'Channel settings → Integrations → Webhooks' }, { key: 'username', label: 'Bot name (optional)' }],
    async send(c, m) {
      need(c, 'url')
      const embed: any = { title: m.subject.slice(0, 250), description: m.body.slice(0, 2000), color: EVENTS[m.event].color, url: m.params.url || undefined, timestamp: new Date().toISOString() }
      const payload: any = { username: c.username || '8-Bitrate', embeds: [embed], allowed_mentions: { parse: [] } }
      if (!m.poster) return post(c.url, payload)
      embed.thumbnail = { url: 'attachment://poster.jpg' }
      const f = new FormData()
      f.set('payload_json', JSON.stringify(payload)); f.set('files[0]', new Blob([new Uint8Array(m.poster)], { type: imageType(m.poster) }), 'poster.jpg')
      return post(c.url, f)
    },
  },
  telegram: {
    label: 'Telegram', fields: [{ key: 'token', label: 'Bot token', secret: true }, { key: 'chat_id', label: 'Chat id' }],
    async send(c, m) { need(c, 'token', 'chat_id'); await post(`https://api.telegram.org/bot${encodeURIComponent(c.token).replace('%3A', ':')}/sendMessage`, { chat_id: c.chat_id, text: `${m.subject}\n${m.body}`, disable_web_page_preview: true }) },
  },
  ntfy: {
    label: 'ntfy', fields: [{ key: 'url', label: 'Server', hint: 'https://ntfy.sh or your own' }, { key: 'topic', label: 'Topic' }, { key: 'token', label: 'Access token (optional)', secret: true }],
    async send(c, m) { need(c, 'topic'); await post(c.url || 'https://ntfy.sh', { topic: c.topic, title: m.subject, message: m.body, click: m.params.url || undefined }, c.token ? { Authorization: `Bearer ${c.token}` } : {}) },
  },
  gotify: {
    label: 'Gotify', fields: [{ key: 'url', label: 'Server' }, { key: 'token', label: 'App token', secret: true }],
    async send(c, m) { need(c, 'url', 'token'); await post(`${c.url.replace(/\/+$/, '')}/message`, { title: m.subject, message: m.body, priority: 5 }, { 'X-Gotify-Key': c.token }) },
  },
  pushover: {
    label: 'Pushover', fields: [{ key: 'token', label: 'App token', secret: true }, { key: 'user', label: 'User or group key', secret: true }],
    async send(c, m) { need(c, 'token', 'user'); await post('https://api.pushover.net/1/messages.json', { token: c.token, user: c.user, title: m.subject, message: m.body || m.subject, url: m.params.url || undefined }) },
  },
  slack: {
    label: 'Slack', fields: [{ key: 'url', label: 'Incoming webhook URL', secret: true }],
    async send(c, m) { need(c, 'url'); 
      // Without this a player named "<!channel>" would ping everybody.
      const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
      await post(c.url, { text: `*${esc(m.subject)}*\n${esc(m.body)}` })
    },
  },
  email: {
    label: 'Email', fields: [{ key: 'to', label: 'Send to', hint: 'Uses the mail server from Settings. Separate addresses with commas.' }],
    async send(c, m) { need(c, 'to'); const t = mailer(); try { await t.send({ to: c.to, subject: m.subject, text: m.body }) } catch (e) { throw new Error(mailError(e)) } finally { t.close() } },
  },
  webhook: {
    label: 'Webhook', fields: [{ key: 'url', label: 'URL', secret: true, hint: 'Receives a JSON POST with every field. Works with Home Assistant, n8n and the like.' }],
    async send(c, m) { need(c, 'url'); await post(c.url, { subject: m.subject, body: m.body, ...m.params }) },
  },
}

export async function deliver(n: Notifier, event: EventName, data: Row) {
  const agent = AGENTS[n.agent]
  if (!agent) throw new UserError(`Unknown agent ${n.agent}`)
  const p = params(event, data), t = n.templates[event] ?? {}
  const m: Message = { event, params: p, subject: fill(t.subject || EVENTS[event].subject, p), body: fill(t.body || EVENTS[event].body, p), poster: null }
  if (n.agent === 'discord') { const th = data.grandparent_thumb ?? data.parent_thumb ?? data.thumb; if (th) m.poster = await image(th, 200, 300) }
  let error: string | null = null
  try { await agent.send(n.config, m) } catch (e: any) { error = e.cause?.code ? `${e.message} (${e.cause.code})` : e.message }
  insert('notify_log', { ts: now(), notifier_id: n.id, name: n.name, agent: n.agent, event, subject: m.subject, body: m.body, ok: Number(!error), error })
  if (error) log.warn(`Alert "${n.name}" failed: ${error}`)
  return error
}

export function startNotifier() {
  // An alert that can't be evaluated must never get in the way of recording the play that caused it.
  bus.on('event', (event: EventName, data: Row) => { try { onEvent(event, data) } catch (e: any) { log.error('Alerts:', e.message) } })
}
function onEvent(event: EventName, data: Row) {
  if (data.user_id && get('SELECT do_notify FROM users WHERE user_id=?', data.user_id)?.do_notify === 0) return
  for (const r of all('SELECT * FROM notifiers WHERE active=1')) {
    const n = hydrateNotifier(r)
    if (n.triggers.includes(event) && passes(n, params(event, data))) void deliver(n, event, data).catch(e => log.error(`Alert "${n.name}":`, e.message))
  }
}
export const pruneNotifyLog = () => run('DELETE FROM notify_log WHERE id <= (SELECT MAX(id) - 2000 FROM notify_log)')
