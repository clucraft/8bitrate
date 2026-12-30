import { crc32, deflateSync } from 'node:zlib'
import { critter, drawText, ICONS, PAL, textWidth } from '../shared/pixels.ts'

/** A tiny RGB canvas that can save itself as PNG. Just enough for the email artwork, no image library needed. */
export class Canvas {
  readonly px: Uint8Array
  readonly w: number
  readonly h: number
  constructor(w: number, h: number, bg: string = PAL.ink) {
    this.w = w; this.h = h
    this.px = new Uint8Array(w * h * 3)
    this.rect(0, 0, w, h, bg)
  }
  dot(x: number, y: number, c: string) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return
    const n = parseInt(c.slice(1), 16), i = (y * this.w + x) * 3
    this.px[i] = n >> 16; this.px[i + 1] = (n >> 8) & 255; this.px[i + 2] = n & 255
  }
  rect(x: number, y: number, w: number, h: number, c: string) { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.dot(i, j, c) }
  text(s: string, x: number, y: number, c: string) { drawText(s, x, y, (a, b) => this.dot(a, b, c)) }
  icon(name: string, x: number, y: number, main: string, accent: string) {
    ICONS[name]?.forEach((r, j) => [...r].forEach((ch, i) => { if (ch !== '.') this.dot(x + i, y + j, ch === '+' ? accent : main) }))
  }
  png(scale = 1): Buffer {
    const W = this.w * scale, H = this.h * scale, raw = Buffer.alloc((W * 3 + 1) * H)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const s = (Math.floor(y / scale) * this.w + Math.floor(x / scale)) * 3, d = y * (W * 3 + 1) + 1 + x * 3
      raw[d] = this.px[s]!; raw[d + 1] = this.px[s + 1]!; raw[d + 2] = this.px[s + 2]!
    }
    const chunk = (type: string, data: Buffer) => {
      const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8)
      out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4)
      return out
    }
    const head = Buffer.alloc(13)
    head.writeUInt32BE(W, 0); head.writeUInt32BE(H, 4); head[8] = 8; head[9] = 2
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
  }
}

function rng(seed: number) { return () => ((seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0) >>> 0) / 2 ** 32 }

/** The masthead of the newsletter: a street of lit windows at night with the server name on the roof sign. */
export function emailBanner(serverName: string, seed: number): Buffer {
  const W = 200, H = 76, c = new Canvas(W, H, '#0d1226'), r = rng(seed)
  c.rect(0, 26, W, 20, '#121a36'); c.rect(0, 46, W, 30, '#1a2447')
  for (let i = 0; i < 46; i++) c.dot(Math.floor(r() * W), Math.floor(r() * 40), r() > 0.7 ? '#f3ead7' : '#56618f')
  // moon
  for (let y = -6; y <= 6; y++) for (let x = -6; x <= 6; x++) if (x * x + y * y <= 38) c.dot(180 + x, 13 + y, x * x + y * y > 26 && x < 0 ? '#cfc4a8' : '#f3ead7')
  c.rect(181, 10, 2, 2, '#d9ceb2'); c.rect(177, 15, 1, 1, '#d9ceb2')
  // distant roofs
  for (let x = 0; x < W;) { const w = 8 + Math.floor(r() * 14), h = 8 + Math.floor(r() * 16); c.rect(x, H - 14 - h, w, h, '#0f1530'); for (let k = 0; k < 3; k++) if (r() > 0.5) c.dot(x + 2 + Math.floor(r() * (w - 3)), H - 12 - Math.floor(r() * h), '#6b6340'); x += w }
  // the block
  const bx = 34, bw = 132, by = 36
  c.rect(bx, by, bw, H - by, PAL.brickDark); c.rect(bx - 2, by - 2, bw + 4, 3, PAL.brickLight)
  for (let y = by + 3; y < H; y += 4) for (let x = bx + ((y / 4) % 2 ? 2 : 6); x < bx + bw - 3; x += 8) c.rect(x, y, 4, 1, PAL.brick)
  for (let col = 0; col < 7; col++) for (let row = 0; row < 2; row++) {
    const x = bx + 6 + col * 18, y = by + 5 + row * 18, lit = r() > 0.3
    c.rect(x - 1, y - 1, 14, 13, '#3a2230'); c.rect(x, y, 12, 11, lit ? (r() > 0.45 ? '#ffb84d' : '#5d8fe0') : '#151a30')
    if (lit) critter(Math.floor(r() * 9999)).forEach((l, j) => l.forEach((k, i) => { if (k && j < 11) c.dot(x + i, y + j, k) }))
    c.rect(x - 2, y + 12, 16, 1, PAL.brickLight)
  }
  // roof sign
  const name = [...serverName.toUpperCase()].slice(0, 20).join(''), tw = textWidth(name), sx = Math.floor((W - tw) / 2)
  c.rect(sx - 6, 14, tw + 12, 15, '#1b1424'); c.rect(sx - 6, 14, tw + 12, 1, PAL.lamp); c.rect(sx - 6, 28, tw + 12, 1, PAL.lamp); c.rect(sx - 6, 14, 1, 15, PAL.lamp); c.rect(sx + tw + 5, 14, 1, 15, PAL.lamp)
  for (const x of [sx, sx + tw - 1]) c.rect(x, 29, 1, 5, '#56618f')
  c.text(name, sx, 18, PAL.lamp)
  return c.png(3)
}

export function emailIcon(name: string, main: string = PAL.lamp, accent: string = PAL.cream, bg: string = PAL.ink) {
  const c = new Canvas(12, 12, bg)
  c.icon(name, 0, 0, main, accent)
  return c.png(3)
}

/** App icon (PWA, Unraid): a lit window with someone watching. */
export function appIcon(scale: number): Buffer {
  const c = new Canvas(16, 16, PAL.brick)
  for (let y = 0; y < 16; y += 3) for (let x = y % 2 ? 0 : 3; x < 16; x += 6) c.rect(x, y, 3, 1, PAL.brickLight)
  c.rect(1, 1, 14, 13, '#3a2230'); c.rect(2, 2, 12, 11, PAL.lamp); c.rect(2, 2, 12, 2, '#ffd58a')
  critter(3).forEach((l, j) => l.forEach((k, i) => { if (k && j > 0) c.dot(2 + i, 1 + j, k) }))
  c.rect(0, 13, 16, 2, PAL.brickLight)
  return c.png(scale)
}
