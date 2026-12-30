import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { duration, hours, type Any } from './lib.ts'
import { Button, Empty, Loading, Panel } from './ui.tsx'

export interface ChartData { categories: string[]; series: { key: string; data: number[] }[] }
export type Unit = 'plays' | 'seconds' | 'streams'

/** Fixed colour per entity. Checked for colour-blind separation against the panel background. */
export const SERIES: Record<string, [string, string]> = {
  movie: ['Movies', '#cf861c'], tv: ['TV', '#4d86ea'], music: ['Music', '#b03a78'], live: ['Live TV', '#45a85a'],
  'direct play': ['Direct play', '#3aa564'], copy: ['Direct stream', '#4f86e8'], transcode: ['Transcode', '#dd7a35'], streams: ['Streams at once', '#cf861c'], total: ['Total', '#cf861c'],
}
const fmt = (v: number, u: Unit) => (u === 'seconds' ? duration(v) : u === 'streams' ? `${v} at once` : `${v.toLocaleString()} ${v === 1 ? 'play' : 'plays'}`)
const tick = (v: number, u: Unit) => (u === 'seconds' ? hours(v) : v.toLocaleString())

function useWidth() {
  const ref = useRef<HTMLDivElement>(null), [w, set] = useState(0)
  useEffect(() => { const o = new ResizeObserver(e => set(Math.floor(e[0]!.contentRect.width))); o.observe(ref.current!); return () => o.disconnect() }, [])
  return [ref, w] as const
}
/** Round axis steps; for time they fall on whole hours or minutes. */
function scale(max: number, u: Unit) {
  if (max <= 0) return [0, 1]
  const unit = u !== 'seconds' ? 1 : max > 7200 ? 3600 : 60, m = max / unit
  const raw = m / 4, mag = 10 ** Math.floor(Math.log10(Math.max(raw, 1e-9)))
  let step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(s => s >= raw)!
  step = Math.max(1, Math.ceil(step))
  const out = [0]; while (out.at(-1)! < m) out.push(out.at(-1)! + step)
  return out.map(x => x * unit)
}
const day = (s: string) => new Date(`${s.length === 7 ? `${s}-01` : s}T12:00:00`)
export const label = (c: string, long = false) => {
  if (/^\d{4}-\d\d-\d\d$/.test(c)) return day(c).toLocaleDateString([], long ? { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' })
  if (/^\d{4}-\d\d$/.test(c)) return day(c).toLocaleDateString([], { month: 'short', year: long ? 'numeric' : undefined })
  return c
}
/** Too many days for one bar each: fold them into weeks (or months for very long spans). */
function fold(d: ChartData, peak: boolean): ChartData & { note?: string } {
  const n = d.categories.length
  if (n <= 120 || !/^\d{4}-\d\d-\d\d$/.test(d.categories[0]!)) return d
  const month = n > 800, key = (c: string) => { if (month) return c.slice(0, 7); const x = day(c); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}` }
  const cats = [...new Set(d.categories.map(key))], at = new Map(cats.map((c, i) => [c, i]))
  return { categories: cats, series: d.series.map(s => { const out = new Array(cats.length).fill(0); s.data.forEach((v, i) => { const k = at.get(key(d.categories[i]!))!; out[k] = peak ? Math.max(out[k], v) : out[k] + v }); return { key: s.key, data: out } }), note: month ? 'by month' : 'by week' }
}

const Legend = ({ keys }: { keys: string[] }) => (keys.length < 2 ? null : <ul class="legend">{keys.map(k => <li key={k}><i style={{ background: SERIES[k]?.[1] }} />{SERIES[k]?.[0] ?? k}</li>)}</ul>)
function Tip({ x, w, title, rows }: { x: number; w: number; title: string; rows: [string, string, string?][] }) {
  return <div class={`ctip ${x > w / 2 ? 'left' : ''}`} style={{ left: `${x}px` }}><strong>{title}</strong>{rows.map(([n, v, c]) => <div key={n}>{c && <i style={{ background: c }} />}<span>{n}</span><b>{v}</b></div>)}</div>
}

export function Bars({ data, unit, height = 220 }: { data: ChartData; unit: Unit; height?: number }) {
  const [ref, w] = useWidth(), [hot, setHot] = useState<number | null>(null)
  const d = fold(data, unit === 'streams'), L = 50, B = 24, T = 8, iw = Math.max(0, w - L - 4), ih = height - B - T, n = d.categories.length
  const totals = d.categories.map((_, i) => d.series.reduce((a, s) => a + s.data[i]!, 0)), ticks = scale(Math.max(...totals, 0), unit), top = ticks.at(-1)!
  const slot = iw / n, gap = slot > 8 ? Math.max(2, Math.round(slot * 0.25)) : slot > 3 ? 1 : 0, bw = Math.min(28, Math.max(1, Math.floor(slot - gap)))
  const every = Math.max(1, Math.ceil((n * (Math.max(0, ...d.categories.map(c => label(c).length)) * 7.4 + 14)) / Math.max(1, iw))), X = (i: number) => Math.round(L + i * slot + (slot - bw) / 2), Y = (v: number) => Math.round(T + ih - (v / top) * ih)
  return (
    <div class="chart" ref={ref} style={{ height: `${height}px` }} onPointerLeave={() => setHot(null)} onPointerMove={e => { const i = Math.floor((e.clientX - ref.current!.getBoundingClientRect().left - L) / slot); setHot(i >= 0 && i < n ? i : null) }}>
      {w > 0 && <svg width={w} height={height} shape-rendering="crispEdges" role="img" aria-label="Bar chart. A table with the same numbers is available.">
        {ticks.map(t => <g key={t}><rect x={L} y={Y(t)} width={iw} height={t ? 1 : 2} class={t ? 'grid' : 'axis'} /><text x={L - 8} y={Y(t) + 4} text-anchor="end">{tick(t, unit)}</text></g>)}
        {hot !== null && <rect x={Math.round(L + hot * slot)} y={T} width={Math.ceil(slot)} height={ih} class="hotcol" />}
        {d.categories.map((c, i) => { let acc = 0; return <g key={c}>{d.series.map(s => { const v = s.data[i]!; if (!v) return null; const y0 = Y(acc), y1 = Y(acc += v), g = acc > v && y0 - y1 > 3 ? 2 : 0; return <rect key={s.key} x={X(i)} y={y1} width={bw} height={Math.max(1, y0 - y1 - g)} fill={SERIES[s.key]?.[1]} /> })}{i % every === 0 && <text x={Math.min(X(i) + bw / 2, w - label(c).length * 3.7)} y={height - 6} text-anchor="middle">{label(c)}</text>}</g> })}
      </svg>}
      {hot !== null && w > 0 && <Tip x={L + (hot + 0.5) * slot} w={w} title={(d.note === 'by week' ? 'Week of ' : '') + label(d.categories[hot]!, true)} rows={[...d.series.filter(s => s.data[hot]! > 0).map(s => [SERIES[s.key]?.[0] ?? s.key, fmt(s.data[hot]!, unit), SERIES[s.key]?.[1]] as [string, string, string]), ...(d.series.length > 1 ? [['Total', fmt(totals[hot]!, unit)] as [string, string]] : totals[hot] ? [] : [['', fmt(0, unit)] as [string, string]])]} />}
    </div>
  )
}

export function Rows({ data, unit }: { data: ChartData; unit: Unit }) {
  const totals = data.categories.map((_, i) => data.series.reduce((a, s) => a + s.data[i]!, 0)), max = Math.max(1, ...totals)
  return <ul class="rows">{data.categories.map((c, i) => <li key={c} title={data.series.filter(s => s.data[i]).map(s => `${SERIES[s.key]?.[0]}: ${fmt(s.data[i]!, unit)}`).join('\n')}>
    <span class="rname">{c}</span><span class="rbar"><span style={{ width: `${(totals[i]! / max) * 100}%` }}>{data.series.map(s => (s.data[i] ? <i key={s.key} style={{ flexGrow: s.data[i], background: SERIES[s.key]?.[1] }} /> : null))}</span></span><b>{tick(totals[i]!, unit)}</b></li>)}</ul>
}

/* one hue, dark to light: more is brighter */
const HEAT = ['#1d2338', '#4a3a2c', '#7c5524', '#b0721c', '#e0982c', '#ffcf73']
const heat = (v: number, max: number) => HEAT[v ? Math.min(5, 1 + Math.floor((v / max) * 4.999)) : 0]!
const HeatKey = () => <div class="heatkey"><span>less</span>{HEAT.map(c => <i key={c} style={{ background: c }} />)}<span>more</span></div>
export const WEEKDAYS: Any = { 0: 'Sun', 1: 'Mon', 2: 'Tue', 3: 'Wed', 4: 'Thu', 5: 'Fri', 6: 'Sat' }

export function Heatmap({ data, unit }: { data: ChartData; unit: Unit }) {
  const [hot, set] = useState(''), max = Math.max(1, ...data.series.flatMap(s => s.data))
  return <div class="heat" onPointerLeave={() => set('')}><div class="hgrid">
    {data.series.map(s => <div class="hrow" key={s.key}><span>{WEEKDAYS[s.key]}</span>{s.data.map((v, h) => <i key={h} style={{ background: heat(v, max) }} onPointerEnter={() => set(`${WEEKDAYS[s.key]} ${String(h).padStart(2, '0')}:00, ${fmt(v, unit)}`)} />)}</div>)}
    <div class="hrow hours"><span />{Array.from({ length: 24 }, (_, h) => <em key={h}>{h % 3 ? '' : h}</em>)}</div></div><div class="hfoot"><span>{hot || 'Point at a square to see its number'}</span><HeatKey /></div></div>
}
export function Calendar({ data, unit }: { data: ChartData; unit: Unit }) {
  const [hot, set] = useState(''), v = data.series[0]!.data, sorted = v.filter(Boolean).sort((a, b) => a - b), max = Math.max(1, sorted[Math.floor(sorted.length * 0.95)] ?? 1)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { ref.current?.scrollTo(1e6, 0) }, [data])
  const lead = (day(data.categories[0]!).getDay() + 6) % 7, all: (number | null)[] = [...new Array(lead).fill(null), ...data.categories.keys()], cells = [...all, ...new Array((7 - all.length % 7) % 7).fill(null)]
  const weeks = Array.from({ length: Math.ceil(cells.length / 7) }, (_, i) => cells.slice(i * 7, i * 7 + 7))
  return <div class="heat" onPointerLeave={() => set('')}><div class="cal" ref={ref}>{weeks.map((w, i) => { const first = w.find(x => x !== null && data.categories[x]!.endsWith('-01')); return <div class="cweek" key={i}><em>{first != null ? label(data.categories[first]!).split(' ')[0] : ''}</em>{w.map((x, j) => (x === null ? <i key={j} class="void" /> : <i key={j} style={{ background: heat(Math.min(v[x]!, max), max) }} onPointerEnter={() => set(`${label(data.categories[x]!, true)}, ${fmt(v[x]!, unit)}`)} />))}</div> })}</div><div class="hfoot"><span>{hot || 'The past year, one square per day'}</span><HeatKey /></div></div>
}

/** Panel with legend, the chart, and the same numbers as a table one click away. */
export function ChartPanel({ title, q, unit, kind, right }: { title: string; q: { data: ChartData | null; error: string }; unit: Unit; kind: 'bars' | 'rows' | 'heat' | 'calendar'; right?: ComponentChildren }) {
  const [table, setTable] = useState(false), d = q.data
  const used = d ? d.series.filter(s => s.data.some(Boolean)).map(s => s.key) : [], empty = d && !used.length
  const shown = d && { ...d, series: d.series.filter(s => used.includes(s.key)) }
  const name = (c: string) => (title.includes('weekday') ? WEEKDAYS[c] ?? c : c)
  const view = shown && title.includes('weekday') ? { ...shown, categories: shown.categories.map(name) } : shown
  return (
    <Panel title={title} right={<>{right}{d && !empty && <Button kind="ghost" class="small" onClick={() => setTable(!table)}>{table ? 'Chart' : 'Table'}</Button>}</>}>
      {q.error ? <Empty icon="chimney" title="That did not load">{q.error}</Empty> : !view ? <Loading /> : empty ? <Empty icon="graph" title="Nothing played in this period" /> : table ? (
        <div class="scroll tall"><table><thead><tr><th />{view.series.map(s => <th key={s.key} class="num">{SERIES[s.key]?.[0] ?? WEEKDAYS[s.key] ?? s.key}</th>)}</tr></thead><tbody>{view.categories.map((c, i) => <tr key={c}><th>{label(c, true)}</th>{view.series.map(s => <td key={s.key} class="num">{unit === 'seconds' ? duration(s.data[i]!) : s.data[i]}</td>)}</tr>)}</tbody></table></div>
      ) : kind === 'bars' ? <Bars data={view} unit={unit} /> : kind === 'rows' ? <Rows data={view} unit={unit} /> : kind === 'heat' ? <Heatmap data={d!} unit={unit} /> : <Calendar data={view} unit={unit} />}
      {!table && !empty && (kind === 'bars' || kind === 'rows') && <Legend keys={used} />}
    </Panel>
  )
}
