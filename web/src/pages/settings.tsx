import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import { api, bytes, dateTime, go, useApi, type Any } from '../lib.ts'
import { Action, Button, Field, Load, Page, Panel, text, toast, Toggle } from '../ui.tsx'
import { ConnectPlex, ImportTautulli } from './connect.tsx'

const refresh = () => dispatchEvent(new Event('settings'))
const num = (v: Any, k: string, set: (o: Any) => void, min = 0, max?: number) => text(v, k, set, { type: 'number', min, max })

/** A panel that edits a few settings and saves them together. */
function Group({ s, title, keys, children }: { s: Any; title: string; keys: string[]; children: (v: Any, set: (o: Any) => void) => ComponentChildren }) {
  const pick = (o: Any) => Object.fromEntries(keys.map(k => [k, o[k]])), [base, setBase] = useState(pick(s)), [v, set] = useState<Any>(base), dirty = JSON.stringify(v) !== JSON.stringify(base)
  return <Panel title={title}><div class="form">{children(v, set)}</div><div class="actions"><Action kind="primary" icon="floppy" disabled={!dirty} run={async () => { const r = pick(await api('/settings', 'PUT', v)); setBase(r); set(r); refresh() }} done="Saved">{dirty ? 'Save' : 'Saved'}</Action></div></Panel>
}

function Plex({ s, reload }: { s: Any; reload: () => void }) {
  const [change, set] = useState(!s.plex_token_set)
  return <><Panel title="Server">{s.plex_token_set && <dl class="kv"><dt>Name</dt><dd>{s.plex_name}</dd><dt>Address</dt><dd>{s.plex_url}</dd><dt>Version</dt><dd>{s.plex_version} on {s.plex_platform}</dd><dt>Plex Pass</dt><dd>{s.plex_pass ? 'Yes' : 'No, so streams cannot be stopped from here'}</dd></dl>}{change ? <ConnectPlex done={() => { set(false); reload(); refresh() }} /> : <div class="actions"><Button onClick={() => set(true)}>Change connection</Button><Action run={() => api('/plex/sync', 'POST')} done="Users and libraries refreshed">Refresh users and libraries</Action></div>}</Panel>
    <Group s={s} title="Watching" keys={['movie_pct', 'tv_pct', 'music_pct', 'min_play_seconds', 'poll_interval', 'geo_lookup']}>{(v, set) => <><Field label="Movies count as watched at" hint="Percent">{num(v, 'movie_pct', set, 50, 100)}</Field><Field label="Episodes at" hint="Percent">{num(v, 'tv_pct', set, 50, 100)}</Field><Field label="Tracks at" hint="Percent">{num(v, 'music_pct', set, 50, 100)}</Field><Field label="Ignore plays shorter than" hint="Seconds">{num(v, 'min_play_seconds', set)}</Field><Field label="Check for changes every" hint="Seconds. Most changes arrive instantly anyway.">{num(v, 'poll_interval', set, 3, 300)}</Field><Toggle on={v.geo_lookup} onChange={x => set({ ...v, geo_lookup: x })} label="Look up where addresses are" hint="Asks plex.tv, only for remote addresses." /></>}</Group>
    <Group s={s} title="Alert thresholds" keys={['buffer_warnings', 'concurrent_threshold', 'recent_delay']}>{(v, set) => <><Field label="Buffering alert after" hint="Times buffered">{num(v, 'buffer_warnings', set)}</Field><Field label="Several streams means" hint="Streams by one user">{num(v, 'concurrent_threshold', set, 2)}</Field><Field label="Wait before announcing new items" hint="Seconds, so a season arrives as one message">{num(v, 'recent_delay', set)}</Field></>}</Group></>
}

const PRESETS: Any = { Gmail: ['smtp.gmail.com', 587, 'starttls'], Outlook: ['smtp-mail.outlook.com', 587, 'starttls'], iCloud: ['smtp.mail.me.com', 587, 'starttls'], Fastmail: ['smtp.fastmail.com', 465, 'ssl'] }
function Email({ s }: { s: Any }) {
  const [v, set] = useState<Any>({ ...s.smtp }), [to, setTo] = useState('')
  return <><Panel title="Mail server"><p class="muted">Used by newsletters and email alerts.</p><div class="pills">{Object.entries(PRESETS).map(([k, p]: any) => <button type="button" key={k} aria-pressed={v.host === p[0]} onClick={() => set({ ...v, host: p[0], port: p[1], security: p[2] })}>{k}</button>)}</div>
    <div class="form"><Field label="Server">{text(v, 'host', set, { placeholder: 'smtp.example.com' })}</Field><Field label="Port">{num(v, 'port', set, 1, 65535)}</Field><Field label="Encryption"><select value={v.security} onChange={e => { const security = e.currentTarget.value; set({ ...v, security, port: security === 'ssl' && v.port === 587 ? 465 : security === 'starttls' && v.port === 465 ? 587 : v.port }) }}><option value="starttls">STARTTLS (587)</option><option value="ssl">SSL (465)</option><option value="none">None</option></select></Field>
      <Field label="User name">{text(v, 'user', set, { autocomplete: 'off' })}</Field><Field label="Password" hint={v.pass_set ? 'Saved. Leave empty to keep it.' : 'Gmail needs an app password, not your normal one.'}>{text(v, 'pass', set, { type: 'password', autocomplete: 'new-password' })}</Field><Field label="From address">{text(v, 'from', set, { type: 'email' })}</Field><Field label="From name">{text(v, 'from_name', set)}</Field><Field label="Replies go to" hint="Optional">{text(v, 'reply_to', set, { type: 'email' })}</Field></div>
    <div class="actions"><Action kind="primary" icon="floppy" run={async () => { const r = await api('/settings/smtp', 'PUT', v); set(r.smtp) }} done="Mail server saved">Save</Action></div></Panel>
    <Panel title="Try it"><div class="sendrow"><input type="email" aria-label="Test address" placeholder="you@example.com" value={to} onInput={e => setTo(e.currentTarget.value)} /><Action disabled={!to} run={() => api('/settings/smtp/test', 'POST', { smtp: v, to })} done={`Sent to ${to}`}>Send a test email</Action></div></Panel>
    <Group s={s} title="Reading issues online" keys={['newsletter_public', 'public_url']}>{(v, set) => <><Toggle on={v.newsletter_public} onChange={x => set({ ...v, newsletter_public: x })} label="Allow reading past issues without a login" hint="Adds an 'Open in a browser' link to emails. The link has a long random address." /><Field wide label="Public address of 8-Bitrate" hint="Where people outside can reach this app">{text(v, 'public_url', set, { placeholder: 'https://bitrate.example.com' })}</Field></>}</Group></>
}

function Api({ s }: { s: Any }) {
  const q = useApi('/settings/api-key'), url = `${location.origin}/api/v2`
  return <><Panel title="Tautulli-compatible API"><p>Apps that know how to talk to Tautulli can talk to 8-Bitrate: Homepage, Homarr, Overseerr, Home Assistant and others. Give them this address and key.</p><Load q={q}>{d => <dl class="kv"><dt>Address</dt><dd><code>{location.origin}</code></dd><dt>API key</dt><dd><code>{d.api_key}</code></dd><dt>Try it</dt><dd><a href={`${url}?apikey=${d.api_key}&cmd=get_activity`} target="_blank" rel="noreferrer">get_activity</a></dd></dl>}</Load><div class="actions"><Button onClick={() => { const k = q.data?.api_key; if (!navigator.clipboard) return toast('Copying needs https. Select the key and copy it by hand.', 'bad'); navigator.clipboard.writeText(k).then(() => toast('Key copied'), () => toast('The browser did not allow copying', 'bad')) }}>Copy key</Button><Action confirm="Make a new key? Apps using the old one stop working until you update them." run={async () => { await api('/settings/api-key', 'POST'); q.reload() }} done="New key made">New key</Action></div></Panel>
    <Group s={s} title="Access" keys={['api_enabled', 'trust_proxy']}>{(v, set) => <>{s.proxy_hint && !v.trust_proxy && <p class="notice">You are connected through a reverse proxy. Turn on "Behind a reverse proxy", or a stranger's failed logins can lock you out too.</p>}<Toggle on={v.api_enabled} onChange={x => set({ ...v, api_enabled: x })} label="Allow API access" /><Toggle on={v.trust_proxy} onChange={x => set({ ...v, trust_proxy: x })} label="Behind a reverse proxy" hint="Trust the X-Forwarded headers from SWAG, Nginx Proxy Manager or Traefik. Leave off when the port is reachable directly." /></>}</Group></>
}

function Account({ s }: { s: Any }) {
  const [v, set] = useState<Any>({ user: s.admin_user, current: '', password: '', again: '' })
  return <Panel title="Your login"><div class="form"><Field label="Name">{text(v, 'user', set, { autocomplete: 'username' })}</Field><Field label="Current password">{text(v, 'current', set, { type: 'password', autocomplete: 'current-password' })}</Field><Field label="New password">{text(v, 'password', set, { type: 'password', autocomplete: 'new-password' })}</Field><Field label="New password again">{text(v, 'again', set, { type: 'password', autocomplete: 'new-password' })}</Field></div>
    <div class="actions"><Action kind="primary" run={async () => { if (v.password !== v.again) throw new Error('The two new passwords are different'); await api('/password', 'POST', v); set({ ...v, current: '', password: '', again: '' }) }} done="Login changed. Other devices were logged out.">Change login</Action><Action icon="door" run={async () => { await api('/logout', 'POST'); location.reload() }}>Log out</Action></div></Panel>
}

function Data({ s }: { s: Any }) {
  const b = useApi<Any[]>('/backups'), l = useApi<Any[]>('/logs')
  return <><Panel title="Backups" right={<Action class="small" run={async () => { await api('/backups', 'POST'); b.reload() }} done="Backup made">Back up now</Action>}><p class="muted">One is made every night, in the backups folder of your appdata.</p><Load q={b}>{(d: Any[]) => d.length ? <table><tbody>{d.map(x => <tr key={x.name}><td><a href={`/api/backups/${x.name}`} download>{x.name}</a></td><td class="nowrap">{dateTime(x.ts)}</td><td class="num">{bytes(x.size)}</td></tr>)}</tbody></table> : <p class="muted">None yet.</p>}</Load></Panel>
    <Group s={s} title="Keeping" keys={['backup_keep']}>{(v, set) => <Field label="Backups to keep">{num(v, 'backup_keep', set, 1)}</Field>}</Group>
    <Panel title="Log" right={<Button class="small" onClick={l.reload}>Refresh</Button>}><Load q={l}>{(d: Any[]) => <pre class="log">{d.map((x, i) => <div key={i} class={x.level}><time>{new Date(x.ts).toLocaleTimeString([], { hour12: false })}</time> {x.msg}</div>)}</pre>}</Load></Panel>
    <Panel title="Artwork cache"><Action run={() => api('/cache/clear', 'POST')} done="Artwork will be fetched again">Clear cached posters</Action></Panel></>
}

const TABS: [string, string][] = [['plex', 'Plex'], ['import', 'Import'], ['email', 'Email'], ['look', 'Look'], ['api', 'API'], ['login', 'Login'], ['data', 'Backups and log']]
export function SettingsPage({ tab }: { tab: string }) {
  const q = useApi('/settings'), t = TABS.some(x => x[0] === tab) ? tab : 'plex'
  return <Page title="Settings"><div class="tabs wrap" role="group" aria-label="Section">{TABS.map(([k, l]) => <button type="button" key={k} aria-pressed={k === t} onClick={() => go(`/settings/${k}`, true)}>{l}</button>)}</div><Load q={q}>{s => <div class="settings" key={t}>
    {t === 'plex' ? <Plex s={s} reload={q.reload} /> : t === 'import' ? <Panel title="Import from Tautulli"><ImportTautulli /></Panel> : t === 'email' ? <Email s={s} /> : t === 'api' ? <Api s={s} /> : t === 'login' ? <Account s={s} /> : t === 'data' ? <Data s={s} />
      : <Group s={s} title="Look" keys={['fx_pixel_posters', 'fx_scanlines', 'clock24']}>{(v, set) => <><Toggle on={v.fx_pixel_posters} onChange={x => set({ ...v, fx_pixel_posters: x })} label="Pixelate posters" hint="Hover to see the real artwork." /><Toggle on={v.fx_scanlines} onChange={x => set({ ...v, fx_scanlines: x })} label="Scanlines" hint="Like an old TV." /><Toggle on={v.clock24} onChange={x => set({ ...v, clock24: x })} label="24-hour clock" /></>}</Group>}</div>}</Load></Page>
}
