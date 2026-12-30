import { useEffect, useRef, useState } from 'preact/hooks'
import { critter, drawText, PAL, textWidth } from '../../shared/pixels.ts'
import { titles, type Any } from './lib.ts'
import { img } from './ui.tsx'

/**
 * The street outside. Everything in it means something: a lit window is a stream, the critter inside is the
 * viewer, the TV glows in the colours of the poster, and the chimney smokes when Plex is transcoding.
 */

const H = 126, GROUND = 112, WIN_W = 28, WIN_H = 20, PITCH_X = 35, PITCH_Y = 29, ROOF = 40
type Ctx = CanvasRenderingContext2D
const rnd = (n: number) => { n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d); n = Math.imul(n ^ (n >>> 12), 0x297a2d39); return ((n ^ (n >>> 15)) >>> 0) / 2 ** 32 }

/* sky colours top to horizon, by time of day. Dark at noon as well: this is a dark theme, after all. */
const SKY: [number, string[]][] = [
  [0, ['#0a0d1c', '#0d1228', '#111935', '#172244']], [5, ['#0d1026', '#1a1a3c', '#3a2850', '#6b3f5a']], [7, ['#18233f', '#2b3a5e', '#5a5474', '#a06a62']],
  [10, ['#172a47', '#1e3857', '#294a68', '#3b6078']], [17, ['#17213f', '#2c305a', '#5e3f66', '#a65a4e']], [20, ['#0e1229', '#191d40', '#30285a', '#55365e']], [22, ['#0a0d1c', '#0d1228', '#111935', '#172244']],
]

function backdrop(W: number, hour: number) {
  const c = document.createElement('canvas'); c.width = W; c.height = H
  const g = c.getContext('2d')!, sky = SKY.findLast(s => s[0] <= hour)![1], night = hour < 6 || hour >= 20
  for (let y = 0; y < GROUND; y++) for (let x = 0; x < W; x += 1) {
    const v = (y / 92) * 3, b = Math.min(3, Math.floor(v)), f = v - b
    g.fillStyle = sky[Math.min(3, b + (f > 0.6 && (x + y) % 2 ? 1 : f > 0.85 ? 1 : 0))]!
    g.fillRect(x, y, 1, 1)
  }
  const sunset = Math.max(0, Math.min(1, night ? ((hour + 4) % 24) / 10 : (hour - 6) / 14)), mx = Math.round(W * (0.08 + 0.84 * sunset)), my = Math.round(20 - Math.sin(sunset * Math.PI) * 9 + 4)
  for (let y = -8; y <= 8; y++) for (let x = -8; x <= 8; x++) { const d = x * x + y * y; if (d <= 66) { g.fillStyle = night ? (d > 46 && x + y > 0 ? '#cfc4a8' : '#f3ead7') : d > 46 ? '#e8a04a' : '#ffcf73'; g.fillRect(mx + x, my + y, 1, 1) } }
  if (night) { g.fillStyle = '#d9ceb2'; for (const [x, y, s] of [[-4, -2, 3], [2, 3, 2], [1, -5, 2]] as const) g.fillRect(mx + x, my + y, s, s) }
  // two rows of far roofs
  for (const [seed, col, base, vary, light] of [[3, '#10162d', 70, 26, 0.06], [9, '#0c1124', 86, 20, 0.1]] as const) for (let x = -4, i = 0; x < W; i++) {
    const w = 10 + Math.floor(rnd(i * 31 + seed) * 18), top = base - Math.floor(rnd(i * 17 + seed) * vary)
    g.fillStyle = col; g.fillRect(x, top, w, GROUND - top)
    if (rnd(i + seed * 5) > 0.7) g.fillRect(x + (w >> 1), top - 5, 1, 5)
    g.fillStyle = '#4a4433'
    for (let wy = top + 4; wy < GROUND - 6; wy += 5) for (let wx = x + 2; wx < x + w - 2; wx += 4) if (rnd(wx * 91 + wy * 7 + seed) < light) g.fillRect(wx, wy, 2, 2)
    x += w + (rnd(i * 7 + seed) > 0.8 ? 3 : 0)
  }
  // pavement and road
  g.fillStyle = '#2a2f49'; g.fillRect(0, GROUND, W, 4); g.fillStyle = '#3a4060'; g.fillRect(0, GROUND, W, 1); g.fillStyle = '#161a2c'; g.fillRect(0, GROUND + 4, W, H)
  g.fillStyle = '#202640'; for (let x = 0; x < W; x += 9) g.fillRect(x, GROUND + 1, 1, 3)
  g.fillStyle = '#4b5174'; for (let x = 4; x < W; x += 22) g.fillRect(x, GROUND + 9, 10, 1)
  return c
}

function block(W: number, cols: number, bx: number, bw: number) {
  const c = document.createElement('canvas'); c.width = W; c.height = H
  const g = c.getContext('2d')!, R = (x: number, y: number, w: number, h: number, f: string) => { g.fillStyle = f; g.fillRect(x, y, w, h) }
  // neighbouring trees
  const tree = (x: number, s: number) => { R(x - 1, GROUND - 14, 3, 14, '#2c2030'); for (const [dx, dy, w, h] of [[-9, -26, 19, 10], [-7, -32, 15, 8], [-4, -36, 9, 5]] as const) { R(x + dx, GROUND + dy, w, h, '#17322f'); for (let i = 0; i < 10; i++) R(x + dx + Math.floor(rnd(i * 7 + s + dx) * w), GROUND + dy + Math.floor(rnd(i * 13 + s) * h), 2, 1, '#21483d') } }
  if (bx > 30) { tree(bx - 20, 1); if (bx > 70) tree(bx - 62, 5) }
  if (W - bx - bw > 30) { tree(bx + bw + 20, 9); if (W - bx - bw > 90) tree(bx + bw + 74, 3) }
  // chimney
  R(bx + bw - 24, ROOF - 14, 10, 14, PAL.brickDark); R(bx + bw - 25, ROOF - 16, 12, 3, PAL.brickLight)
  // wall
  R(bx, ROOF, bw, GROUND - ROOF, PAL.brickDark)
  for (let y = ROOF + 3, i = 0; y < GROUND; y += 3, i++) for (let x = bx + (i % 2 ? 1 : 4); x < bx + bw - 4; x += 6) if (rnd(x * 13 + y) > 0.35) R(x, y, 4, 1, rnd(x + y * 31) > 0.8 ? PAL.brickLight : PAL.brick)
  R(bx - 3, ROOF - 3, bw + 6, 4, PAL.brickLight); R(bx - 3, ROOF + 1, bw + 6, 1, '#4a2630')
  R(bx, GROUND - 13, bw, 1, '#4a2630'); R(bx, GROUND - 14, bw, 1, PAL.brickLight)
  // door with awning
  const dx = bx + (bw >> 1) - 5
  R(dx - 2, GROUND - 13, 14, 13, '#3a2230'); R(dx, GROUND - 11, 10, 11, '#2d5560'); R(dx + 1, GROUND - 10, 3, 5, '#ffcf73'); R(dx + 6, GROUND - 10, 3, 5, '#ffcf73'); R(dx + 8, GROUND - 4, 1, 1, PAL.lamp)
  // antenna
  R(bx + 12, ROOF - 17, 1, 14, '#56618f'); R(bx + 9, ROOF - 14, 7, 1, '#56618f'); R(bx + 10, ROOF - 11, 5, 1, '#56618f')
  for (let row = 0; row < 2; row++) for (let col = 0; col < cols; col++) {
    const x = bx + 7 + col * PITCH_X, y = ROOF + 6 + row * PITCH_Y
    R(x - 1, y - 1, WIN_W + 2, WIN_H + 2, '#3a2230'); R(x, y, WIN_W, WIN_H, '#12162a'); R(x - 2, y + WIN_H + 1, WIN_W + 4, 2, PAL.brickLight)
    // empty flat: curtains, half-drawn blinds or a plant
    const k = Math.floor(rnd(col * 7 + row * 31 + 2) * 4)
    if (k < 2) { R(x, y, 4, WIN_H, '#1c2140'); R(x + WIN_W - 4, y, 4, WIN_H, '#1c2140') } else if (k === 2) for (let i = 0; i < 9; i += 2) R(x, y + i, WIN_W, 1, '#1d2342')
    else { R(x + 18, y + 15, 5, 5, '#1f2442'); R(x + 19, y + 10, 1, 5, '#1b2f38'); R(x + 21, y + 11, 1, 4, '#1b2f38') }
    R(x + (WIN_W >> 1), y, 1, WIN_H, '#262b49')
  }
  // street lamps
  for (const x of [bx - 6, bx + bw + 5]) { R(x, GROUND - 26, 1, 26, '#3f4668'); R(x - 2, GROUND - 28, 5, 2, '#3f4668'); R(x - 1, GROUND - 26, 3, 2, '#ffe1a0') }
  return c
}

const mix = (a: number[], b: number[], t: number) => `rgb(${a.map((v, i) => Math.round(v + (b[i]! - v) * t)).join(',')})`
const tints = new Map<string, number[] | null>()
/** Average the poster down to one bright-ish colour. Same-origin image, so the canvas stays readable. */
function tint(src?: string | null): number[] {
  const fallback = [120, 160, 220]
  if (!src) return fallback
  const hit = tints.get(src)
  if (hit !== undefined) return hit ?? fallback
  tints.set(src, null)
  const im = new Image()
  im.onload = () => {
    const c = document.createElement('canvas'); c.width = c.height = 6
    const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(im, 0, 0, 6, 6)
    const d = g.getImageData(0, 0, 6, 6).data; let best = fallback, score = -1
    for (let i = 0; i < d.length; i += 4) { const p = [d[i]!, d[i + 1]!, d[i + 2]!], hi = Math.max(...p), s = hi - Math.min(...p) + hi * 0.4; if (s > score) { score = s; best = p } }
    const up = 220 / Math.max(60, ...best); tints.set(src, best.map(v => Math.min(255, v * up)))
  }
  im.src = img(src, 60, 90)
  return fallback
}
const sprites = new Map<string, HTMLCanvasElement>()
function sprite(id: number, roll: number) {
  const k = `${id}:${roll}`; let c = sprites.get(k)
  if (!c) { c = document.createElement('canvas'); c.width = c.height = 12; const g = c.getContext('2d')!; critter(id, roll).forEach((r, y) => r.forEach((v, x) => { if (v) { g.fillStyle = v; g.fillRect(x, y, 1, 1) } })); sprites.set(k, c) }
  return c
}

function flat(g: Ctx, s: Any, x: number, y: number, f: number, hot: boolean) {
  const R = (a: number, b: number, w: number, h: number, c: string) => { g.fillStyle = c; g.fillRect(x + a, y + b, w, h) }
  const music = s.media_type === 'track', paused = s.state === 'paused', buf = s.state === 'buffering'
  const t = tint(s.grandparent_thumb ?? s.thumb), flick = paused ? 0.25 : 0.34 + 0.12 * rnd(Math.floor(f / 3) * 17 + s.user_id)
  const wall = music || paused ? [92, 66, 58] : [38, 34, 66]
  R(0, 0, WIN_W, WIN_H, mix(wall, t, flick)); R(0, 0, WIN_W, 3, mix(wall, t, flick * 0.5)); R(0, WIN_H - 3, WIN_W, 3, mix([30, 22, 34], t, flick * 0.4))
  // couch
  R(1, 10, 15, 7, '#7a3b4a'); R(0, 12, 3, 6, '#94505c'); R(14, 12, 3, 6, '#94505c'); R(2, 17, 1, 1, '#2a1a24'); R(14, 17, 1, 1, '#2a1a24')
  const bob = !paused && f % 24 < 12 ? 0 : 1
  g.drawImage(sprite(s.user_id, s.sprite ?? 0), x + 2, y + 3 + bob); R(3, 15, 11, 2, '#94505c')
  if (music) {
    R(20, 8, 6, 9, '#241a2a'); R(21, 9, 4, 3, '#5b4a5e'); R(21, 13, 4, 3, '#8a7590')
    if (!paused) for (let i = 0; i < 2; i++) { const p = (f + i * 22) % 44, ny = 7 - Math.floor(p / 5); if (ny > 0) { R(18 + i * 4 + (Math.floor(p / 8) % 2), ny, 2, 2, '#ffcf73'); R(19 + i * 4 + (Math.floor(p / 8) % 2), ny - 2, 1, 2, '#ffcf73') } }
  } else {
    R(18, 6, 9, 8, '#15131f'); R(19, 7, 7, 6, paused ? '#2a3152' : mix(t, [255, 255, 255], 0.15 + 0.3 * rnd(Math.floor(f / 3) * 7 + s.user_id * 3)))
    R(22, 14, 1, 2, '#15131f'); R(20, 16, 5, 1, '#15131f')
    if (paused) { R(21, 8, 1, 4, PAL.cream); R(23, 8, 1, 4, PAL.cream) }
    else if (buf) R(20 + (Math.floor(f / 4) % 3) * 2, 9, 1, 2, '#15131f')
    else { const l = Math.floor(f / 7) % 4; R(20 + l, 9, 2, 1, mix(t, [0, 0, 0], 0.4)); R(23 - l, 11, 2, 1, mix(t, [255, 255, 255], 0.7)) }
  }
  if (hot) { g.fillStyle = PAL.lamp; g.fillRect(x - 2, y - 2, WIN_W + 4, 1); g.fillRect(x - 2, y + WIN_H + 1, WIN_W + 4, 1); g.fillRect(x - 2, y - 2, 1, WIN_H + 4); g.fillRect(x + WIN_W + 1, y - 2, 1, WIN_H + 4) }
}

export function Street({ activity, onPick }: { activity: Any | null; onPick?: (id: string) => void }) {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null)
  const act = useRef(activity); act.current = activity
  const slots = useRef(new Map<string, number>()), geo = useRef({ W: 0, S: 3, cols: 0, bx: 0 }), hover = useRef('')
  const [tip, setTip] = useState<{ x: number; y: number; s: Any } | null>(null)

  useEffect(() => {
    const el = box.current!, cv = canvas.current!, g = cv.getContext('2d')!
    const still = matchMedia('(prefers-reduced-motion: reduce)')
    let back: HTMLCanvasElement, front: HTMLCanvasElement, hour = -1, f = 0, raf = 0, prev = 0, seen = true
    const puffs: { x: number; y: number; age: number; r: number }[] = []
    const layout = () => {
      const w = el.clientWidth, S = w < 620 ? 2 : 3, W = Math.ceil(w / S), cols = Math.max(4, Math.min(9, Math.floor((W - 44) / PITCH_X))), bw = cols * PITCH_X + 7, bx = Math.floor((W - bw) / 2)
      geo.current = { W, S, cols, bx }
      cv.width = W; cv.height = H; cv.style.width = `${W * S}px`; cv.style.height = `${H * S}px`; el.style.height = `${H * S}px`
      g.imageSmoothingEnabled = false
      hour = new Date().getHours(); back = backdrop(W, hour); front = block(W, cols, bx, bw)
      draw()
    }
    const draw = () => {
      const { W, cols, bx } = geo.current, bw = cols * PITCH_X + 7, a = act.current, list: Any[] = a?.sessions ?? [], up = a?.server.up
      if (!W) return
      if (new Date().getHours() !== hour) { hour = new Date().getHours(); back = backdrop(W, hour) }
      g.drawImage(back, 0, 0)
      if (hour < 6 || hour >= 20) for (let i = 0; i < W / 7; i++) { const tw = rnd(i * 5 + Math.floor((f + i * 9) / 30)); if (tw > 0.25) { g.fillStyle = tw > 0.85 ? '#ffffff' : '#66719f'; g.fillRect(Math.floor(rnd(i * 3 + 1) * W), Math.floor(rnd(i * 11 + 2) * 58), 1, 1) } }
      for (const [k, y, sp, col] of [[0, 14, 0.05, '#222c50'], [1, 30, 0.09, '#1b2443']] as const) for (let i = 0; i < 3; i++) {
        const x = Math.floor(((rnd(i + k * 9) * (W + 80) + f * sp) % (W + 80)) - 60); g.fillStyle = col; g.fillRect(x, y, 34, 4); g.fillRect(x + 6, y - 3, 18, 3); g.fillRect(x + 12, y - 5, 8, 2); g.fillRect(x - 5, y + 2, 46, 2)
      }
      g.globalAlpha = 1
      // smoke: more transcodes, more smoke
      const jobs = a?.transcode ?? 0
      if (jobs && f % Math.max(3, 14 - jobs * 3) === 0) puffs.push({ x: bx + bw - 19, y: ROOF - 17, age: 0, r: rnd(f) })
      for (const p of puffs) { p.age++; p.y -= 0.32; p.x += 0.14 + 0.2 * p.r; const s = 2 + Math.floor(p.age / 14); g.fillStyle = p.age < 20 ? '#8a90ad' : p.age < 44 ? '#565d80' : '#363d60'; g.fillRect(Math.round(p.x - s / 2), Math.round(p.y), s, s); g.fillRect(Math.round(p.x - s / 2) + 1, Math.round(p.y) - 1, Math.max(1, s - 2), s + 2) }
      while (puffs.length && puffs[0]!.age > 80) puffs.shift()
      g.drawImage(front, 0, 0)
      // roof sign
      const name = String(a?.server.name || '8-Bitrate').toUpperCase().replace(/[^A-Z0-9 .,:!?'&+/#()-]/g, '').slice(0, Math.floor((bw - 80) / 6)) || 'PLEX', tw = textWidth(name), sx = Math.floor(W / 2 - tw / 2), dead = a && !up, on = !dead || f % 40 < 26
      g.fillStyle = '#56618f'; g.fillRect(sx + 2, ROOF - 7, 1, 5); g.fillRect(sx + tw - 3, ROOF - 7, 1, 5)
      g.fillStyle = '#1b1424'; g.fillRect(sx - 6, ROOF - 21, tw + 12, 15); g.fillStyle = dead ? '#6b2f38' : PAL.lamp; g.fillRect(sx - 6, ROOF - 21, tw + 12, 1); g.fillRect(sx - 6, ROOF - 7, tw + 12, 1); g.fillRect(sx - 6, ROOF - 21, 1, 15); g.fillRect(sx + tw + 5, ROOF - 21, 1, 15)
      g.fillStyle = dead ? (on ? PAL.red : '#4a2630') : PAL.lamp; drawText(name, sx, ROOF - 17, (x, y) => g.fillRect(x, y, 1, 1))
      if (f % 20 < 10) { g.fillStyle = PAL.red; g.fillRect(bx + 12, ROOF - 18, 1, 1) }
      // roof cat
      const cx = bx + 30; g.fillStyle = '#0d0f1c'; g.fillRect(cx, ROOF - 8, 6, 5); g.fillRect(cx + 5, ROOF - 11, 4, 4); g.fillRect(cx + 5, ROOF - 12, 1, 1); g.fillRect(cx + 8, ROOF - 12, 1, 1)
      const tail = Math.floor(f / 10) % 4; g.fillRect(cx - 1, ROOF - 9 - (tail > 1 ? 1 : 0), 1, 3); g.fillRect(cx - 2 - (tail % 2), ROOF - 11 - (tail > 1 ? 1 : 0), 1, 3)
      if (f % 70 > 4) { g.fillStyle = '#ffd35c'; g.fillRect(cx + 6, ROOF - 10, 1, 1); g.fillRect(cx + 8, ROOF - 10, 1, 1) }
      // tenants keep their flat for as long as they are watching
      const map = slots.current, ids = new Set(list.map(s => s.id))
      for (const k of map.keys()) if (!ids.has(k)) map.delete(k)
      for (const s of list) {
        let slot = map.get(s.id)
        if (slot === undefined || slot >= cols * 2) {
          const taken = new Set(map.values()), n = cols * 2; if (taken.size >= n) continue
          slot = Math.floor(rnd(s.user_id * 13 + s.started) * n); while (taken.has(slot)) slot = (slot + 1) % n
          map.set(s.id, slot)
        }
        flat(g, s, bx + 7 + (slot % cols) * PITCH_X, ROOF + 6 + Math.floor(slot / cols) * PITCH_Y, f + slot * 5, hover.current === s.id)
      }
      // lamp light, one passing car now and then
      g.globalAlpha = 0.1; g.fillStyle = '#ffd98a'; for (const x of [bx - 6, bx + bw + 5]) for (let i = 0; i < 24; i++) g.fillRect(x - Math.floor(i / 3), GROUND - 24 + i, 1 + 2 * Math.floor(i / 3), 1); g.globalAlpha = 1
      const car = (f * 1.6) % (W + 900) - 30
      if (car < W) { const x = Math.floor(car), y = GROUND + 3; g.fillStyle = '#3f6a8f'; g.fillRect(x, y, 20, 5); g.fillRect(x + 4, y - 4, 11, 4); g.fillStyle = '#a9c7d8'; g.fillRect(x + 5, y - 3, 4, 3); g.fillRect(x + 10, y - 3, 4, 3); g.fillStyle = '#0d0f1c'; g.fillRect(x + 3, y + 4, 4, 3); g.fillRect(x + 13, y + 4, 4, 3); g.fillStyle = '#ffe9a8'; g.fillRect(x + 19, y + 1, 1, 2); g.globalAlpha = 0.14; g.fillRect(x + 20, y, 16, 4); g.globalAlpha = 1 }
    }
    const loop = (t: number) => { raf = requestAnimationFrame(loop); if (t - prev < 80 || !seen || document.hidden) return; prev = t; if (still.matches) { if (f++ % 12) return } else f++; draw() }
    const ro = new ResizeObserver(layout), io = new IntersectionObserver(e => { seen = e[0]!.isIntersecting })
    ro.observe(el); io.observe(el); raf = requestAnimationFrame(loop)
    return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect() }
  }, [])

  const at = (e: PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect(), { S, cols, bx } = geo.current, x = (e.clientX - r.left) / S - bx - 7, y = (e.clientY - r.top) / S - ROOF - 6
    const c = Math.floor(x / PITCH_X), row = Math.floor(y / PITCH_Y)
    if (c < 0 || row < 0 || c >= cols || row > 1 || x % PITCH_X > WIN_W || y % PITCH_Y > WIN_H) return null
    const id = [...slots.current].find(([, v]) => v === row * cols + c)?.[0], s = activity?.sessions.find((q: Any) => q.id === id)
    return s ? { s, x: (bx + 7 + c * PITCH_X + WIN_W / 2) * S, y: (ROOF + 4 + row * PITCH_Y) * S } : null
  }
  const n = activity?.sessions.length ?? 0
  return (
    <div class="street" ref={box}>
      <canvas ref={canvas} role="img" aria-label={n ? `An apartment block at night with ${n} lit windows, one per stream` : 'An apartment block at night with every window dark'}
        onPointerMove={e => { const h = at(e); hover.current = h?.s.id ?? ''; setTip(h); e.currentTarget.style.cursor = h ? 'pointer' : '' }} onPointerLeave={() => { hover.current = ''; setTip(null) }} onClick={e => { const h = at(e as any); if (h) onPick?.(h.s.id) }} />
      {tip && <div class="tip" style={{ left: `${tip.x}px`, top: `${tip.y}px` }}><strong>{tip.s.user}</strong><span>{titles(tip.s).filter(Boolean).join(', ')}</span></div>}
    </div>
  )
}
