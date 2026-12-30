import { readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { cfg, log } from './core.ts'
import { raw } from './db.ts'
import { DATA_DIR } from './env.ts'

const DIR = join(DATA_DIR, 'backups')
const NAME = /^8bitrate-\d{8}-\d{6}\.db$/
export const backups = () => readdirSync(DIR).filter(f => NAME.test(f)).sort().reverse().map(name => { const s = statSync(join(DIR, name)); return { name, size: s.size, ts: Math.floor(s.mtimeMs / 1000) } })
export const backupPath = (name: string) => (NAME.test(name) ? join(DIR, name) : null)

export function backup() {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15), name = `8bitrate-${stamp}.db`
  const part = join(DIR, 'unfinished.tmp')
  rmSync(part, { force: true })
  // VACUUM INTO writes a consistent, compacted copy while the app keeps running. Only a complete one gets a backup's name.
  try { raw.prepare('VACUUM INTO ?').run(part); renameSync(part, join(DIR, name)) } catch (e) { rmSync(part, { force: true }); throw e }
  for (const old of backups().slice(Math.max(1, cfg.backup_keep))) rmSync(join(DIR, old.name), { force: true })
  log.info(`Database backed up to ${name}`)
  return name
}
