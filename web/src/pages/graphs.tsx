import { ChartPanel, type ChartData } from '../charts.tsx'
import { go, qs, useApi, useLocation, type Any } from '../lib.ts'
import { Page, Tabs } from '../ui.tsx'
import { METRICS, RANGES } from './home.tsx'

type Kind = 'bars' | 'rows' | 'heat' | 'calendar'
const VIEWS: Record<string, [string, string, Kind, boolean?][]> = {
  when: [['date', 'Over time', 'bars', true], ['heatmap', 'Hour of the week', 'heat'], ['weekday', 'By weekday', 'bars'], ['hour', 'By hour', 'bars'], ['month', 'Last 12 months', 'bars'], ['calendar', 'The past year', 'calendar', true]],
  who: [['user', 'Top 10 users', 'rows'], ['platform', 'Top 10 platforms', 'rows'], ['concurrent', 'Most streams at once', 'bars', true]],
  how: [['decision_date', 'Stream type over time', 'bars', true], ['decision_platform', 'Stream type by platform', 'rows'], ['decision_user', 'Stream type by user', 'rows'], ['source_resolution', 'Resolution of the file', 'rows'], ['stream_resolution', 'Resolution sent to the player', 'rows']],
}
function One({ name, title, kind, wide, params, metric }: { name: string; title: string; kind: Kind; wide?: boolean; params: string; metric: 'plays' | 'seconds' }) {
  const q = useApi<ChartData>(`/stats/graph/${name}${params}`)
  return <div class={wide ? 'span' : ''}><ChartPanel title={title} q={q} unit={name === 'concurrent' ? 'streams' : metric} kind={kind} /></div>
}
export function Graphs() {
  const { query } = useLocation(), users = useApi<Any[]>('/users')
  const view = query.view && query.view in VIEWS ? query.view : 'when', days = +(query.days ?? 30), metric = query.by === 'seconds' ? 'seconds' : 'plays'
  const set = (o: Any) => go(`/graphs${qs({ view: view === 'when' ? '' : view, days: days === 30 ? '' : days, by: metric === 'plays' ? '' : metric, user: query.user, ...o })}`, true)
  return <Page title="Graphs" right={<><select aria-label="User" value={query.user ?? ''} onChange={e => set({ user: e.currentTarget.value })}><option value="">Everyone</option>{users.data?.map(u => <option key={u.user_id} value={u.user_id}>{u.friendly_name || u.username}</option>)}</select>
    <Tabs label="Count by" value={metric} options={METRICS} onChange={v => set({ by: v === 'plays' ? '' : v })} /><Tabs label="Period" value={days} options={RANGES} onChange={v => set({ days: v === 30 ? '' : v })} /></>}>
    <Tabs label="View" value={view} options={[['when', 'When'], ['who', 'Who and where'], ['how', 'Stream quality']]} onChange={v => set({ view: v === 'when' ? '' : v })} />
    <div class="graphs" key={view}>{VIEWS[view]!.map(([n, t, k, w]) => <One key={n} name={n} title={t} kind={k} wide={w} metric={metric} params={qs({ days, metric, user_id: query.user })} />)}</div></Page>
}
