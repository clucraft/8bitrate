import '@fontsource/departure-mono/400.css'
import '@fontsource/jersey-15/400.css'
import './style.css'
import { render } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { api, connect, go, ui, useEvent, useLast, useLocation, type Any } from './lib.ts'
import { Alerts } from './pages/alerts.tsx'
import { Arcade } from './pages/arcade.tsx'
import { Graphs } from './pages/graphs.tsx'
import { History } from './pages/history.tsx'
import { Home } from './pages/home.tsx'
import { Item, Libraries, Library } from './pages/library.tsx'
import { Newsletters } from './pages/newsletter.tsx'
import { SettingsPage } from './pages/settings.tsx'
import { Login, Setup } from './pages/setup.tsx'
import { User, Users } from './pages/users.tsx'
import { Button, Critter, Empty, Guard, Icon, Page, toast, Toasts } from './ui.tsx'

const NAV: [string, string, string][] = [
  ['/', 'home', 'Home'], ['/history', 'history', 'History'], ['/graphs', 'graph', 'Graphs'], ['/users', 'users', 'Users'], ['/libraries', 'library', 'Libraries'],
  ['/arcade', 'trophy', 'High scores'], ['/newsletter', 'mail', 'Newsletter'], ['/alerts', 'bell', 'Alerts'], ['/settings', 'gear', 'Settings'],
]

function Search({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState(''), [r, setR] = useState<Any>({ users: [], items: [] }), [at, setAt] = useState(0), ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current!.showModal() }, [])
  useEffect(() => { if (q.trim().length < 2) { setR({ users: [], items: [] }); return } let live = true; const t = setTimeout(() => api(`/search?q=${encodeURIComponent(q.trim())}`).then(x => { if (live) { setR(x); setAt(0) } }, () => {}), 120); return () => { live = false; clearTimeout(t) } }, [q])
  const pages = q ? NAV.filter(n => n[2].toLowerCase().includes(q.toLowerCase())).map(n => ({ href: n[0], label: n[2], note: 'Page', icon: n[1] })) : []
  const list: Any[] = [...r.users.map((u: Any) => ({ href: `/users/${u.user_id}`, label: u.title, note: 'User', u })), ...r.items.map((i: Any) => ({ href: `/item/${i.rating_key}`, label: i.title, note: [i.type, i.year].filter(Boolean).join(', '), icon: i.type === 'movie' ? 'film' : i.type === 'artist' || i.type === 'album' ? 'music' : 'tv' })), ...pages]
  const open = (x?: Any) => { if (x) { onClose(); go(x.href) } }
  return (
    <dialog ref={ref} class="search" onCancel={e => { e.preventDefault(); onClose() }} onClick={e => { if (e.target === ref.current) onClose() }}>
      <div class="modal"><div class="sbox"><Icon name="search" /><input autofocus placeholder="Find a title, a user or a page" aria-label="Search" value={q} onInput={e => setQ(e.currentTarget.value)}
        onKeyDown={e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt(a => (a + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % Math.max(1, list.length)) } else if (e.key === 'Enter') open(list[at]) }} /></div>
        <ul>{list.map((x, i) => <li key={x.href + x.label}><a href={x.href} class={i === at ? 'on' : ''} onClick={e => { e.preventDefault(); open(x) }} onPointerEnter={() => setAt(i)}>{x.u ? <Critter id={x.u.user_id} sprite={x.u.sprite} /> : <Icon name={x.icon} />}<span>{x.label}</span><small>{x.note}</small></a></li>)}</ul>
        {q.trim().length >= 2 && !list.length && <p class="muted">Nothing by that name in your history or recent additions.</p>}</div>
    </dialog>
  )
}

function Shell({ state }: { state: Any }) {
  const { path } = useLocation(), [open, setOpen] = useState(false), [search, setSearch] = useState(false)
  const act = useLast<Any>('activity'), link = useLast<boolean>('link')
  useEffect(connect, [])
  useEffect(() => setOpen(false), [path])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test((e.target as Element).tagName))) { e.preventDefault(); setSearch(true) } }
    addEventListener('keydown', k); return () => removeEventListener('keydown', k)
  }, [])
  useEvent('achievement', a => toast(`${a.name}: ${a.text}`, 'badge', { icon: a.icon, title: `${a.user} earned a badge` }))
  const [, first = '', id = ''] = path.split('/')
  const page = first === '' ? <Home /> : first === 'history' ? <History /> : first === 'graphs' ? <Graphs /> : first === 'users' ? (id ? <User key={id} id={id} /> : <Users />) : first === 'libraries' ? (id ? <Library key={id} id={id} /> : <Libraries />)
    : first === 'item' ? <Item key={id} id={id} /> : first === 'arcade' ? <Arcade /> : first === 'newsletter' ? <Newsletters /> : first === 'alerts' ? <Alerts /> : first === 'settings' ? <SettingsPage tab={id} /> : <Page title="Wrong floor"><Empty icon="door" title="Nobody lives here">That page does not exist. <a href="/">Back to the lobby</a></Empty></Page>
  const up = act?.server.up, n = act?.sessions.length ?? 0
  return (
    <div class="shell">
      <a class="skip" href="#content">Skip to content</a>
      <header class="mobile"><a class="logo" href="/"><img src="/icon-192.png" width="32" height="32" alt="" /><span>8-Bitrate</span></a><Button icon="search" kind="ghost" aria-label="Search" onClick={() => setSearch(true)} /><Button icon={open ? 'close' : 'menu'} kind="ghost" aria-label="Menu" aria-expanded={open} onClick={() => setOpen(!open)} /></header>
      <nav class={open ? 'open' : ''} aria-label="Main">
        <a class="logo desk" href="/"><img src="/icon-192.png" width="40" height="40" alt="" /><span>8-Bitrate</span></a>
        <button type="button" class="finder desk" onClick={() => setSearch(true)}><Icon name="search" /><span>Search</span><kbd>/</kbd></button>
        <ul>{NAV.map(([h, i, t]) => <li key={h}><a href={h} aria-current={(h === '/' ? path === '/' : path.startsWith(h)) || (h === '/libraries' && first === 'item') ? 'page' : undefined}><Icon name={i} /><span>{t}</span>{h === '/' && n > 0 && <b>{n}</b>}</a></li>)}</ul>
        <div class="lampbox"><span class={`lamp ${link === false ? 'off' : up ? 'on' : act ? 'bad' : ''}`} /><div><strong>{act?.server.name || 'Plex'}</strong><small>{link === false ? 'Reconnecting…' : !act ? 'Connecting…' : up ? (act.server.socket ? 'Online' : 'Online, polling') : state.settings.plex_token_set ? 'Not answering' : 'Not connected'}</small></div></div>
      </nav>
      <div id="content" class="content">{state.demo && <div class="notice">Demo with invented people and films.</div>}<Guard key={path}>{page}</Guard></div>
      {search && <Search onClose={() => setSearch(false)} />}
    </div>
  )
}

function App() {
  const [state, set] = useState<Any | null>(null), [err, setErr] = useState('')
  const load = () => api('/state').then(s => {
    if (s.settings) { ui.clock24 = s.settings.clock24; ui.pixelPosters = s.settings.fx_pixel_posters; document.documentElement.classList.toggle('scanlines', s.settings.fx_scanlines) }
    set(s); setErr('')
  }, e => setErr(e.message))
  useEffect(() => { void load(); addEventListener('settings', load); return () => removeEventListener('settings', load) }, [])
  return <>{err && !state ? <div class="lone"><Empty icon="chimney" title="No connection">{err}<br /><Button onClick={load}>Try again</Button></Empty></div> : !state ? null : !state.authed && !state.needs_admin ? <Login done={load} /> : state.needs_admin || state.needs_setup ? <Setup state={state} reload={load} /> : <Shell state={state} />}<Toasts /></>
}
render(<App />, document.getElementById('app')!)
