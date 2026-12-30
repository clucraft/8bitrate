import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { log } from './core.ts'
import { DATA_DIR } from './env.ts'
import { pmsRaw } from './plex/pms.ts'

const DIR = join(DATA_DIR, 'cache', 'img')
const MAX_BYTES = 400 * 1024 * 1024
const inflight = new Map<string, Promise<Buffer | null>>()

/** Only artwork may be fetched through the proxy, so it can't be used to read other Plex endpoints. */
const ALLOWED = /^\/(library\/(metadata|collections)\/\d+\/(thumb|art|banner|composite|clearLogo|theme)(\/\d+)?|:\/resources\/[\w-]+\.(png|jpg)|library\/sections\/\d+\/composite\/\d+)$/

export async function image(path: string, w: number, h: number): Promise<Buffer | null> {
  const clean = path.split('?')[0]!
  if (!ALLOWED.test(clean)) return null
  w = Math.min(Math.max(Math.round(w) || 200, 16), 1920); h = Math.min(Math.max(Math.round(h) || 300, 16), 1920)
  const file = join(DIR, createHash('sha1').update(`${clean}|${w}|${h}`).digest('hex'))
  if (existsSync(file)) return readFileSync(file)
  const running = inflight.get(file)
  if (running) return running
  const job = pmsRaw('/photo/:/transcode', { url: clean, width: w, height: h, minSize: 1, upscale: 1, format: 'jpeg', quality: 85 })
    .then(r => {
      if (r.status !== 200 || !String(r.headers['content-type']).startsWith('image/')) return null
      writeFileSync(file, r.body)
      return r.body
    })
    .catch(e => { log.debug('Image:', e.message); return null })
    .finally(() => inflight.delete(file))
  inflight.set(file, job)
  return job
}

export const imageType = (b: Buffer) => (b[0] === 0x89 ? 'image/png' : b[0] === 0x47 ? 'image/gif' : b.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : 'image/jpeg')

export function pruneImages() {
  const files = readdirSync(DIR).map(f => { const s = statSync(join(DIR, f)); return { f, size: s.size, at: s.mtimeMs } }).sort((a, b) => b.at - a.at)
  let sum = 0
  for (const x of files) if ((sum += x.size) > MAX_BYTES) rmSync(join(DIR, x.f), { force: true })
}
export const clearImages = () => { for (const f of readdirSync(DIR)) rmSync(join(DIR, f), { force: true }) }
