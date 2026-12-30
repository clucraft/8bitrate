import { useEffect, useRef, useState } from 'preact/hooks'
import { api, date, plural, useApi, type Any } from '../lib.ts'
import { Bar, Button, Empty, Field, Icon, Loading, toast, Toggle } from '../ui.tsx'

/** Connect to Plex: from a mounted Tautulli folder, by signing in, or by hand. */
export function ConnectPlex({ done, tautulli }: { done: () => void; tautulli?: boolean }) {
  const [pin, setPin] = useState<Any | null>(null), [found, setFound] = useState<Any | null>(null), [manual, setManual] = useState(false), [v, set] = useState<Any>({ url: '', token: '', verify_tls: true }), [busy, setBusy] = useState('')
  const alive = useRef(true)
  useEffect(() => () => { alive.current = false }, [])
  const signIn = async () => {
    // Open the window inside the click, or the browser's popup blocker steps in.
    const win = open('about:blank', '_blank', 'width=600,height=720')
    try {
      const p = await api('/plex/pin', 'POST'); setPin(p)
      if (win) win.location.href = p.url
      const end = Date.now() + 10 * 60_000
      while (alive.current && Date.now() < end) {
        await new Promise(r => setTimeout(r, 2000))
        const r = await api(`/plex/pin/${p.id}`).catch(() => ({ ready: false }))
        if (r.ready) { win?.close(); setFound(r); setPin(null); return }
      }
    } catch (e: any) { win?.close(); setPin(null); toast(e.message, 'bad') }
  }
  const use = async (b: Any, k: string) => { setBusy(k); try { const r = await api('/plex/connect', 'POST', { verify_tls: v.verify_tls, ...b }); toast(`Connected to ${r.plex_name}`); done() } catch (e: any) { toast(e.message, 'bad') } finally { setBusy('') } }
  if (found) return <div class="servers"><p>Signed in. Pick the address 8-Bitrate should use. Local http addresses are usually best.</p>{found.servers.length === 0 && <p class="notice">This account has no Plex server.</p>}{found.servers.map((s: Any) => <div key={s.machine_id}><h3>{s.name}{!s.owned && <small> (shared with you: only the owner's account can see activity)</small>}</h3><ul>{s.connections.map((c: Any) => <li key={c.uri}><code>{c.uri}</code><span class="muted">{c.local ? 'local' : 'remote'}</span><Button class="small" busy={busy === c.uri} onClick={() => use({ handle: found.handle, url: c.uri }, c.uri)}>Use</Button></li>)}</ul></div>)}
    <Field label="Or type another address"><input value={v.url} placeholder="http://192.168.1.10:32400" onInput={e => set({ ...v, url: e.currentTarget.value })} /></Field><Toggle on={v.verify_tls} onChange={x => set({ ...v, verify_tls: x })} label="Check certificates" hint="Only matters for https. Turn off for self-signed ones on your own network." /><Button disabled={!v.url} busy={busy === 'own'} onClick={() => use({ handle: found.handle, url: v.url }, 'own')}>Connect</Button></div>
  return <div class="connect">
    {tautulli && <div class="offer"><Icon name="star" size={36} /><div><strong>Tautulli's settings are right here</strong><p>Use the same server address and token. Nothing in the Tautulli folder is changed.</p><Button kind="primary" busy={busy === 't'} onClick={() => use({ from: 'tautulli' }, 't')}>Use Tautulli's connection</Button></div></div>}
    {pin ? <p class="waiting"><Loading /> Waiting for you to sign in at Plex. No window? <a href={pin.url} target="_blank" rel="noreferrer">Open the sign-in page</a>.</p> : <Button kind={tautulli ? '' : 'primary'} icon="play" onClick={signIn}>Sign in with Plex</Button>}
    {manual ? <div class="form"><Field wide label="Address"><input value={v.url} placeholder="http://192.168.1.10:32400" onInput={e => set({ ...v, url: e.currentTarget.value })} /></Field><Field wide label="Token" hint="Only needed for an address Plex does not list for your server."><input type="password" autocomplete="off" value={v.token} onInput={e => set({ ...v, token: e.currentTarget.value })} /></Field><Toggle on={v.verify_tls} onChange={x => set({ ...v, verify_tls: x })} label="Check certificates" hint="Only matters for https." /><Button busy={busy === 'm'} disabled={!v.url} onClick={() => use(v, 'm')}>Connect</Button></div> : <button type="button" class="link" onClick={() => setManual(true)}>Enter an address and token by hand</button>}
  </div>
}

/** Import from Tautulli: look first, then import with live progress. */
export function ImportTautulli({ first, done }: { first?: boolean; done?: () => void }) {
  const st = useApi('/import'), [src, setSrc] = useState<'mount' | 'upload' | null>(null), [info, setInfo] = useState<Any | null>(null), [err, setErr] = useState(''), [up, setUp] = useState<number | null>(null), [p, setP] = useState<Any | null>(null), [o, setO] = useState<Any>({ newsletters: true, notifiers: true, api_key: true, connection: false }), [drag, setDrag] = useState(false)
  // Asked for rather than pushed: the setup wizard has no event stream yet, and some proxies hold events back.
  useEffect(() => { if (p?.state !== 'running') return; const t = setInterval(() => api('/import').then(r => { if (r.progress.state !== 'idle') setP(r.progress) }, () => {}), 500); return () => clearInterval(t) }, [p?.state])
  useEffect(() => { if (st.data && !src) { if (st.data.progress.state === 'running') setP(st.data.progress); setSrc(st.data.mounted ? 'mount' : 'upload') } }, [st.data])
  useEffect(() => { if (src === 'mount') { setInfo(null); setErr(''); api('/import/inspect?source=mount').then(setInfo, e => setErr(e.message)) } }, [src])
  const upload = (f?: File) => {
    if (!f) return
    setErr(''); setInfo(null); setUp(0)
    // XHR rather than fetch: it reports upload progress, and these files can be large.
    const x = new XMLHttpRequest(); x.open('PUT', '/api/import/upload'); x.setRequestHeader('X-Requested-With', '8bitrate')
    x.upload.onprogress = e => setUp((e.loaded / e.total) * 100)
    x.onload = () => { setUp(null); let r: Any = {}; try { r = JSON.parse(x.responseText) } catch { /* proxy error page */ } if (x.status === 200) setInfo(r); else setErr(r.error ?? `Upload failed (${x.status})`) }
    x.onerror = () => { setUp(null); setErr('The upload was interrupted') }
    x.send(f)
  }
  const start = async () => { try { setP({ state: 'running', step: 'Starting', done: 0, total: 1, imported: 0, skipped: 0 }); await api('/import/run', 'POST', { source: src, ...o }) } catch (e: any) { setP(null); toast(e.message, 'bad') } }
  if (!st.data) return <Loading />
  if (p && p.state === 'running') return <div class="importing"><h3>{p.step}</h3><Bar value={p.total ? (p.done / p.total) * 100 : 0} kind="xp" /><p class="muted">{p.done.toLocaleString()} of {p.total.toLocaleString()} rows. You can leave this page.</p></div>
  if (p && p.state === 'done') return <div class="importing"><Icon name="trophy" size={60} /><h3>{p.imported ? `${plural(p.imported, 'row')} imported` : 'Already up to date'}</h3><p class="muted">{p.skipped > 0 && `${p.skipped.toLocaleString()} were already here. `}{p.extras.length > 0 && `Also brought over: ${p.extras.join(', ')}.`}</p>{first ? <Button kind="primary" onClick={done}>Continue</Button> : <Button onClick={() => { setP(null); st.reload() }}>Import another file</Button>}</div>
  return <div class="importer">
    {st.data.last && <p class="muted">Last import {date(st.data.last.ts)}: {plural(st.data.last.imported, 'new row')}, {st.data.last.skipped.toLocaleString()} known. Importing again only adds what is missing.</p>}
    {p?.state === 'error' && <p class="notice bad">{p.error}</p>}
    {src === 'mount' ? <p>Found a Tautulli folder at <code>{st.data.dir}</code>. <button type="button" class="link" onClick={() => { setSrc('upload'); setInfo(null); setErr('') }}>Upload a file instead</button></p>
      : <><label class={`drop ${drag ? 'on' : ''}`} onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)} onDrop={e => { e.preventDefault(); setDrag(false); upload(e.dataTransfer?.files[0]) }}><Icon name="floppy" size={48} /><span>{up !== null ? `Uploading ${Math.round(up)}%` : 'Drop tautulli.db here or click to choose it'}</span><small>In Tautulli: Settings, Import &amp; Backups, Backup Database. On Unraid it is in appdata/tautulli.</small>{up !== null && <Bar value={up} kind="xp" />}<input type="file" accept=".db" onChange={e => upload(e.currentTarget.files?.[0])} /></label>{st.data.mounted && <button type="button" class="link" onClick={() => setSrc('mount')}>Use the mounted folder</button>}</>}
    {err && <p class="notice bad">{err}</p>}
    {src === 'mount' && !info && !err && <Loading />}
    {info && <><div class="stats"><div class="stat"><strong>{info.rows.toLocaleString()}</strong><span>history rows</span></div><div class="stat"><strong>{info.users}</strong><span>users</span></div><div class="stat"><strong>{info.first ? new Date(info.first * 1000).getFullYear() : 'none'}</strong><span>oldest play</span></div></div>
      {info.rows === 0 && <Empty title="This history is empty" />}
      <div class="form">{info.newsletters > 0 && <Toggle on={o.newsletters} onChange={x => setO({ ...o, newsletters: x })} label={`${plural(info.newsletters, 'newsletter')} and the mail server`} hint="Switched off at first, so nobody gets two emails." />}{info.notifiers > 0 && <Toggle on={o.notifiers} onChange={x => setO({ ...o, notifiers: x })} label={plural(info.notifiers, 'notification agent')} hint="Also switched off until you enable them." />}
        {info.config?.has_api_key && <Toggle on={o.api_key} onChange={x => setO({ ...o, api_key: x })} label="API key" hint="Dashboards and request apps then only need the new address." />}</div>
      <Button kind="primary" icon="floppy" onClick={start}>{info.already ? 'Import what is new' : 'Import everything'}</Button></>}
  </div>
}
