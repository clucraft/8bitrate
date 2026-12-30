import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { cfg, setSettings, UserError } from './core.ts'
import { get, insert, now, run } from './db.ts'

const kdf = promisify(scrypt) as (p: string, s: Buffer, n: number) => Promise<Buffer>
const TTL = 60 * 86400

export async function hashPassword(pw: string) {
  const salt = randomBytes(16)
  return `scrypt$${salt.toString('hex')}$${(await kdf(pw, salt, 32)).toString('hex')}`
}
export async function checkPassword(pw: string, stored: string) {
  const [, salt, hash] = stored.split('$')
  if (!salt || !hash) return false
  return timingSafeEqual(await kdf(pw, Buffer.from(salt, 'hex'), 32), Buffer.from(hash, 'hex'))
}
export function safeEqual(a: string, b: string) {
  const h = (s: string) => createHash('sha256').update(s).digest()
  return !!a && !!b && timingSafeEqual(h(a), h(b))
}

const digest = (t: string) => createHash('sha256').update(t).digest('hex')
export function openSession(agent: string) {
  const token = randomBytes(32).toString('base64url')
  insert('auth_sessions', { token_hash: digest(token), created: now(), seen: now(), agent: agent.slice(0, 200) })
  return token
}
export function validSession(token?: string) {
  if (!token) return false
  const h = digest(token), s = get('SELECT seen FROM auth_sessions WHERE token_hash=?', h)
  if (!s || now() - s.seen > TTL) return false
  if (now() - s.seen > 3600) run('UPDATE auth_sessions SET seen=? WHERE token_hash=?', now(), h)
  return true
}
export const closeSession = (token?: string) => { if (token) run('DELETE FROM auth_sessions WHERE token_hash=?', digest(token)) }
export const pruneSessions = () => run('DELETE FROM auth_sessions WHERE seen < ?', now() - TTL)

const fails = new Map<string, { n: number; until: number }>()
export async function login(user: string, pw: string, ip: string) {
  const f = fails.get(ip)
  if (f && f.n >= 8 && f.until > now()) throw new UserError(`Too many attempts. Try again in ${Math.ceil((f.until - now()) / 60)} minutes.`, 429)
  // Counted before the slow part, so guesses sent at the same time can't all slip through.
  if (fails.size > 5000) fails.clear()
  fails.set(ip, { n: (f && f.until > now() ? f.n : 0) + 1, until: now() + 900 })
  // Always run the hash, so a wrong user name takes as long as a wrong password.
  const ok = await checkPassword(pw, cfg.admin_hash || `scrypt$${'00'.repeat(16)}$${'00'.repeat(32)}`)
  if (!cfg.admin_hash || !ok || !safeEqual(user.toLowerCase(), cfg.admin_user.toLowerCase())) throw new UserError('Wrong name or password', 401)
  fails.delete(ip)
}

export async function setAdmin(user: string, pw: string, first = false) {
  if (!user.trim()) throw new UserError('Pick a user name')
  if (pw.length < 8) throw new UserError('The password needs at least 8 characters')
  const admin_hash = await hashPassword(pw)
  if (first && cfg.admin_hash) throw new UserError('An account already exists', 409)
  setSettings({ admin_user: user.trim(), admin_hash })
  run('DELETE FROM auth_sessions')
}
