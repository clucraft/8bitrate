import { useEffect, useRef, useState } from 'preact/hooks'
import { api, bytes, dateTime, plural, ui, useApi, useEvent, type Any } from '../lib.ts'
import { Action, Critter, Empty, Field, Load, Loading, Page, Panel, Tabs, text, toast, Toggle } from '../ui.tsx'

const DAYS: [string, string][] = [['1', 'Mon'], ['2', 'Tue'], ['3', 'Wed'], ['4', 'Thu'], ['5', 'Fri'], ['6', 'Sat'], ['0', 'Sun']]
const simple = (c: string) => { const m = /^(\d+) (\d+) \* \* ([0-7]|\*)$/.exec(c.trim()); return m ? { time: `${m[2]!.padStart(2, '0')}:${m[1]!.padStart(2, '0')}`, day: m[3] === '7' ? '0' : m[3]! } : null }

function Schedule({ cron, set }: { cron: string; set: (c: string) => void }) {
  const s = simple(cron), [custom, setCustom] = useState(!s)
  const put = (day: string, t: string) => { const [h, m] = t.split(':'); set(`${+m! || 0} ${+h! || 0} * * ${day}`) }
  if (custom || !s) return <Field label="Schedule (cron)" hint={<>minute hour day month weekday, in the container's time zone. <button type="button" class="link" onClick={() => { if (!s) set('0 9 * * 5'); setCustom(false) }}>Use the simple picker</button></>}><input value={cron} onInput={e => set(e.currentTarget.value)} spellcheck={false} /></Field>
  return <div class="field"><span class="label">Send every</span><div class="sched"><Tabs label="Day" value={s.day} options={[...DAYS, ['*', 'Day']]} onChange={d => put(d, s.time)} /><span class="nowrap">at <input type="time" aria-label="Time" value={s.time} onChange={e => put(s.day, e.currentTarget.value || '09:00')} /></span></div><span class="hint"><button type="button" class="link" onClick={() => setCustom(true)}>Use a cron expression instead</button></span></div>
}

function Preview({ config }: { config: Any }) {
  const [p, set] = useState<Any | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [size, setSize] = useState<'desk' | 'phone'>('desk'), n = useRef(0)
  const key = JSON.stringify({ ...config, recipients: [], user_ids: [], all_users: 0 })
  useEffect(() => { const me = ++n.current; setBusy(true); const t = setTimeout(() => api('/newsletters/preview', 'POST', { ...config, recipients: [] }).then(r => { if (me === n.current) { set(r); setErr(''); setBusy(false) } }, e => { if (me === n.current) { setErr(e.message); setBusy(false) } }), 500); return () => clearTimeout(t) }, [key])
  return <Panel class="preview" title="Preview" right={<Tabs label="Preview size" value={size} options={[['desk', 'Desktop'], ['phone', 'Phone']]} onChange={setSize} />}>
    {err ? <Empty icon="chimney" title="No preview">{err}</Empty> : !p ? <Loading /> : <><p class="subject"><span class="muted">Subject</span> {p.subject}</p><iframe class={`${size} ${busy ? 'busy' : ''}`} title="Newsletter preview" sandbox="allow-popups" srcdoc={p.html.replace('<head>', '<head><base target="_blank">')} /><p class="muted pad">With today's data. About {bytes(p.size)} per email.</p></>}</Panel>
}

function Editor({ n, users, libs, saved, gone, smtp }: { n: Any; users: Any[]; libs: Any[]; saved: () => void; gone: () => void; smtp: boolean }) {
  const [v, set] = useState<Any>(n), [mails, setMails] = useState<string>(n.config.recipients.join('\n')), [test, setTest] = useState('')
  const c = v.config, conf = (o: Any) => set({ ...v, config: { ...c, ...o } }), list = mails.split(/[\s,;]+/).filter(Boolean), full = { ...v, config: { ...c, recipients: list } }
  const toggle = (k: 'libraries', id: number) => conf({ [k]: c[k].includes(id) ? c[k].filter((x: number) => x !== id) : [...c[k], id] })
  const dirty = JSON.stringify(full) !== JSON.stringify(n), save = async (o: Any = {}) => { const r = await api(`/newsletters/${n.id}`, 'PUT', { ...full, active: !!v.active, ...o }); set({ ...r }); saved() }
  const withMail = users.filter(u => u.email && u.is_active), without = users.filter(u => !u.email && u.is_active).length, all = c.libraries.length === 0
  const reach = new Set([...list, ...(c.all_users ? withMail : withMail.filter(u => c.user_ids.includes(u.user_id))).map(u => u.email)].map(s => s.toLowerCase())).size
  // A ticked name means "gets the newsletter", whether picked here or typed as an address below. Unticking undoes both.
  const typed = new Set(list.map(s => s.toLowerCase())), gets = (u: Any) => c.user_ids.includes(u.user_id) || typed.has(u.email.toLowerCase())
  const pick = (u: Any) => {
    if (!gets(u)) return conf({ user_ids: [...c.user_ids, u.user_id] })
    conf({ user_ids: c.user_ids.filter((x: number) => x !== u.user_id) })
    if (typed.has(u.email.toLowerCase())) setMails(list.filter(s => s.toLowerCase() !== u.email.toLowerCase()).join('\n'))
  }
  return <div class="letter"><div>
    <Panel title="Issue" right={<Toggle on={!!v.active} onChange={x => set({ ...v, active: Number(x) })} label={v.active ? 'On' : 'Off'} />}><div class="form">
      <Field label="Name">{text(v, 'name', set)}</Field><Field label="Look back" hint="How many days of additions to include"><input type="number" min={1} max={90} value={c.window_days} onInput={e => conf({ window_days: e.currentTarget.valueAsNumber || 7 })} /></Field>
      <Schedule cron={v.cron} set={cron => set({ ...v, cron })} />
      <Field wide label="Subject" hint="{server_name} {summary} {start_date} {end_date} {movie_count} {show_count} {episode_count} {album_count}"><input value={c.subject} onInput={e => conf({ subject: e.currentTarget.value })} /></Field>
      <Field wide label="Personal note at the top"><textarea rows={3} value={c.intro} onInput={e => conf({ intro: e.currentTarget.value })} placeholder="Optional" /></Field></div></Panel>
    <Panel title="Contents"><div class="form"><div class="field wide"><span class="label">Libraries</span><div class="pills"><button type="button" aria-pressed={all} onClick={() => conf({ libraries: [] })}>All</button>{libs.filter(l => l.is_active && l.type !== 'photo').map(l => <button type="button" key={l.section_id} aria-pressed={c.libraries.includes(l.section_id)} onClick={() => toggle('libraries', l.section_id)}>{l.name}</button>)}</div></div>
      <Toggle on={c.show_summaries} onChange={x => conf({ show_summaries: x })} label="Plot summaries" /><Toggle on={c.show_top} onChange={x => conf({ show_top: x })} label="Most played this period" hint="Titles and play counts, never who watched." /><Toggle on={c.show_stats} onChange={x => conf({ show_stats: x })} label="Server totals" /><Toggle on={c.skip_empty} onChange={x => conf({ skip_empty: x })} label="Skip when nothing is new" /></div></Panel>
    <Panel title="Recipients" right={<span class="muted">{plural(reach, 'person', 'people')}</span>}><div class="form"><Toggle on={c.all_users} onChange={x => conf({ all_users: x })} label="Everyone with access to the server" hint={`${plural(withMail.length, 'user')} with a known email${without ? `, ${without} without` : ''}. New friends are included automatically.`} />
      {!c.all_users && <div class="field wide"><span class="label">Plex users: {withMail.filter(gets).length} of {withMail.length} get it</span><div class="pills people">{withMail.map(u => <button type="button" key={u.user_id} title={u.email} aria-pressed={gets(u)} onClick={() => pick(u)}><Tick /><Critter id={u.user_id} sprite={u.sprite} />{u.friendly_name || u.username}</button>)}</div><small>Click a name to add or remove someone, then save.</small></div>}
      <Field wide label="Other addresses" hint="For people without Plex, one per line. Everyone gets their own copy, so nobody sees the other addresses."><textarea rows={3} value={mails} onInput={e => setMails(e.currentTarget.value)} spellcheck={false} /></Field></div></Panel>
    <Panel title="Send">{!smtp && <p class="notice">Email is not set up yet. <a href="/settings/email">Add your mail server</a> first.</p>}<div class="sendrow"><input type="email" placeholder="you@example.com" aria-label="Test address" value={test} onInput={e => setTest(e.currentTarget.value)} /><Action disabled={!smtp || !test} run={async () => { await save(); await api(`/newsletters/${n.id}/send`, 'POST', { test_to: test }) }} done={`Test sent to ${test}`}>Send a test</Action>
      <Action disabled={!smtp || !reach} confirm={`Send this issue to ${plural(reach, 'person', 'people')} right now?`} run={async () => { await save(); const r = await api(`/newsletters/${n.id}/send`, 'POST', {}); toast(r.failed.length ? `Sent to ${r.sent}, failed for ${r.failed.join(', ')}` : `Sent to ${plural(r.sent, 'person', 'people')}`, r.failed.length ? 'bad' : 'ok') }}>Send now</Action></div></Panel>
    <div class="actions sticky"><Action kind="primary" icon="floppy" disabled={!dirty} run={() => save()} done="Newsletter saved">{dirty ? 'Save changes' : 'Saved'}</Action><Action kind="danger" confirm={`Delete "${n.name}"?`} run={async () => { await api(`/newsletters/${n.id}`, 'DELETE'); gone() }}>Delete</Action></div>
  </div><Preview config={full.config} /></div>
}

const Tick = () => <svg class="tick" viewBox="0 0 9 9" width="18" height="18" shape-rendering="crispEdges" aria-hidden="true"><path fill="currentColor" d="M0 0h9v9h-9zM1 1v7h7v-7z" fill-rule="evenodd" /><path class="mark" fill="currentColor" d="M2 4h1v2h-1zM3 5h1v2h-1zM4 4h1v2h-1zM5 3h1v2h-1zM6 2h1v2h-1z" /></svg>

export function Newsletters() {
  const q = useApi('/newsletters'), users = useApi<Any[]>('/users'), libs = useApi<Any[]>('/libraries'), [id, setId] = useState<number | null>(null)
  useEvent('newsletter', q.reload)
  const add = async () => { const n = await api('/newsletters', 'POST', { name: 'Weekly newsletter' }); setId(n.id); q.reload() }
  return <Page title="Newsletter" right={<Action icon="mail" run={add}>New newsletter</Action>}><Load q={q}>{d => {
    if (!d.list.length) return <Empty icon="mail" title="Tell your friends what's new">A weekly email with everything added to Plex: posters, episodes, albums and the week's favourites.<br /><Action kind="primary" icon="mail" run={add}>Create a newsletter</Action></Empty>
    const n = d.list.find((x: Any) => x.id === id) ?? d.list[0]
    return <>{d.list.length > 1 && <Tabs label="Newsletter" value={n.id} options={d.list.map((x: Any) => [x.id, x.name])} onChange={setId} />}
      <p class="nextup">{n.active ? (n.next ? <>Next issue {new Date(n.next * 1000).toLocaleString([], { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: !ui.clock24 })}, to {plural(n.recipient_count, 'person', 'people')}.</> : 'This schedule never comes round.') : 'Switched off. Nothing is sent until you turn it on and save.'}</p>
      {users.data && libs.data ? <Editor key={n.id} n={n} users={users.data} libs={libs.data} saved={q.reload} gone={() => { setId(null); q.reload() }} smtp={d.smtp_ready} /> : <Loading />}
      {d.log.length > 0 && <Panel title="Past issues" icon="history"><div class="scroll"><table><thead><tr><th>Sent</th><th>Subject</th><th class="num">Items</th><th class="num">People</th><th>Result</th></tr></thead><tbody>{d.log.map((l: Any) => <tr key={l.id}><td class="nowrap">{dateTime(l.ts)}</td><td>{l.recipients ? <a href={`/api/newsletters/archive/${l.uuid}`} target="_blank">{l.subject}</a> : l.name ?? 'Deleted newsletter'}<small>{l.kind}</small></td><td class="num">{l.items}</td><td class="num">{l.recipients}</td><td class={l.ok ? 'good' : 'badtext'}>{l.ok ? l.error ?? 'Sent' : l.error}</td></tr>)}</tbody></table></div></Panel>}</>
  }}</Load></Page>
}
