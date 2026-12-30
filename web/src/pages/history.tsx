import { useEffect, useState } from 'preact/hooks'
import { api, channels, codec, date, DECISION, duration, go, mbps, plural, qs, res, time, titles, typeIcon, useApi, useEvent, useLocation, type Any } from '../lib.ts'
import { Bar, Button, Empty, Icon, Load, Loading, Modal, Page, Panel, Poster, Tabs, Tag, toast, Who } from '../ui.tsx'

function Detail({ id, onClose, onDeleted }: { id: number; onClose: () => void; onDeleted: () => void }) {
  const q = useApi(`/history/${id}`)
  return <Modal title="Stream details" onClose={onClose} wide><Load q={q}>{h => {
    const row = (l: string, a: any, b?: any) => (a || b ? <tr key={l}><th>{l}</th><td>{a || 'Unknown'}</td><td>{b || a}</td></tr> : null), v = h.media_type !== 'track', [a, b] = titles(h)
    const place = h.geo?.local ? 'home network' : [h.geo?.city, h.geo?.country].filter(Boolean).join(', '), key = h.grandparent_rating_key ?? h.rating_key
    return <div class="detail"><div class="dtop"><Poster src={h.grandparent_thumb ?? h.thumb} icon={typeIcon(h)} /><div><h3><a href={`/item/${key}`} onClick={onClose}>{a}</a></h3><p>{b}</p><p class="line"><Who x={{ ...h, user: h.friendly_name }} /> <Tag kind={h.decision} /></p>
      <p class="muted">{date(h.started)}, {time(h.started)} to {time(h.stopped)}. Watched {duration(h.seconds)}{h.paused > 0 && `, paused ${duration(h.paused)}`}.</p>
      <p class="muted">{[h.player, h.product, h.platform && `${h.platform} ${h.platform_version ?? ''}`].filter(Boolean).join(' · ')}</p>
      <p class="muted">{h.ip}{place && ` (${place})`}{h.secure ? ', encrypted' : ''}{h.relayed ? ', through Plex Relay' : ''}</p></div></div>
      <div class="scroll"><table class="compare"><thead><tr><th /><th>File</th><th>Sent to player</th></tr></thead><tbody>
        {row('Container', h.container?.toUpperCase(), h.stream_container?.toUpperCase())}{row('Bitrate', h.bitrate && mbps(h.bitrate), h.stream_bitrate && mbps(h.stream_bitrate))}
        {v && row('Video', [res(h.video_resolution), codec(h.video_codec)].join(' ').trim(), [res(h.stream_video_resolution), codec(h.stream_video_codec)].join(' ').trim())}{v && row('Range', h.video_range, h.stream_video_range)}
        {row('Audio', [codec(h.audio_codec), channels(h.audio_channels)].join(' ').trim(), [codec(h.stream_audio_codec), channels(h.stream_audio_channels)].join(' ').trim())}{h.subtitle_codec && row('Subtitles', [h.subtitle_language, codec(h.subtitle_codec)].filter(Boolean).join(' '), h.subtitle_decision)}
        {row('Decision', 'Original', `${DECISION[h.decision]}${h.hw_encode ? ' (hardware)' : ''}`)}</tbody></table></div>
      <div class="actions"><Button kind="danger" onClick={async () => { if (!confirm('Delete this play from history? This cannot be undone.')) return; try { await api('/history/delete', 'POST', { ids: [id] }); toast('Play deleted'); onDeleted(); onClose() } catch (e: any) { toast(e.message, 'bad') } }}>Delete play</Button></div></div>
  }}</Load></Modal>
}

function Parts({ r, open }: { r: Any; open: (id: number) => void }) {
  const q = useApi(`/history?grouped=0&ref_id=${r.ref_id}&limit=50&dir=asc`)
  return <tr class="parts"><td colSpan={8}>{q.data ? <ul>{q.data.rows.map((p: Any) => <li key={p.id}><button type="button" class="link" onClick={() => open(p.id)}>{date(p.started)}, {time(p.started)}</button> on {p.player}, {duration(p.seconds)}, up to {p.percent}%</li>)}</ul> : <Loading />}</td></tr>
}

/** History as a table. Used on its own page and, with a fixed filter, inside user, library and title pages. */
export function HistoryTable({ fixed = {}, hideUser }: { fixed?: Any; hideUser?: boolean }) {
  const { path, query } = useLocation()
  const f: Any = { media_type: query.type ?? '', decision: query.decision ?? '', user_id: query.user ?? '', from: query.from ?? '', to: query.to ?? '', sort: query.sort ?? 'started', dir: query.dir ?? 'desc', page: +(query.page ?? 1), grouped: query.grouped ?? '1' }
  const [text, setText] = useState(query.q ?? ''), [detail, setDetail] = useState<number | null>(null), [open, setOpen] = useState<number | null>(null), [edit, setEdit] = useState(false), [picked, setPicked] = useState(new Set<string>())
  const set = (o: Any) => { const n: Any = { type: f.media_type, decision: f.decision, user: f.user_id, from: f.from, to: f.to, sort: f.sort === 'started' ? '' : f.sort, dir: f.dir === 'desc' ? '' : f.dir, page: '', grouped: f.grouped === '1' ? '' : '0', q: query.q, ...o }; go(path + qs(n), true) }
  useEffect(() => { if (text === (query.q ?? '')) return; const t = setTimeout(() => set({ q: text }), 250); return () => clearTimeout(t) }, [text])
  const size = 25, params = { ...f, page: '', search: query.q, ...fixed }
  const q = useApi(`/history${qs({ ...params, limit: size, offset: (f.page - 1) * size })}`), users = useApi<Any[]>(hideUser ? null : '/users')
  useEvent('history', q.reload)
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / size)) : 1
  const Sort = ({ k, children, num }: { k: string; children: string; num?: boolean }) => <th class={num ? 'num' : ''} aria-sort={f.sort === k ? (f.dir === 'asc' ? 'ascending' : 'descending') : undefined}><button type="button" onClick={() => set({ sort: k, dir: f.sort === k && f.dir === 'desc' ? 'asc' : 'desc' })}>{children}{f.sort === k && <i class={`caret ${f.dir}`} />}</button></th>
  const remove = async () => {
    const ids = [...picked].flatMap(x => x.split(',').map(Number))
    if (!confirm(`Delete ${plural(picked.size, 'play')} from history? This cannot be undone.`)) return
    try { await api('/history/delete', 'POST', { ids }); toast(`${plural(picked.size, 'play')} deleted`); setPicked(new Set()); q.reload() } catch (e: any) { toast(e.message, 'bad') }
  }
  return <Panel class="flush">
    <div class="filters">
      <input type="search" placeholder="Title, player, user or address" aria-label="Search history" value={text} onInput={e => setText(e.currentTarget.value)} />
      <select aria-label="Type" value={f.media_type} onChange={e => set({ type: e.currentTarget.value })}><option value="">All types</option><option value="movie">Movies</option><option value="episode">TV</option><option value="track">Music</option><option value="live">Live TV</option></select>
      <select aria-label="Stream" value={f.decision} onChange={e => set({ decision: e.currentTarget.value })}><option value="">All streams</option>{Object.entries(DECISION).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      {!hideUser && <select aria-label="User" value={f.user_id} onChange={e => set({ user: e.currentTarget.value })}><option value="">Everyone</option>{users.data?.map(u => <option key={u.user_id} value={u.user_id}>{u.friendly_name || u.username}</option>)}</select>}
      <span class="dates"><input type="date" aria-label="From" value={f.from} onChange={e => set({ from: e.currentTarget.value })} /><span>to</span><input type="date" aria-label="To" value={f.to} onChange={e => set({ to: e.currentTarget.value })} /></span>
      <Tabs label="Resumed plays" value={f.grouped} options={[['1', 'Grouped'], ['0', 'Every part']]} onChange={v => set({ grouped: v === '1' ? '' : '0' })} />
    </div>
    {q.error ? <Empty icon="chimney" title="That did not load">{q.error}</Empty> : !q.data ? <Loading /> : !q.data.total ? <Empty icon="history" title="No plays match">{query.q || f.media_type || f.decision || f.user_id || f.from ? 'Try fewer filters.' : 'Plays show up here once they are over.'}</Empty> : <div class="scroll"><table class="history"><thead><tr>{edit && <th />}<Sort k="started">When</Sort>{!hideUser && <Sort k="user">User</Sort>}<Sort k="full_title">Title</Sort><Sort k="player">Player</Sort><th>Stream</th><Sort k="seconds" num>Watched</Sort><Sort k="percent">Progress</Sort></tr></thead>
      <tbody>{q.data.rows.map((r: Any) => { const [a, b] = titles(r); return <>
        <tr key={r.id} class={r.watched ? 'done' : ''}>{edit && <td><input type="checkbox" aria-label="Select" checked={picked.has(String(r.ids))} onChange={e => { const s = new Set(picked); if (e.currentTarget.checked) s.add(String(r.ids)); else s.delete(String(r.ids)); setPicked(s) }} /></td>}
          <td class="when"><button type="button" class="link" onClick={() => setDetail(r.id)}>{date(r.last_started)}</button><small>{time(r.last_started)}</small></td>{!hideUser && <td><Who x={r} /></td>}
          <td class="title"><Icon name={typeIcon(r)} /><span><a href={`/item/${r.rating_key}`}>{a}</a><small>{b}</small></span></td><td class="player">{r.player}<small>{r.platform}</small></td><td><Tag kind={r.decision} /></td>
          <td class="num">{duration(r.seconds)}{r.parts > 1 && <button type="button" class="link sm" aria-expanded={open === r.ref_id} onClick={() => setOpen(open === r.ref_id ? null : r.ref_id)}>{r.parts} parts</button>}</td><td class="prog"><Bar value={r.percent} kind={r.watched ? 'full' : ''} /><small>{r.percent}%</small></td></tr>
        {open === r.ref_id && <Parts key={`p${r.id}`} r={r} open={setDetail} />}</> })}</tbody></table></div>}
    {q.data && q.data.total > 0 && <footer class="pager"><span>{plural(q.data.total, 'play')}, {duration(q.data.seconds, true)}</span><span class="right">{edit && picked.size > 0 && <Button kind="danger" class="small" onClick={remove}>Delete {picked.size}</Button>}<button type="button" class="link" onClick={() => { setEdit(!edit); setPicked(new Set()) }}>{edit ? 'Done' : 'Select'}</button><a class="link" href={`/api/history.csv${qs(params)}`} download>Export CSV</a>
      <Button class="small" disabled={f.page <= 1} onClick={() => set({ page: f.page - 1 })}>Newer</Button><span>{f.page} / {pages.toLocaleString()}</span><Button class="small" disabled={f.page >= pages} onClick={() => set({ page: f.page + 1 })}>Older</Button></span></footer>}
    {detail !== null && <Detail id={detail} onClose={() => setDetail(null)} onDeleted={q.reload} />}
  </Panel>
}
export const History = () => <Page title="History"><HistoryTable /></Page>
