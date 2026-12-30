/** Standard five-field cron (minute hour day month weekday) in the container's own time zone. */

const NAMES: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 }
const LIMITS: [number, number][] = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]]

function field(src: string, [lo, hi]: [number, number]): Set<number> {
  const out = new Set<number>()
  for (const part of src.toLowerCase().split(',')) {
    const m = /^(\*|\w+)(?:-(\w+))?(?:\/(\d+))?$/.exec(part)
    if (!m) throw new Error(`"${src}" is not a valid cron field`)
    const val = (s: string) => { const n = NAMES[s] ?? Number(s); if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`"${s}" is outside ${lo}-${hi}`); return n }
    const step = m[3] ? Number(m[3]) : 1
    if (step < 1) throw new Error('A step must be at least 1')
    const from = m[1] === '*' ? lo : val(m[1]!), to = m[1] === '*' ? hi : m[2] ? val(m[2]) : m[3] ? hi : from
    if (to < from) throw new Error(`"${part}" runs backwards`)
    for (let i = from; i <= to; i += step) out.add(i)
  }
  return out
}

export interface Cron { matches(d: Date): boolean; next(after?: Date): Date | null }
export function parseCron(expr: string): Cron {
  const f = expr.trim().split(/\s+/)
  if (f.length !== 5) throw new Error('A cron expression needs five fields: minute hour day month weekday')
  const [min, hour, dom, mon, dow] = f.map((x, i) => field(x, LIMITS[i]!)) as [Set<number>, Set<number>, Set<number>, Set<number>, Set<number>]
  if (dow.has(7)) dow.add(0)
  const dayOk = (month: number, date: number, day: number) => {
    if (!mon.has(month + 1)) return false
    const a = dom.has(date), b = dow.has(day)
    // Classic cron rule: when both day fields are restricted, either one may match.
    return !f[2]!.startsWith('*') && !f[4]!.startsWith('*') ? a || b : a && b
  }
  const matches = (d: Date) => min.has(d.getMinutes()) && hour.has(d.getHours()) && dayOk(d.getMonth(), d.getDate(), d.getDay())
  return {
    matches,
    next(after = new Date()) {
      // Walk over what a wall clock shows, kept in a date without daylight saving. Turning that back into a real time
      // moves an hour that is skipped in spring to the next valid minute, and uses a repeated one in autumn only once.
      const d = new Date(Date.UTC(after.getFullYear(), after.getMonth(), after.getDate(), after.getHours(), after.getMinutes() + 1))
      const stop = d.getTime() + 366 * 4 * 86400_000
      while (d.getTime() < stop) {
        if (!dayOk(d.getUTCMonth(), d.getUTCDate(), d.getUTCDay())) { d.setUTCHours(24, 0, 0, 0); continue }
        if (!hour.has(d.getUTCHours())) { d.setUTCHours(d.getUTCHours() + 1, 0, 0, 0); continue }
        if (min.has(d.getUTCMinutes())) {
          const real = new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes())
          if (real > after) return real
        }
        d.setUTCMinutes(d.getUTCMinutes() + 1)
      }
      return null
    },
  }
}
