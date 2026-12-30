import { createTransport } from 'nodemailer'
import { cfg, UserError, type Smtp } from './core.ts'

export interface Mail { to: string; subject: string; html?: string; text: string; attachments?: { filename: string; cid: string; content: Buffer; contentType: string }[] }

export function mailer(smtp: Smtp = cfg.smtp) {
  if (!smtp.host || !smtp.from) throw new UserError('Email is not set up yet. Add your mail server and a "from" address in Settings → Email.')
  const t = createTransport({
    host: smtp.host, port: smtp.port, secure: smtp.security === 'ssl', requireTLS: smtp.security === 'starttls', ignoreTLS: smtp.security === 'none',
    auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined, pool: true, maxConnections: 2,
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 60_000,
  } as any)
  return {
    send: (m: Mail) => t.sendMail({
      from: { name: smtp.from_name || cfg.plex_name || '8-Bitrate', address: smtp.from }, to: m.to, replyTo: smtp.reply_to || undefined, subject: m.subject, text: m.text, html: m.html,
      attachments: m.attachments?.map(a => ({ ...a, contentDisposition: 'inline' as const })),
      disableFileAccess: true, disableUrlAccess: true,
    }),
    close: () => t.close(),
  }
}

export function mailError(e: any): string {
  const m = String(e?.message ?? e)
  if (e instanceof UserError) return m
  if (e?.code === 'EAUTH') return `The mail server refused the login. Gmail and most others need an app password here, not your normal one. (${m})`
  if (/wrong version number|ssl3_get_record/i.test(m)) return 'Encryption does not match the port. Port 465 goes with SSL, port 587 with STARTTLS.'
  if (e?.code === 'ESOCKET' || e?.code === 'ECONNECTION' || e?.code === 'ETIMEDOUT' || e?.code === 'EDNS') return `Could not connect to the mail server: ${m}`
  return m
}
