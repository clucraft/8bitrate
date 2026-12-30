import { useState } from 'preact/hooks'
import { api, dateTime, useApi, type Any } from '../lib.ts'
import { Action, Button, Empty, Field, Load, Modal, Page, Panel, text, Toggle } from '../ui.tsx'

const OPS: [string, string][] = [['is', 'is'], ['is_not', 'is not'], ['contains', 'contains'], ['not_contains', 'does not contain'], ['gt', 'is more than'], ['lt', 'is less than']]

function Editor({ n, d, close, saved }: { n: Any; d: Any; close: () => void; saved: () => void }) {
  const [v, set] = useState<Any>(n), agent = d.agents.find((a: Any) => a.key === v.agent), [words, setWords] = useState('')
  const trig = (k: string) => set({ ...v, triggers: v.triggers.includes(k) ? v.triggers.filter((x: string) => x !== k) : [...v.triggers, k] })
  const cond = (i: number, o: Any) => set({ ...v, conditions: v.conditions.map((c: Any, j: number) => (i === j ? { ...c, ...o } : c)) })
  const save = async () => { await api(n.id ? `/notifiers/${n.id}` : '/notifiers', n.id ? 'PUT' : 'POST', { ...v, active: !!v.active }); saved(); close() }
  const ev = d.events.find((e: Any) => e.key === words)
  return <Modal title={n.id ? `Edit ${n.name}` : 'New alert'} onClose={close} wide>
    <div class="form"><Field label="Send to"><select value={v.agent} onChange={e => set({ ...v, agent: e.currentTarget.value, config: {} })}>{d.agents.map((a: Any) => <option key={a.key} value={a.key}>{a.label}</option>)}</select></Field><Field label="Name">{text(v, 'name', set, { placeholder: agent.label })}</Field>
      {agent.fields.map((f: Any) => <Field key={v.agent + f.key} wide={f.key === 'url' || f.key === 'to'} label={f.label} hint={f.hint}>{text(v.config, f.key, config => set({ ...v, config }), { type: f.secret ? 'password' : 'text', autocomplete: 'off' })}</Field>)}
      <div class="field wide"><span class="label">When</span><div class="pills">{d.events.map((e: Any) => <button type="button" key={e.key} aria-pressed={v.triggers.includes(e.key)} onClick={() => trig(e.key)}>{e.label}</button>)}</div></div>
      <div class="field wide"><span class="label">Only if</span>{v.conditions.length > 1 && <select class="logic" aria-label="Combine" value={v.logic} onChange={e => set({ ...v, logic: e.currentTarget.value })}><option value="all">All of these are true</option><option value="any">Any of these is true</option></select>}
        {v.conditions.map((c: Any, i: number) => <div class="cond" key={i}><select aria-label="Field" value={c.field} onChange={e => cond(i, { field: e.currentTarget.value })}>{d.fields.map((f: string) => <option key={f} value={f}>{f.replace('_', ' ')}</option>)}</select><select aria-label="Comparison" value={c.op} onChange={e => cond(i, { op: e.currentTarget.value })}>{OPS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select><input aria-label="Value" placeholder="value, or several with commas" value={c.value} onInput={e => cond(i, { value: e.currentTarget.value })} /><Button icon="close" kind="ghost" aria-label="Remove condition" onClick={() => set({ ...v, conditions: v.conditions.filter((_: Any, j: number) => j !== i) })} /></div>)}
        <button type="button" class="link" onClick={() => set({ ...v, conditions: [...v.conditions, { field: 'user', op: 'is', value: '' }] })}>Add a condition</button></div>
      <div class="field wide"><span class="label">Wording</span><select aria-label="Edit wording for" value={words} onChange={e => setWords(e.currentTarget.value)}><option value="">Standard texts</option>{d.events.filter((e: Any) => v.triggers.includes(e.key)).map((e: Any) => <option key={e.key} value={e.key}>Edit: {e.label}{v.templates[e.key] ? ' (changed)' : ''}</option>)}</select>
        {ev && <>{(['subject', 'body'] as const).map(k => <input key={k} aria-label={k} placeholder={ev[k]} value={v.templates[words]?.[k] ?? ''} onInput={e => set({ ...v, templates: { ...v.templates, [words]: { ...v.templates[words], [k]: e.currentTarget.value } } })} />)}<span class="hint">{'{user} {title} {show} {season} {episode} {year} {library} {player} {platform} {ip} {decision} {resolution} {percent} {server} {time} {date} {url}'}</span></>}</div></div>
    <div class="actions"><Action kind="primary" run={save} done="Alert saved">Save</Action><Action run={() => api('/notifiers/test', 'POST', { ...v, active: true })} done="Test sent">Send a test</Action>{n.id && <Action kind="danger" confirm={`Delete "${n.name}"?`} run={async () => { await api(`/notifiers/${n.id}`, 'DELETE'); saved(); close() }}>Delete</Action>}</div></Modal>
}

export function Alerts() {
  const q = useApi('/notifiers'), [edit, setEdit] = useState<Any | null>(null), fresh = { name: '', agent: 'discord', active: 1, config: {}, triggers: ['play'], templates: {}, conditions: [], logic: 'all' }
  return <Page title="Alerts" right={<Button icon="bell" onClick={() => setEdit(fresh)}>New alert</Button>}><Load q={q}>{d => <>
    {d.list.length ? <div class="libs">{d.list.map((n: Any) => <div key={n.id} class={`panel alert ${n.active ? '' : 'gone'}`}><header><h2>{n.name}</h2><Toggle on={!!n.active} label={n.active ? 'On' : 'Off'} onChange={async x => { await api(`/notifiers/${n.id}`, 'PUT', { ...n, active: x }); q.reload() }} /></header><p class="muted">{d.agents.find((a: Any) => a.key === n.agent)?.label}{n.conditions.length ? `, with ${n.conditions.length} condition${n.conditions.length > 1 ? 's' : ''}` : ''}</p><ul class="tags">{n.triggers.map((t: string) => <li key={t}>{d.events.find((e: Any) => e.key === t)?.label}</li>)}</ul><Button class="small" onClick={() => setEdit(n)}>Edit</Button></div>)}</div>
      : <Empty icon="bell" title="No alerts yet">Get a message on Discord, Telegram, ntfy, Gotify, Pushover, Slack, email or any webhook when something happens.<br /><Button kind="primary" onClick={() => setEdit(fresh)}>Create an alert</Button></Empty>}
    {d.log.length > 0 && <Panel title="Sent lately" icon="history"><div class="scroll"><table><thead><tr><th>When</th><th>Alert</th><th>Message</th><th>Result</th></tr></thead><tbody>{d.log.map((l: Any) => <tr key={l.id}><td class="nowrap">{dateTime(l.ts)}</td><td>{l.name}</td><td>{l.subject}<small>{l.body}</small></td><td class={l.ok ? 'good' : 'badtext'}>{l.ok ? 'Sent' : l.error}</td></tr>)}</tbody></table></div></Panel>}
    {edit && <Editor n={edit} d={d} close={() => setEdit(null)} saved={q.reload} />}</>}</Load></Page>
}
