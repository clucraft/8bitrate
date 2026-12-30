import { Canvas } from '../server/png.ts'
import { drawText, textWidth } from '../shared/pixels.ts'
import { rng } from './catalog.ts'

const SKIES = [
  ['#1b1d3a', '#3b2f63', '#8a4a7d', '#e2806b', '#ffd08a'], ['#0b1f2e', '#12475a', '#2b8a86', '#8fd0a8', '#f0f3c0'], ['#250f1f', '#5b1b2e', '#a5353a', '#e8743b', '#ffc65c'],
  ['#101426', '#1f2d5c', '#3f5fa8', '#86a8dc', '#e4ecf7'], ['#14210f', '#2c4a22', '#5f8a3a', '#b3c65a', '#f4efb0'], ['#21142e', '#46266b', '#7a4bb0', '#c58ad6', '#fbdcf0'], ['#1c1713', '#4a3524', '#8c6239', '#cfa063', '#f6e2b4'],
]

/** Seven letters fit on a poster; longer words break where a typesetter would. */
const BREAKS = 'LIGHT-HOUSE SALT-WATER UM-BRELLA MARI-GOLD MID-NIGHT AQUA-RIUM KILO-WATT THURS-DAY CARTO-GRAPHERS THOU-SAND UNDER-STUDY IRREG-ULAR SNOW-BLIND PEMBER-TON UNDER-TOW CLOCK-WORK FERRY-MANS DIS-COUNT JANI-TORS FERN-WOOD KING-DOMS DAUGH-TER PERMA-FROST ELEVA-TORS LAMP-LIGHTER'.split(' ')
const split = (w: string) => (w.length <= 7 ? [w] : (BREAKS.find(b => b.replace('-', '') === w)?.split('-').map((x, i) => (i ? x : `${x}-`)) ?? [w.slice(0, 7)]))

/** Procedural pixel posters: a sky, something in it, something on the horizon, and the title. */
export function poster(seed: number, title: string, square = false): Buffer {
  const W = 48, H = square ? 48 : 72, r = rng(seed * 977 + 5), sky = SKIES[Math.floor(r() * SKIES.length)]!, c = new Canvas(W, H, sky[0])
  const horizon = Math.floor(H * (0.5 + r() * 0.2))
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = (y / horizon) * 4, b = Math.min(4, Math.floor(v)), dither = v - b > 0.5 + ((x + y) % 2) * 0.35 - 0.1
    c.dot(x, y, sky[Math.min(4, b + (dither ? 1 : 0))]!)
  }
  for (let i = 0; i < 18; i++) c.dot(Math.floor(r() * W), Math.floor(r() * horizon * 0.5), '#ffffff')
  const cx = 10 + Math.floor(r() * 28), cy = 10 + Math.floor(r() * 14), rad = 5 + Math.floor(r() * 7), thing = Math.floor(r() * 3)
  for (let y = -rad; y <= rad; y++) for (let x = -rad; x <= rad; x++) {
    const d = x * x + y * y
    if (d > rad * rad + 1) continue
    if (thing === 1 && (x + 3) ** 2 + (y + 2) ** 2 < (rad - 1) ** 2) continue
    if (thing === 2 && y > 0 && y % 3 === 0) continue
    c.dot(cx + x, cy + y, x + y > rad * 0.6 ? sky[3]! : '#fff4d6')
  }
  const dark = '#0d0c16', kind = Math.floor(r() * 5)
  if (kind === 0) { // mountains
    for (const [amp, col] of [[18, sky[1]!], [10, dark]] as const) { let h = horizon + 6 - amp / 2; for (let x = 0; x < W; x++) { h += r() < 0.5 ? -1 : 1; h = Math.max(horizon - amp, Math.min(horizon + 6, h)); c.rect(x, Math.floor(h) + (col === dark ? 10 : 0), 1, H, col) } }
  } else if (kind === 1) { // city
    for (let x = 0; x < W;) { const w = 5 + Math.floor(r() * 7), h = 8 + Math.floor(r() * 24); c.rect(x, horizon + 8 - h, w - 1, H, dark); for (let y = horizon + 10 - h; y < H - 18; y += 3) for (let i = x + 1; i < x + w - 2; i += 2) if (r() < 0.35) c.dot(i, y, '#ffd35c'); x += w }
    c.rect(0, horizon + 10, W, H, dark)
  } else if (kind === 2) { // trees
    c.rect(0, horizon + 8, W, H, dark)
    for (let i = 0; i < 9; i++) { const x = Math.floor(r() * W), h = 10 + Math.floor(r() * 18); for (let y = 0; y < h; y++) c.rect(x - Math.floor((y % 6) / 2 + y / 6), horizon + 9 - h + y, 1 + 2 * Math.floor((y % 6) / 2 + y / 6), 1, dark) }
  } else if (kind === 3) { // sea
    for (let y = horizon; y < H; y++) for (let x = 0; x < W; x++) c.dot(x, y, (x + y * 3 + Math.floor(r() * 4)) % 11 < 2 ? sky[3]! : y > horizon + 12 ? dark : sky[1]!)
    c.rect(cx - 5, horizon - 1, 11, 3, dark); c.rect(cx, horizon - 9, 1, 8, dark); c.rect(cx + 1, horizon - 8, 4, 5, '#f3ead7')
  } else { // lone house
    c.rect(0, horizon + 9, W, H, dark); const hx = 12 + Math.floor(r() * 16)
    c.rect(hx, horizon, 13, 12, dark); for (let i = 0; i < 7; i++) c.rect(hx - 1 + i, horizon - i, 15 - 2 * i, 1, dark); c.rect(hx + 3, horizon + 3, 3, 3, '#ffd35c'); c.rect(hx + 8, horizon + 3, 3, 3, '#ffd35c')
  }
  const words = title.toUpperCase().replace(/[^A-Z0-9 &]/g, '').split(' ').flatMap(split), lines: string[] = []
  for (const w of words) { const last = lines.at(-1); if (last !== undefined && textWidth(`${last} ${w}`) <= W - 4) lines[lines.length - 1] = `${last} ${w}`; else lines.push(w.slice(0, 8)) }
  const shown = lines.slice(0, square ? 2 : 4)
  shown.forEach((l, i) => { const x = Math.floor((W - textWidth(l)) / 2), y = H - 3 - (shown.length - i) * 9; drawText(l, x + 1, y + 1, (a, b) => c.dot(a, b, '#000000')); drawText(l, x, y, (a, b) => c.dot(a, b, '#fff4d6')) })
  return c.png(5)
}
