import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Import this first: every test file gets its own empty data folder before any server module loads. */
export const dir = mkdtempSync(join(tmpdir(), '8bitrate-test-'))
process.env.CONFIG_DIR = join(dir, 'config')
process.env.TAUTULLI_DIR = join(dir, 'tautulli')
process.env.NODE_ENV = 'test'
process.env.PLEX_TV_URL ??= 'http://127.0.0.1:9'
mkdirSync(process.env.TAUTULLI_DIR, { recursive: true })
export const until = async (check: () => unknown, ms = 5000, what = 'condition') => {
  const end = Date.now() + ms
  while (Date.now() < end) { if (await check()) return; await new Promise(r => setTimeout(r, 25)) }
  throw new Error(`Timed out waiting for ${what}`)
}
