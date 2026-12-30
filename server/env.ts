import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const ROOT = resolve(import.meta.dirname, '..')
export const DATA_DIR = resolve(process.env.CONFIG_DIR ?? join(ROOT, 'config'))
/** Where a read-only mount of Tautulli's appdata folder is expected. */
export const TAUTULLI_DIR = resolve(process.env.TAUTULLI_DIR ?? '/tautulli')
export const PORT = Number(process.env.PORT ?? 8182)
export const HOST = process.env.HOST ?? '0.0.0.0'
export const VERSION: string = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version

for (const d of ['', 'cache', 'cache/img', 'newsletters', 'backups', 'tmp']) mkdirSync(join(DATA_DIR, d), { recursive: true })
