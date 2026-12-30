import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { broadcast, cfg, log, UserError } from '../core.ts'
import { parseCron } from '../cron.ts'
import { all, get, insert, json, now, run } from '../db.ts'
import { DATA_DIR } from '../env.ts'
import { mailer, mailError } from '../mail.ts'
import { buildIssue, isEmpty, NEWSLETTER_DEFAULTS, type NewsletterConfig } from './build.ts'
import { render, standalone } from './render.ts'

export interface Newsletter { id: number; name: string; active: number; cron: string; last_run: number | null; config: NewsletterConfig }
const hydrate = (r: any): Newsletter => ({ ...r, config: { ...NEWSLETTER_DEFAULTS, ...json(r.config, {}) } })
export const newsletters = () => all('SELECT * FROM newsletters ORDER BY id').map(hydrate)
export const newsletter = (id: number) => { const r = get('SELECT * FROM newsletters WHERE id=?', id); if (!r) throw new UserError('No such newsletter', 404); return hydrate(r) }

export const isEmail = (s: string) => /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(s)
export function recipients(c: NewsletterConfig): string[] {
  const users = c.all_users ? all("SELECT email FROM users WHERE is_active=1 AND email<>''") : c.user_ids.length ? all(`SELECT email FROM users WHERE is_active=1 AND email<>'' AND user_id IN (${c.user_ids.map(() => '?').join(',')})`, ...c.user_ids) : []
  const seen = new Set<string>()
  return [...c.recipients, ...users.map(u => u.email as string)].map(s => s.trim()).filter(s => { const k = s.toLowerCase(); return isEmail(s) && !seen.has(k) && !!seen.add(k) })
}

export const archivePath = (uuid: string) => join(DATA_DIR, 'newsletters', `${uuid}.html`)
export const readArchive = (uuid: string) => (/^[a-f0-9]{24}$/.test(uuid) && existsSync(archivePath(uuid)) ? readFileSync(archivePath(uuid), 'utf8') : null)

export async function preview(c: Partial<NewsletterConfig>) {
  const conf = { ...NEWSLETTER_DEFAULTS, ...c }
  const r = await render(await buildIssue(conf), conf)
  return { html: standalone(r), subject: r.subject, size: r.html.length + r.assets.reduce((n, a) => n + a.content.length * 1.37, 0) }
}

const running = new Set<number>()
/** `testTo` sends one copy to one address and leaves the schedule alone. */
export async function send(n: Newsletter, kind: 'scheduled' | 'manual' | 'test', testTo?: string) {
  if (running.has(n.id)) throw new UserError('This newsletter is already being sent', 409)
  running.add(n.id)
  const uuid = randomBytes(12).toString('hex'), ts = now()
  const entry = { uuid, newsletter_id: n.id, ts, subject: '', window_start: 0, window_end: 0, items: 0, recipients: 0, ok: 0, error: null as string | null, kind }
  let mail: ReturnType<typeof mailer> | undefined
  try {
    const to = testTo ? [testTo] : recipients(n.config)
    if (!to.length) throw new UserError('This newsletter has no recipients yet')
    if (testTo && !isEmail(testTo)) throw new UserError('That is not a valid email address')
    mail = mailer()
    const issue = await buildIssue(n.config, ts)
    Object.assign(entry, { window_start: issue.start, window_end: issue.end, items: issue.counts.movies + issue.counts.episodes + issue.counts.albums })
    if (isEmpty(issue) && n.config.skip_empty && kind === 'scheduled') {
      entry.ok = 1; entry.error = 'Nothing new, so nothing was sent'
      log.info(`Newsletter "${n.name}": nothing new, skipped`)
      return { sent: 0, failed: [] as string[], uuid }
    }
    const viewUrl = cfg.newsletter_public && cfg.public_url ? `${cfg.public_url.replace(/\/+$/, '')}/newsletter/${uuid}` : undefined
    const r = await render(issue, n.config, viewUrl)
    entry.subject = (testTo ? '[Test] ' : '') + r.subject
    writeFileSync(archivePath(uuid), standalone(r))
    // One message per person: nobody sees anyone else's address.
    const failed: string[] = []
    let firstError = '', dropped = 0
    for (const [i, addr] of to.entries()) {
      try {
        await mail.send({ to: addr, subject: entry.subject, html: r.html, text: r.text, attachments: r.assets.map(a => ({ ...a, filename: `${a.cid}.${a.contentType.split('/')[1]}` })) })
        entry.recipients++; dropped = 0
      } catch (e: any) {
        failed.push(addr); firstError ||= mailError(e)
        // A server that refuses the login or was never reachable won't do better for the next person. One that
        // hung up halfway gets another chance, until it does so three times in a row.
        if (['ESOCKET', 'ECONNECTION', 'ETIMEDOUT', 'EDNS'].includes(e.code)) dropped++
        if (e.code === 'EAUTH' || (dropped && !entry.recipients) || dropped >= 3) { failed.push(...to.slice(i + 1)); break }
      }
    }
    entry.ok = Number(entry.recipients > 0 && !failed.length)
    if (firstError) entry.error = entry.recipients ? `${failed.length} of ${to.length} failed: ${firstError}` : firstError
    if (!entry.recipients) throw new UserError(firstError || 'Nothing was sent', 502)
    log.info(`Newsletter "${n.name}" sent to ${entry.recipients} of ${to.length}`)
    return { sent: entry.recipients, failed, uuid }
  } catch (e) {
    entry.error ??= mailError(e)
    entry.ok = 0
    log.error(`Newsletter "${n.name}" failed: ${entry.error}`)
    throw e instanceof UserError ? e : new UserError(mailError(e), 502)
  } finally {
    mail?.close()
    running.delete(n.id)
    insert('newsletter_log', entry)
    broadcast('newsletter')
  }
}

const RETRY_MINUTES = [5, 15, 30, 60]
/** Issues that reached nobody, because Plex or the mail server was down at that moment. */
const retries = new Map<number, { run: number; tries: number; at: number }>()
let checking = false

/** Called every 30 seconds. A run missed by up to six hours (container update, reboot) is caught up. */
export async function runDue(at = new Date()) {
  // Sending can take longer than the interval. A second round would work from outdated "last sent" times.
  if (checking) return
  checking = true
  try { for (const { id } of all('SELECT id FROM newsletters WHERE active=1 ORDER BY id')) await runOne(id, at) } finally { checking = false }
}
async function runOne(id: number, at: Date) {
  const row = get('SELECT * FROM newsletters WHERE id=? AND active=1', id)
  if (!row || running.has(id)) return
  const n = hydrate(row), stamp = Math.floor(at.getTime() / 1000)
  let due: Date | null
  try {
    due = parseCron(n.cron).next(new Date(Math.max((n.last_run ?? 0) * 1000, at.getTime() - 6 * 3600_000)))
  } catch (e: any) { log.error(`Newsletter "${n.name}" has a broken schedule: ${e.message}`); return }
  let retry = retries.get(id)
  if (due && due <= at) { retry = undefined; run('UPDATE newsletters SET last_run=? WHERE id=?', stamp, id); n.last_run = stamp }
  else if (!retry || retry.at > stamp) return
  retries.delete(id)
  // Rescheduled or sent some other way in the meantime.
  if (retry && retry.run !== n.last_run) return
  await send(n, 'scheduled').catch(e => {
    const tries = retry?.tries ?? 0, wait = RETRY_MINUTES[tries]
    if (e.status !== 502 || !wait) return
    retries.set(id, { run: n.last_run!, tries: tries + 1, at: stamp + wait * 60 })
    log.info(`Newsletter "${n.name}": next try in ${wait} minutes`)
  })
}

export function pruneArchive() {
  for (const r of all('SELECT id, uuid FROM newsletter_log WHERE ts < ?', now() - 365 * 86400)) { rmSync(archivePath(r.uuid), { force: true }); run('DELETE FROM newsletter_log WHERE id=?', r.id) }
}
