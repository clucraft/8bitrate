import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { ago, api, channels, clock, codec, date, DECISION, hours, mbps, plural, res, time, titles, typeIcon, useApi, useEvent, useLast, type Any } from '../lib.ts'
import { Street } from '../scene.tsx'
import { Bar, Button, Empty, Icon, Load, Loading, Modal, Panel, Poster, Tabs, Tag, toast, Who } from '../ui.tsx'

export const RANGES: [number, string][] = [[7, '7 days'], [30, '30 days'], [90, '90 days'], [365, 'Year'], [0, 'All']]
export const METRICS: ['plays' | 'seconds', string][] = [['plays', 'Plays'], ['seconds', 'Time']]

/* ---------- now playing ---------- */

function change(a: string, b: string, decision?: string | null) { return !b || a === b || decision !== 'transcode' ? <span>{a || b}</span> : <span>{a} <em class="arrow" aria-label="becomes">&gt;</em> {b}</span> }

function Stop({ s, close }: { s: Any; close: () => void }) {
  const [reason, set] = useState('Sorry, the server needs a short break.'), [busy, setBusy] = useState(false)
  return <Modal title={`Stop ${s.user}'s stream?`} onClose={close}><p class="muted">{s.full_title}</p><label class="field wide"><span class="label">Message shown on their screen</span><input value={reason} onInput={e => set(e.currentTarget.value)} /></label>
    <div class="actions"><Button kind="danger" busy={busy} onClick={async () => { setBusy(true); try { await api(`/activity/${s.session_key}/stop`, 'POST', { reason }); toast('Stream stopped'); close() } catch (e: any) { toast(e.message, 'bad'); setBusy(false) } }}>Stop stream</Button><Button kind="ghost" onClick={close}>Keep playing</Button></div></Modal>
}

function Session({ s, flash }: { s: Any; flash: boolean }) {
  const [now, tick] = useState(Date.now()), base = useRef({ at: Date.now(), offset: s.view_offset }), [stop, setStop] = useState(false), [more, setMore] = useState(false)
  if (base.current.offset !== s.view_offset) base.current = { at: Date.now(), offset: s.view_offset }
  useEffect(() => { if (s.state !== 'playing') return; const t = setInterval(() => tick(Date.now()), 1000); return () => clearInterval(t) }, [s.state])
  const off = Math.min(s.duration || Infinity, base.current.offset + (s.state === 'playing' ? Math.max(0, now - base.current.at) : 0)), [a, b] = titles(s), left = s.duration - off, music = s.media_type === 'track'
  const key = s.grandparent_rating_key ?? s.rating_key
  return (
    <article id={`s-${s.id}`} class={`session ${s.state} ${flash ? 'flash' : ''}`}>
      <a href={`/item/${key}`} class="art" tabIndex={-1} aria-hidden="true"><Poster src={s.grandparent_thumb && !music ? s.grandparent_thumb : s.parent_thumb && music ? s.parent_thumb : s.thumb} square={music} icon={typeIcon(s)} /></a>
      <div class="body">
        <header><div class="names"><h3><a href={`/item/${key}`}>{a}</a></h3><p>{b}</p></div><Tag kind={s.decision} /></header>
        <Bar value={s.duration ? (off / s.duration) * 100 : 0} kind={s.decision.replace(' ', '-')} buffered={s.transcode?.progress} />
        <div class="times"><span>{s.state !== 'playing' && <Icon name={s.state === 'paused' ? 'pause' : 'hourglass'} size={12} />}{s.state === 'playing' ? '' : s.state === 'paused' ? 'Paused, ' : 'Buffering, '}{clock(off)}{s.duration ? ` / ${clock(s.duration)}` : ''}</span>{s.duration > 0 && s.state === 'playing' && !s.live && <span>ends {time((now + left) / 1000)}</span>}</div>
        <dl>
          {!music && <><dt>Video</dt><dd>{change([res(s.video_resolution), codec(s.video_codec), s.video_range !== 'SDR' && s.video_range].filter(Boolean).join(' '), [res(s.stream_video_resolution), codec(s.stream_video_codec), s.stream_video_range !== 'SDR' && s.stream_video_range].filter(Boolean).join(' '), s.video_decision)}</dd></>}
          <dt>Audio</dt><dd>{change([codec(s.audio_codec), channels(s.audio_channels)].join(' '), [codec(s.stream_audio_codec), channels(s.stream_audio_channels)].join(' '), s.audio_decision)}</dd>
          {more && <>{s.subtitle_codec && <><dt>Subtitles</dt><dd>{[s.subtitle_language, codec(s.subtitle_codec), s.subtitle_decision].filter(Boolean).join(', ')}</dd></>}
            <dt>Stream</dt><dd>{DECISION[s.decision]}, {s.stream_container?.toUpperCase()}{s.transcode ? `, ${s.transcode.speed.toFixed(1)}x speed${s.hw_encode || s.hw_decode ? ', hardware' : ''}${s.transcode.throttled ? ', throttled' : ''}` : ''}</dd>
            <dt>Address</dt><dd>{s.ip} ({s.location === 'lan' ? 'home network' : s.relayed ? 'relay' : 'remote'}{s.secure ? ', encrypted' : ''})</dd><dt>App</dt><dd>{[s.product, s.product_version].filter(Boolean).join(' ')}</dd></>}
        </dl>
        <footer><Who x={s} /><span class="on">{s.player}</span><span class="bw">{mbps(s.bandwidth)}</span><span class="acts"><button type="button" class="link" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Less' : 'More'}</button><button type="button" class="link" onClick={() => setStop(true)}>Stop</button></span></footer>
      </div>
      {stop && <Stop s={s} close={() => setStop(false)} />}
    </article>
  )
}

/* ---------- boards ---------- */

export function Board({ title, icon, rows, unit, render, note }: { title: string; icon: string; rows: Any[]; unit: 'plays' | 'seconds' | 'users'; render: (r: Any, i: number) => ComponentChildren; note?: ComponentChildren }) {
  return <Panel class="board" title={title} icon={icon} right={note}>{rows.length ? <ol>{rows.map((r, i) => <li key={i}>{render(r, i)}<b>{unit === 'plays' ? r.plays : unit === 'users' ? r.users : hours(r.seconds)}</b></li>)}</ol> : <p class="muted pad">Nothing here yet.</p>}</Panel>
}
export const TitleRow = ({ r, square, icon }: { r: Any; square?: boolean; icon: string }) => <a class="trow" href={r.rating_key ? `/item/${r.rating_key}` : '#'}><Poster src={r.thumb} square={square} icon={icon} class="mini" /><span>{r.title}{r.year && !square ? <small>{r.year}</small> : null}</span></a>

function Boards() {
  const [days, setDays] = useState(30), [metric, setMetric] = useState<'plays' | 'seconds'>('plays'), [pop, setPop] = useState<'top' | 'popular'>('top')
  const q = useApi(`/stats/home?days=${days}&metric=${metric}&limit=5`)
  useEvent('history', q.reload)
  const unit = pop === 'popular' ? 'users' : metric
  return <>
    <header class="shead"><h2>High scores</h2><div class="right"><Tabs label="Ranking" value={pop} options={[['top', 'Most played'], ['popular', 'Most viewers']]} onChange={setPop} /><Tabs label="Count by" value={metric} options={METRICS} onChange={setMetric} /><Tabs label="Period" value={days} options={RANGES} onChange={setDays} /></div></header>
    <Load q={q}>{d => <div class="boards">
      <Board title="Movies" icon="film" rows={d[`${pop}_movies`]} unit={unit} render={r => <TitleRow r={r} icon="film" />} />
      <Board title="TV shows" icon="tv" rows={d[`${pop}_tv`]} unit={unit} render={r => <TitleRow r={{ ...r, year: null }} icon="tv" />} />
      <Board title="Music" icon="music" rows={d[`${pop}_music`]} unit={unit} render={r => <TitleRow r={r} square icon="music" />} />
      <Board title="Users" icon="users" rows={d.top_users} unit={metric} render={r => <Who x={r} size={36} />} />
      <Board title="Platforms" icon="gamepad" rows={d.top_platforms} unit={metric} render={r => <span class="plain">{r.title}</span>} />
      <Panel class="board" title="Busiest moment" icon="flame"><ol class="peaks">{([['total', 'Streams at once'], ['transcode', 'Transcodes'], ['copy', 'Direct streams'], ['direct', 'Direct plays']] as const).map(([k, l]) => <li key={k}><span class="plain">{l}{d.most_concurrent[k].count > 0 && <small>{date(d.most_concurrent[k].at)}, {time(d.most_concurrent[k].at)}</small>}</span><b>{d.most_concurrent[k].count}</b></li>)}</ol></Panel>
    </div>}</Load>
  </>
}

export function Shelf({ rows, square }: { rows: Any[]; square?: boolean }) {
  return <div class="shelf">{rows.map(r => { const ep = r.media_type === 'episode', [a, b] = ep ? [r.grandparent_title, r.items > 1 ? plural(r.items, 'episode') : titles(r)[1]] : titles(r); return <a key={r.rating_key} href={`/item/${ep ? r.grandparent_rating_key : r.rating_key}`}><Poster src={ep ? r.grandparent_thumb : r.thumb} square={square || r.media_type === 'album'} icon={typeIcon(r)} /><span class="plank" /><strong>{a}</strong><small>{b}</small><small>{ago(r.added_at)}</small></a> })}</div>
}
function Recent() {
  const q = useApi<Any[]>('/recent?limit=20')
  useEvent('library', q.reload)
  if (q.data && !q.data.length) return null
  return <><header class="shead"><h2>Fresh on the shelf</h2><div class="right"><a class="link" href="/newsletter">Send as newsletter</a></div></header><Load q={q}>{d => <Shelf rows={d} />}</Load></>
}

export function Home() {
  const a = useLast<Any>('activity'), [flash, setFlash] = useState('')
  useEffect(() => { document.title = a?.sessions.length ? `(${a.sessions.length}) 8-Bitrate` : '8-Bitrate' }, [a?.sessions.length])
  const pick = (id: string) => { document.getElementById(`s-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); setFlash(id); setTimeout(() => setFlash(''), 1200) }
  const n = a?.sessions.length ?? 0
  return (
    <main class="page home">
      <h1 class="vh">Home</h1>
      <Street activity={a} onPick={pick} />
      <div class="hud"><strong>{!a ? 'Knocking…' : !a.server.up ? 'Plex is not answering' : n ? `${n} watching` : 'All quiet'}</strong>
        {n > 0 && <><span><i class="dot direct-play" />{a!.direct} direct</span><span><i class="dot copy" />{a!.copy} remux</span><span><i class="dot transcode" />{a!.transcode} transcode</span><span>{mbps(a!.wan)} out</span><span>{mbps(a!.lan)} at home</span></>}
        {a?.server.error && <span>{a.server.error}</span>}</div>
      {!a ? <Loading /> : n ? <div class="sessions">{a.sessions.map((s: Any) => <Session key={s.id} s={s} flash={flash === s.id} />)}</div> : a.server.up && <Empty icon="moon" title="Every window is dark">When someone presses play, their light comes on.</Empty>}
      <Boards />
      <Recent />
    </main>
  )
}
