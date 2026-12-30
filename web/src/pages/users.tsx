import { useState } from 'preact/hooks'
import { ChartPanel } from '../charts.tsx'
import { ago, api, date, hours, plural, useApi, useEvent, type Any } from '../lib.ts'
import { Action, Bar, Button, Critter, Empty, Icon, Load, Modal, Page, Panel, Stat, text, toast, Toggle } from '../ui.tsx'
import { Board, TitleRow } from './home.tsx'
import { HistoryTable } from './history.tsx'

export const PERIOD: Any = { 1: 'Today', 7: '7 days', 30: '30 days', 0: 'All time' }
export const Times = ({ rows }: { rows: Any[] }) => <div class="stats">{rows.map(t => <Stat key={t.days} value={hours(t.seconds)} label={PERIOD[t.days]} sub={plural(t.plays, 'play')} />)}</div>

export function Users() {
  const q = useApi<Any[]>('/users'), [find, setFind] = useState(''), [all, setAll] = useState(false)
  useEvent('history', q.reload)
  return <Page title="Users" right={<><input type="search" placeholder="Find a user" aria-label="Find a user" value={find} onInput={e => setFind(e.currentTarget.value)} /><Action icon="dice" run={async () => { await api('/plex/sync', 'POST'); q.reload() }} done="Users refreshed from Plex">Refresh</Action></>}>
    <Load q={q}>{(d: Any[]) => {
      const hidden = d.filter(u => !u.is_active && !u.plays).length, rows = d.filter(u => (all || u.is_active || u.plays) && `${u.friendly_name} ${u.username} ${u.email}`.toLowerCase().includes(find.toLowerCase()))
      return <Panel class="flush"><div class="scroll"><table class="people"><thead><tr><th>User</th><th>Last seen</th><th>Last watched</th><th>Player</th><th class="num">Plays</th><th class="num">Time</th></tr></thead><tbody>
        {rows.map(u => <tr key={u.user_id} class={u.is_active ? '' : 'gone'}><td><a class="who big" href={`/users/${u.user_id}`}><Critter id={u.user_id} sprite={u.sprite} size={36} /><span>{u.friendly_name || u.username}<small>{u.is_admin ? 'Owner' : u.is_active ? u.username : 'No longer has access'}</small></span></a></td><td class="nowrap">{ago(u.last_seen)}</td><td class="title"><span>{u.last_key ? <a href={`/item/${u.last_key}`}>{u.last_title}</a> : <span class="muted">Nothing yet</span>}</span></td><td>{u.last_player}<small>{u.last_platform}</small></td><td class="num">{(u.plays ?? 0).toLocaleString()}</td><td class="num">{u.seconds ? hours(u.seconds) : '0h'}</td></tr>)}</tbody></table></div>
        {!rows.length && <Empty icon="users" title="Nobody by that name" />}{hidden > 0 && <footer class="pager"><button type="button" class="link" onClick={() => setAll(!all)}>{all ? 'Hide' : 'Show'} {plural(hidden, 'former user')} without plays</button></footer>}</Panel>
    }}</Load></Page>
}

function Edit({ u, close, saved }: { u: Any; close: () => void; saved: () => void }) {
  const [v, set] = useState<Any>({ friendly_name: u.friendly_name ?? '', email: u.email ?? '', keep_history: !!u.keep_history, do_notify: !!u.do_notify, sprite: u.sprite ?? 0 })
  return <Modal title={`Edit ${u.friendly_name || u.username}`} onClose={close}>
    <div class="reroll"><Critter id={u.user_id} sprite={v.sprite} size={96} /><div><p class="muted">Not a good likeness?</p><Button icon="dice" onClick={() => set({ ...v, sprite: v.sprite + 1 })}>Roll again</Button></div></div>
    <div class="form"><label class="field"><span class="label">Display name</span>{text(v, 'friendly_name', set)}</label><label class="field"><span class="label">Email for newsletters</span>{text(v, 'email', set, { type: 'email' })}<small>Your change stays, whatever Plex says. Empty means no newsletter.</small></label>
      <Toggle on={v.keep_history} onChange={x => set({ ...v, keep_history: x })} label="Record history" hint="Off means new plays are not saved." /><Toggle on={v.do_notify} onChange={x => set({ ...v, do_notify: x })} label="Send alerts about this user" /></div>
    <div class="actions"><Action kind="primary" run={async () => { await api(`/users/${u.user_id}`, 'PUT', v); saved(); close() }} done="Saved">Save</Action><Action kind="danger" confirm={`Delete every play by ${u.friendly_name || u.username}? This cannot be undone.`} run={async () => { const r = await api(`/users/${u.user_id}/history`, 'DELETE'); toast(`${plural(r.deleted, 'row')} deleted`); saved(); close() }}>Delete history</Action></div>
  </Modal>
}

export function Badges({ all, earned }: { all: Any[]; earned: Any[] }) {
  const have = new Map(earned.map(b => [b.key, b.earned]))
  return <ul class="badges">{[...all].sort((a, b) => Number(have.has(b.key)) - Number(have.has(a.key))).map(a => <li key={a.key} class={have.has(a.key) ? 'got' : ''}><Icon name={a.icon} size={36} /><div><strong>{a.name}</strong><span>{a.text}</span><small>{have.has(a.key) ? date(have.get(a.key)) : `${a.xp} XP`}</small></div></li>)}</ul>
}

export function User({ id }: { id: string }) {
  const q = useApi(`/users/${id}`), cal = useApi(`/stats/graph/calendar?user_id=${id}&metric=seconds`), hour = useApi(`/stats/graph/hour?user_id=${id}&metric=seconds&days=0`), [edit, setEdit] = useState(false)
  return <Load q={q}>{d => { const u = d.user, name = u.friendly_name || u.username, s = d.score
    return <Page title={name} right={<Button icon="gear" onClick={() => setEdit(true)}>Edit</Button>}>
      <div class="card"><Critter id={u.user_id} sprite={u.sprite} size={120} /><div class="info"><p class="muted">{[u.username, u.email, u.is_admin && 'Owner', u.is_home && !u.is_admin && 'Plex Home', !u.is_active && 'No longer has access'].filter(Boolean).join(' · ')}</p>
        {s ? <><p class="lvl"><strong>Level {s.level}</strong><span>{s.into.toLocaleString()} / {s.need.toLocaleString()} XP</span></p><Bar value={(s.into / s.need) * 100} kind="xp" /></> : <p>No plays yet.</p>}</div><Times rows={d.times} /></div>
      <ChartPanel title="The past year" q={cal} unit="seconds" kind="calendar" />
      <div class="boards"><Board title="Movies" icon="film" rows={d.top.movies} unit="plays" render={r => <TitleRow r={r} icon="film" />} /><Board title="TV shows" icon="tv" rows={d.top.tv} unit="plays" render={r => <TitleRow r={{ ...r, year: null }} icon="tv" />} /><Board title="Music" icon="music" rows={d.top.music} unit="plays" render={r => <TitleRow r={r} square icon="music" />} /></div>
      <div class="two"><ChartPanel title="Time of day" q={hour} unit="seconds" kind="bars" />
        <Panel title="Players"><div class="scroll"><table><thead><tr><th>Player</th><th>Last used</th><th class="num">Plays</th><th class="num">Time</th></tr></thead><tbody>{d.players.map((p: Any) => <tr key={p.player + p.last_play}><td>{p.player}<small>{p.product}</small></td><td class="nowrap">{ago(p.last_play)}</td><td class="num">{p.plays}</td><td class="num">{hours(p.seconds)}</td></tr>)}</tbody></table></div></Panel></div>
      <Panel title="Badges" icon="trophy" right={<span class="muted">{s?.badges.length ?? 0} of {d.achievements.length}</span>}><Badges all={d.achievements} earned={s?.badges ?? []} /></Panel>
      <Panel title="Addresses"><div class="scroll"><table><thead><tr><th>Address</th><th>Where</th><th>First seen</th><th>Last seen</th><th class="num">Plays</th></tr></thead><tbody>{d.addresses.slice(0, 15).map((a: Any) => <Address key={a.ip} a={a} />)}</tbody></table></div></Panel>
      <h2 class="lone-h">History</h2><HistoryTable fixed={{ user_id: id }} hideUser />
      {edit && <Edit u={u} close={() => setEdit(false)} saved={q.reload} />}</Page> }}</Load>
}
function Address({ a }: { a: Any }) {
  const g = useApi(`/geo/${encodeURIComponent(a.ip)}`).data
  return <tr><td>{a.ip}</td><td>{!g ? '…' : g.local ? 'Home network' : [g.city, g.country].filter(Boolean).join(', ') || 'Unknown'}</td><td class="nowrap">{date(a.first_seen)}</td><td class="nowrap">{ago(a.last_seen)}</td><td class="num">{a.plays}</td></tr>
}
