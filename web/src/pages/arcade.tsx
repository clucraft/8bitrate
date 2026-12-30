import { useState } from 'preact/hooks'
import { date, hours, useApi, type Any } from '../lib.ts'
import { Bar, Critter, Empty, Icon, Load, Page, Panel } from '../ui.tsx'

export function Arcade() {
  const q = useApi('/scoreboard'), [who, setWho] = useState<number | null>(null)
  return <Page title="High scores"><Load q={q}>{({ players, achievements }) => {
    if (!players.length) return <Empty icon="trophy" title="No scores yet">The board fills up as people watch, or right away when you <a href="/settings/import">import from Tautulli</a>.</Empty>
    const podium = [players[1], players[0], players[2]], count = (k: string) => players.filter((p: Any) => p.badges.some((b: Any) => b.key === k)), one = players.find((p: Any) => p.user_id === who), have = new Map(one?.badges.map((b: Any) => [b.key, b.earned]))
    return <>
      <div class="podium">{podium.map((p: Any, i) => p && <a key={p.user_id} href={`/users/${p.user_id}`} class={`step p${[2, 1, 3][i]}`}><Critter id={p.user_id} sprite={p.sprite} size={i === 1 ? 120 : 84} /><strong>{p.name}</strong><span>Level {p.level}</span><div class="blockp"><b>{[2, 1, 3][i]}</b></div></a>)}</div>
      <Panel class="flush"><div class="scroll"><table class="scores"><thead><tr><th class="num">Rank</th><th>Player</th><th>Level</th><th class="num">XP</th><th class="num">Time</th><th class="num">Badges</th></tr></thead><tbody>{players.map((p: Any, i: number) => <tr key={p.user_id} class={who === p.user_id ? 'sel' : ''}><td class="num rank">{i + 1}</td><td><a class="who big" href={`/users/${p.user_id}`}><Critter id={p.user_id} sprite={p.sprite} size={36} /><span>{p.name}</span></a></td><td class="lv"><b>{p.level}</b><Bar value={(p.into / p.need) * 100} kind="xp" /></td><td class="num">{p.xp.toLocaleString()}</td><td class="num">{hours(p.seconds)}</td><td class="num"><button type="button" class="link" aria-pressed={who === p.user_id} onClick={() => setWho(who === p.user_id ? null : p.user_id)}>{p.badges.length} of {achievements.length}</button></td></tr>)}</tbody></table></div>
        <footer class="pager"><span>1 XP for every 5 minutes watched, plus a bonus for each badge.</span></footer></Panel>
      <Panel title={one ? `${one.name}'s badges` : 'Badges'} icon="star" right={one && <button type="button" class="link" onClick={() => setWho(null)}>Show everyone</button>}><ul class="badges">{achievements.map((a: Any) => { const h = count(a.key), got = one ? have.has(a.key) : h.length > 0; return <li key={a.key} class={got ? 'got' : ''}><Icon name={a.icon} size={36} /><div><strong>{a.name}</strong><span>{a.text}</span>{one ? <small>{got ? date(have.get(a.key) as number) : `${a.xp} XP`}</small> : <small class="crowd">{h.length ? h.slice(0, 8).map((p: Any) => <Critter key={p.user_id} id={p.user_id} sprite={p.sprite} size={24} />) : `Nobody yet, ${a.xp} XP`}{h.length > 8 && ` +${h.length - 8}`}</small>}</div></li> })}</ul></Panel></>
  }}</Load></Page>
}
