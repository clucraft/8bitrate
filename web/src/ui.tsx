import type { ButtonHTMLAttributes, ComponentChildren } from 'preact'
import { useEffect, useErrorBoundary, useRef, useState } from 'preact/hooks'
import { critter, ICONS, type Grid } from '../../shared/pixels.ts'
import { ui, type Any } from './lib.ts'

/* ---------- sprites ---------- */

/** Merge horizontal runs into one path per colour, so a sprite is a handful of nodes instead of 144. */
function paths(grid: Grid) {
  const out = new Map<string, string>()
  grid.forEach((r, y) => { for (let x = 0; x < r.length;) { const c = r[x]; let n = 1; while (x + n < r.length && r[x + n] === c) n++; if (c) out.set(c, (out.get(c) ?? '') + `M${x} ${y}h${n}v1h-${n}z`); x += n } })
  return [...out]
}
const iconCache = new Map<string, [string, string][]>()
export function Icon({ name, size = 24, class: k = '' }: { name: string; size?: number; class?: string }) {
  let p = iconCache.get(name)
  if (!p) iconCache.set(name, p = paths((ICONS[name] ?? ICONS.star!).map(r => [...r].map(c => (c === '#' ? 'currentColor' : c === '+' ? 'var(--accent, var(--lamp))' : null)))))
  return <svg class={`px ${k}`} width={size} height={size} viewBox="0 0 12 12" aria-hidden="true">{p.map(([c, d]) => <path key={c} fill={c} d={d} />)}</svg>
}
export function Critter({ id, sprite = 0, size = 24 }: { id: number; sprite?: number; size?: number }) {
  return <svg class="px critter" width={size} height={size} viewBox="0 0 12 12" aria-hidden="true">{paths(critter(id, sprite)).map(([c, d]) => <path key={c} fill={c} d={d} />)}</svg>
}
export function Who({ x, size = 24 }: { x: Any; size?: number }) {
  return <a class="who" href={`/users/${x.user_id}`}><Critter id={x.user_id} sprite={x.sprite ?? 0} size={size} /><span>{x.user ?? x.name ?? x.title}</span></a>
}

export const img = (p: string, w: number, h: number) => `/img?p=${encodeURIComponent(p)}&w=${w}&h=${h}`
/** Artwork is fetched tiny and scaled up hard-edged; the sharp version fades in on hover. */
export function Poster({ src, alt = '', square = false, icon = 'film', class: k = '' }: { src?: string | null; alt?: string; square?: boolean; icon?: string; class?: string }) {
  const [state, set] = useState<'load' | 'ok' | 'bad'>('load'), [sharp, setSharp] = useState(false)
  useEffect(() => { set('load'); setSharp(false) }, [src])
  const pix = ui.pixelPosters, r = square ? 1 : 1.5
  return (
    <span class={`poster ${square ? 'square' : ''} ${k}`} onPointerEnter={() => setSharp(true)}>
      {(state !== 'ok' || !src) && <span class="noart"><Icon name={icon} size={24} /></span>}
      {src && state !== 'bad' && <img class={pix ? 'pixelated' : ''} src={pix ? img(src, 60, 60 * r) : img(src, 240, 240 * r)} alt={alt} loading="lazy" onLoad={() => set('ok')} onError={() => set('bad')} />}
      {src && pix && sharp && state === 'ok' && <img class="sharp" src={img(src, 240, 240 * r)} alt="" />}
    </span>
  )
}

/* ---------- controls ---------- */

export function Button({ icon, kind = '', busy, children, ...p }: { icon?: string; kind?: '' | 'primary' | 'danger' | 'ghost'; busy?: boolean; children?: ComponentChildren } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'icon'>) {
  return <button type="button" {...p} class={`btn ${kind} ${children ? '' : 'only'} ${p.class ?? ''}`} disabled={(p.disabled as boolean) || busy}>{icon && <Icon name={icon} size={24} />}{children && <span>{busy ? 'Working…' : children}</span>}</button>
}
/** Runs an async click handler, shows progress on the button and failures as a toast. */
export function Action({ run, done, confirm: ask, ...p }: { run: () => Promise<unknown>; done?: string; confirm?: string } & Parameters<typeof Button>[0]) {
  const [busy, set] = useState(false)
  return <Button {...p} busy={busy} onClick={async () => { if (ask && !confirm(ask)) return; set(true); try { await run(); if (done) toast(done) } catch (e: any) { toast(e.message, 'bad') } finally { set(false) } }} />
}
export function Tabs<T extends string | number>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return <div class="tabs" role="group" aria-label={label}>{options.map(([v, t]) => <button type="button" key={v} aria-pressed={v === value} onClick={() => onChange(v)}>{t}</button>)}</div>
}
export function Field({ label, hint, children, wide }: { label: string; hint?: ComponentChildren; children: ComponentChildren; wide?: boolean }) {
  return <label class={`field ${wide ? 'wide' : ''}`}><span class="label">{label}</span>{children}{hint && <span class="hint">{hint}</span>}</label>
}
export function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: ComponentChildren }) {
  return <label class="toggle"><input type="checkbox" checked={on} onChange={e => onChange(e.currentTarget.checked)} /><span class="knob" aria-hidden="true" /><span><span class="tlabel">{label}</span>{hint && <span class="hint">{hint}</span>}</span></label>
}
export const text = (o: Any, k: string, set: (o: any) => void, extra: Any = {}) => <input {...extra} value={o[k] ?? ''} onInput={(e: Any) => set({ ...o, [k]: extra.type === 'number' ? e.currentTarget.valueAsNumber : e.currentTarget.value })} />

/* ---------- containers ---------- */

export function Panel({ title, icon, right, children, class: k = '' }: { title?: ComponentChildren; icon?: string; right?: ComponentChildren; children: ComponentChildren; class?: string }) {
  return <section class={`panel ${k}`}>{(title || right) && <header class="ptitle">{icon && <Icon name={icon} />}<h2>{title}</h2>{right && <div class="right">{right}</div>}</header>}{children}</section>
}
export function Page({ title, right, children }: { title: string; right?: ComponentChildren; children: ComponentChildren }) {
  useEffect(() => { document.title = `${title} · 8-Bitrate` }, [title])
  return <main class="page"><header class="phead"><h1>{title}</h1>{right && <div class="right">{right}</div>}</header>{children}</main>
}
export function Empty({ icon = 'moon', title, children }: { icon?: string; title: string; children?: ComponentChildren }) {
  return <div class="empty"><Icon name={icon} size={48} /><strong>{title}</strong>{children && <p>{children}</p>}</div>
}
export const Loading = () => <div class="loading" role="status" aria-label="Loading"><i /><i /><i /></div>
export function Load({ q, children }: { q: { data: any; error: string }; children: (d: any) => ComponentChildren }) {
  return <>{q.error ? <Empty icon="chimney" title="That did not load">{q.error}</Empty> : q.data ? children(q.data) : <Loading />}</>
}
export function Guard({ children }: { children: ComponentChildren }) {
  const [err, reset] = useErrorBoundary(e => console.error(e))
  return err ? <main class="page"><Empty icon="chimney" title="This page crashed"><span>{String(err.message ?? err)}</span><br /><Button onClick={reset}>Try again</Button></Empty></main> : <>{children}</>
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ComponentChildren; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const d = ref.current!; d.showModal(); return () => d.close() }, [])
  return (
    <dialog ref={ref} class={wide ? 'wide' : ''} onCancel={e => { e.preventDefault(); onClose() }} onClick={e => { if (e.target === ref.current) onClose() }}>
      <div class="modal"><header class="ptitle"><h2>{title}</h2><div class="right"><Button icon="close" kind="ghost" aria-label="Close" onClick={onClose} /></div></header>{children}</div>
    </dialog>
  )
}

/* ---------- toasts ---------- */

interface T { id: number; text: string; kind: 'ok' | 'bad' | 'badge'; icon?: string; title?: string }
let push: (t: T) => void = () => {}
let tid = 0
export const toast = (t: string, kind: T['kind'] = 'ok', extra: Partial<T> = {}) => push({ id: ++tid, text: t, kind, ...extra })
export function Toasts() {
  const [list, set] = useState<T[]>([])
  push = t => { set(l => [...l.slice(-3), t]); setTimeout(() => set(l => l.filter(x => x.id !== t.id)), t.kind === 'bad' ? 9000 : 5000) }
  return <div class="toasts" role="status">{list.map(t => <div key={t.id} class={`toast ${t.kind}`}>{t.icon && <Icon name={t.icon} size={36} />}<div>{t.title && <strong>{t.title}</strong>}<span>{t.text}</span></div><button type="button" aria-label="Dismiss" onClick={() => set(l => l.filter(x => x.id !== t.id))}><Icon name="close" size={12} /></button></div>)}</div>
}

/* ---------- small data pieces ---------- */

export function Bar({ value, kind = '', buffered }: { value: number; kind?: string; buffered?: number }) {
  return <div class={`bar ${kind}`} role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}>{buffered !== undefined && <i class="buf" style={{ width: `${Math.min(100, buffered)}%` }} />}<i style={{ width: `${Math.min(100, Math.max(0, value))}%` }} /></div>
}
export const Tag = ({ kind }: { kind: string }) => <span class={`tag ${kind.replace(' ', '-')}`}>{({ 'direct play': 'Direct', copy: 'Remux', transcode: 'Transcode' } as Any)[kind] ?? kind}</span>
export function Stat({ value, label, sub }: { value: ComponentChildren; label: string; sub?: ComponentChildren }) { return <div class="stat"><strong>{value}</strong><span>{label}</span>{sub && <small>{sub}</small>}</div> }
