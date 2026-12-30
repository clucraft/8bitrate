import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import { api, useApi, type Any } from '../lib.ts'
import { Street } from '../scene.tsx'
import { Button, Icon, toast } from '../ui.tsx'
import { ConnectPlex, ImportTautulli } from './connect.tsx'

const quiet = { server: { up: true, name: '8-Bitrate' }, sessions: [], transcode: 0 }
const Door = ({ children }: { children: ComponentChildren }) => <div class="door"><Street activity={quiet} /><main>{children}</main></div>

export function Login({ done }: { done: () => void }) {
  const [v, set] = useState({ user: '', password: '' }), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  return <Door><form class="panel" onSubmit={async e => { e.preventDefault(); setBusy(true); setErr(''); try { await api('/login', 'POST', v); done() } catch (x: any) { setErr(x.message); setBusy(false) } }}><h1>Who's there?</h1>
    <label class="field"><span class="label">Name</span><input autofocus autocomplete="username" value={v.user} onInput={e => set({ ...v, user: e.currentTarget.value })} /></label><label class="field"><span class="label">Password</span><input type="password" autocomplete="current-password" value={v.password} onInput={e => set({ ...v, password: e.currentTarget.value })} /></label>
    {err && <p class="notice bad" role="alert">{err}</p>}<Button type="submit" kind="primary" icon="door" busy={busy}>Come in</Button></form></Door>
}

function Account({ done }: { done: () => void }) {
  const [v, set] = useState({ user: '', password: '', again: '' }), [err, setErr] = useState('')
  return <form onSubmit={async e => { e.preventDefault(); if (v.password !== v.again) return setErr('The two passwords are different'); try { await api('/setup', 'POST', v); done() } catch (x: any) { setErr(x.message) } }}>
    <p>Pick a login for yourself. It protects your history and your Plex token.</p>
    <label class="field"><span class="label">Name</span><input autofocus autocomplete="username" value={v.user} onInput={e => set({ ...v, user: e.currentTarget.value })} /></label><label class="field"><span class="label">Password, at least 8 characters</span><input type="password" autocomplete="new-password" value={v.password} onInput={e => set({ ...v, password: e.currentTarget.value })} /></label><label class="field"><span class="label">Password again</span><input type="password" autocomplete="new-password" value={v.again} onInput={e => set({ ...v, again: e.currentTarget.value })} /></label>
    {err && <p class="notice bad" role="alert">{err}</p>}<Button type="submit" kind="primary">Continue</Button></form>
}

export function Setup({ state, reload }: { state: Any; reload: () => void }) {
  const [step, setStep] = useState(state.needs_admin ? 0 : state.settings?.plex_token_set ? 2 : 1), imp = useApi(step > 0 ? '/import' : null), look = useApi(imp.data?.mounted ? '/import/inspect?source=mount' : null)
  const finish = async () => { try { await api('/settings', 'PUT', { setup_done: true }); reload() } catch (e: any) { toast(e.message, 'bad') } }
  const names = ['Login', 'Plex', 'History']
  return <Door><section class="panel setup"><h1>{['Move in', 'Connect Plex', 'Bring your history'][step]}</h1><ol class="steps">{names.map((n, i) => <li key={n} class={i < step ? 'done' : ''} aria-current={i === step ? 'step' : undefined}><Icon name={i < step ? 'star' : 'coin'} />{n}</li>)}</ol>
    {step === 0 ? <Account done={() => setStep(1)} /> : step === 1 ? <><ConnectPlex tautulli={!!look.data?.config?.has_token} done={() => setStep(2)} /><button type="button" class="link later" onClick={() => setStep(2)}>Skip for now</button></> : <><ImportTautulli first done={finish} /><button type="button" class="link later" onClick={finish}>Start without importing</button></>}</section></Door>
}
