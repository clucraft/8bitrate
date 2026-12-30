import { ago, api, bytes, channels, codec, date, duration, hours, mbps, plural, res, useApi, type Any } from '../lib.ts'
import { Action, Empty, Icon, Load, Page, Panel, Poster, Toggle, Who } from '../ui.tsx'
import { ChartPanel } from '../charts.tsx'
import { HistoryTable } from './history.tsx'
import { Board, Shelf, TitleRow } from './home.tsx'
import { Times } from './users.tsx'

const ICON: Any = { movie: 'film', show: 'tv', artist: 'music', photo: 'star' }
const COUNTS: Any = { movie: ['movie'], show: ['show', 'season', 'episode'], artist: ['artist', 'album', 'track'], photo: ['photo'] }
const counts = (l: Any) => [l.count, l.parent_count, l.child_count].map((n, i) => (n != null && COUNTS[l.type]?.[i] ? plural(n, COUNTS[l.type][i]) : '')).filter(Boolean).join(', ')

export function Libraries() {
  const q = useApi<Any[]>('/libraries')
  return <Page title="Libraries" right={<Action icon="dice" run={async () => { await api('/plex/sync', 'POST'); q.reload() }} done="Libraries refreshed from Plex">Refresh</Action>}><Load q={q}>{(d: Any[]) => d.length ? <div class="libs">{d.map(l => <a key={l.section_id} class={`panel lib ${l.is_active ? '' : 'gone'}`} href={`/libraries/${l.section_id}`}>
    <Icon name={ICON[l.type] ?? 'library'} size={60} /><div><h2>{l.name}</h2><p class="muted">{l.is_active ? counts(l) : 'Removed from Plex'}</p><p><b>{hours(l.seconds)}</b> watched in {plural(l.plays ?? 0, 'play')}</p>{l.last_title && <p class="muted">Last: {l.last_title}, {ago(l.last_seen)}</p>}</div></a>)}</div> : <Empty icon="library" title="No libraries yet">Connect Plex in <a href="/settings/plex">Settings</a>.</Empty>}</Load></Page>
}

export function Library({ id }: { id: string }) {
  const q = useApi(`/libraries/${id}`), g = useApi(`/stats/graph/date?days=90&metric=plays&section_id=${id}`)
  const save = async (v: Any) => { await api(`/libraries/${id}`, 'PUT', v); q.reload() }
  return <Load q={q}>{d => { const l = d.library, music = l.type === 'artist'
    return <Page title={l.name}><div class="card"><Icon name={ICON[l.type] ?? 'library'} size={96} /><div class="info"><p class="muted">{counts(l)}</p><Toggle on={!!l.keep_history} onChange={x => save({ keep_history: x })} label="Record history" /><Toggle on={!!l.do_notify} onChange={x => save({ do_notify: x })} label="Alerts for new items" /></div><Times rows={d.times} /></div>
      {d.recent.length > 0 && <><h2 class="lone-h">Recently added</h2><Shelf rows={d.recent} square={music} /></>}
      <div class="two"><Board title="Most played" icon="trophy" rows={d.top} unit="plays" render={r => <TitleRow r={r} square={music} icon={ICON[l.type] ?? 'film'} />} /><Board title="Biggest fans" icon="heart" rows={d.viewers} unit="plays" render={r => <Who x={r} size={36} />} /></div>
      <ChartPanel title="Plays, last 90 days" q={g} unit="plays" kind="bars" /><h2 class="lone-h">History</h2><HistoryTable fixed={{ section_id: id }} /></Page> }}</Load>
}

export function Item({ id }: { id: string }) {
  const q = useApi(`/items/${id}`)
  return <Load q={q}>{({ item: i, children, times, viewers }) => {
    const music = ['artist', 'album', 'track'].includes(i.type), square = music, f = i.file
    const sub = i.type === 'episode' ? `Season ${i.parent_index}, episode ${i.index}` : i.type === 'season' ? i.parent_title : i.type === 'album' ? i.parent_title : ''
    return <Page title={i.title ?? 'Untitled'}>
      <nav class="crumbs" aria-label="Breadcrumb">{i.section_id > 0 && <a href={`/libraries/${i.section_id}`}>{i.library ?? 'Library'}</a>}{i.grandparent_key && <a href={`/item/${i.grandparent_key}`}>{i.grandparent_title}</a>}{i.parent_key && <a href={`/item/${i.parent_key}`}>{i.parent_title}</a>}</nav>
      <div class="item"><Poster src={i.thumb} square={square} icon={music ? 'music' : i.type === 'movie' ? 'film' : 'tv'} /><div class="info">
        <p class="facts">{[sub, i.year, i.content_rating, i.duration ? duration(i.duration / 1000) : '', i.rating ? `★ ${i.rating.toFixed(1)}` : '', i.leaves ? plural(i.leaves, music ? 'track' : 'episode') : ''].filter(Boolean).map(x => <span key={x}>{x}</span>)}</p>
        {i.missing && <p class="notice">Plex no longer has this item. Its history is still here.</p>}{i.tagline && <p class="tagline">{i.tagline}</p>}{i.summary && <p class="summary">{i.summary}</p>}
        <dl>{i.genres?.length > 0 && <><dt>Genre</dt><dd>{i.genres.join(', ')}</dd></>}{i.directors?.length > 0 && <><dt>Director</dt><dd>{i.directors.join(', ')}</dd></>}{i.actors?.length > 0 && <><dt>Cast</dt><dd>{i.actors.join(', ')}</dd></>}
          {f && <><dt>File</dt><dd>{[res(f.resolution), codec(f.video), codec(f.audio), channels(f.channels), f.container?.toUpperCase(), f.bitrate && mbps(f.bitrate), f.size && bytes(f.size)].filter(Boolean).join(', ')}</dd></>}{i.added_at > 0 && <><dt>Added</dt><dd>{date(i.added_at)}</dd></>}</dl>
        {i.url && <a class="btn" href={i.url} target="_blank" rel="noreferrer"><Icon name="play" /><span>Open in Plex</span></a>}</div></div>
      <Times rows={times} />
      {children.length > 0 && (['season', 'album'].includes(i.type) ? <Panel title={i.type === 'album' ? 'Tracks' : 'Episodes'}><div class="scroll"><table><tbody>{children.map((c: Any) => <tr key={c.rating_key}><td class="num idx">{c.index}</td><td class="title"><span><a href={`/item/${c.rating_key}`}>{c.title}</a></span></td><td class="num">{c.duration ? duration(c.duration / 1000) : ''}</td><td class="num">{plural(c.plays, 'play')}</td></tr>)}</tbody></table></div></Panel>
        : <div class="kids">{children.map((c: Any) => <a key={c.rating_key} href={`/item/${c.rating_key}`}><Poster src={c.thumb} square={music} icon={music ? 'music' : 'tv'} /><strong>{c.title}</strong><small>{[c.leaves && plural(c.leaves, music ? 'track' : 'episode'), plural(c.plays, 'play')].filter(Boolean).join(', ')}</small></a>)}</div>)}
      {viewers.length > 0 && <Panel title="Watched by" icon="users"><ul class="chips">{viewers.map((v: Any) => <li key={v.user_id}><Who x={v} size={36} /><small>{plural(v.plays, 'play')}, {hours(v.seconds)}</small></li>)}</ul></Panel>}
      <h2 class="lone-h">History</h2><HistoryTable fixed={{ any_key: id }} /></Page>
  }}</Load>
}
