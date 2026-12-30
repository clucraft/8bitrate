import { serve } from '@hono/node-server'
import { awardAchievements } from './achievements.ts'
import { createApp } from './app.ts'
import { pruneSessions } from './auth.ts'
import { backup, backups } from './backup.ts'
import { cfg, log, setSettings } from './core.ts'
import { now, raw, run } from './db.ts'
import { HOST, PORT, VERSION } from './env.ts'
import { pruneImages } from './images.ts'
import { announceRecent, syncAll, syncRecent } from './library.ts'
import { startMonitor, stopMonitor } from './monitor.ts'
import { pruneArchive, runDue } from './newsletter/send.ts'
import { pruneNotifyLog, startNotifier } from './notify.ts'

if (process.env.RESET_LOGIN === '1' && cfg.admin_hash) {
  setSettings({ admin_user: '', admin_hash: '' })
  run('DELETE FROM auth_sessions')
  log.warn('RESET_LOGIN is set: the login was removed. Open the app to create a new one, then remove the variable.')
}

const http = serve({ fetch: createApp().fetch, port: PORT, hostname: HOST }, i => log.info(`8-Bitrate ${VERSION} listening on port ${i.port}`))

startNotifier()
startMonitor()
if (cfg.plex_token) void syncAll()

const guard = (name: string, fn: () => unknown) => async () => { try { await fn() } catch (e: any) { log.warn(`${name}: ${e.message}`) } }
const every = (seconds: number, name: string, fn: () => unknown) => setInterval(guard(name, fn), seconds * 1000)

every(30, 'Newsletter schedule', () => runDue())
every(60, 'Recently added alerts', announceRecent)
every(15 * 60, 'Recently added', () => (cfg.plex_token ? syncRecent() : 0))
every(6 * 3600, 'Library refresh', () => (cfg.plex_token ? syncAll() : 0))
every(10 * 60, 'Achievements', () => awardAchievements())
// Cleaning up comes first and each step stands alone, so a full disk can recover by itself.
const steps: [string, () => unknown][] = [
  ['Image cache', pruneImages], ['Old logins', pruneSessions], ['Alert log', pruneNotifyLog], ['Newsletter archive', pruneArchive],
  ['Backup', () => { if (now() - (backups()[0]?.ts ?? 0) > 23 * 3600) backup() }], ['Optimize', () => raw.exec('PRAGMA optimize')],
]
const nightly = async () => { for (const [name, fn] of steps) await guard(name, fn)() }
setTimeout(nightly, 5 * 60_000)
every(6 * 3600, 'Maintenance', nightly)

let stopping = false
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => {
  if (stopping) return
  stopping = true
  log.info('Shutting down')
  stopMonitor()
  http.close()
  ;(http as any).closeAllConnections?.()
  raw.close()
  process.exit(0)
})
process.on('unhandledRejection', e => log.error('Unhandled:', e instanceof Error ? e.stack ?? e.message : String(e)))
