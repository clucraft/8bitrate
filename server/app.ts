import { existsSync, readFileSync } from 'node:fs'
import { extname, join, normalize, sep } from 'node:path'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { ROOT } from './env.ts'
import { server } from './monitor.ts'
import { appIcon } from './png.ts'
import { apiRoutes } from './routes/api.ts'
import { compatRoutes } from './routes/compat.ts'

const DIST = join(ROOT, 'dist')
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' }

export function createApp() {
  const app = new Hono()
  app.use('*', async (c, next) => {
    await next()
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Referrer-Policy', 'same-origin')
    if (!c.res.headers.has('Content-Security-Policy')) c.header('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-src 'self' data: blob:; frame-ancestors 'self'; base-uri 'none'; form-action 'self'")
  })
  const limit = (maxSize: number) => bodyLimit({ maxSize, onError: (c: Context) => c.json({ error: 'That is too large' }, 413) })
  const normal = limit(1024 ** 2), upload = limit(8 * 1024 ** 3)
  app.use('*', (c, next) => (c.req.path === '/api/import/upload' ? upload : normal)(c, next))
  app.get('/healthz', c => c.json({ ok: true, plex: server.up }))
  const icons = new Map<number, Buffer>()
  app.get('/:icon{icon-[0-9]+\\.png}', c => {
    const scale = ({ 32: 2, 192: 12, 512: 32 } as Record<string, number>)[c.req.param('icon').replace(/\D/g, '')]
    if (!scale) return c.notFound()
    if (!icons.has(scale)) icons.set(scale, appIcon(scale))
    return new Response(new Uint8Array(icons.get(scale)!), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' } })
  })
  // The Tautulli-style API has its own key check and must be matched before the cookie-guarded one.
  compatRoutes(app)
  apiRoutes(app)
  // Tautulli's own page addresses, for links in request apps and old newsletters.
  for (const [path, key, to] of [['/info', 'rating_key', 'item'], ['/user', 'user_id', 'users'], ['/library', 'section_id', 'libraries']] as const)
    app.get(path, c => { const id = c.req.query(key) ?? ''; return c.redirect(/^\d+$/.test(id) ? `/${to}/${id}` : '/') })
  app.get('*', c => {
    let p = normalize(join(DIST, decodeURIComponent(c.req.path)))
    if (!(p + sep).startsWith(DIST + sep)) return c.notFound()
    const asset = extname(p) !== ''
    if (!asset) p = join(DIST, 'index.html')
    if (!existsSync(p)) return asset ? c.notFound() : c.text('The web interface has not been built. Run "npm run build".', 500)
    return new Response(new Uint8Array(readFileSync(p)), { headers: { 'Content-Type': TYPES[extname(p)] ?? 'application/octet-stream', 'Cache-Control': p.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache' } })
  })
  return app
}
