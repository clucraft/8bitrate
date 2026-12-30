import { PAL } from '../../shared/pixels.ts'
import { image, imageType } from '../images.ts'
import { emailBanner, emailIcon } from '../png.ts'
import { fill, isEmpty, shortDate, summaryLine, type Entry, type Issue, type NewsletterConfig } from './build.ts'

export interface Asset { cid: string; content: Buffer; contentType: string }
export interface Rendered { html: string; text: string; subject: string; assets: Asset[] }

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, s.lastIndexOf(' ', n) > n / 2 ? s.lastIndexOf(' ', n) : n).trimEnd() + '…' : s)
const FONT = "font-family:'Courier New',Courier,monospace;"
/** Posters beyond this are listed without a picture, so a huge import still makes a mail that gets delivered. */
const MAX_POSTERS = 48
const MAX_FULL = 30

/**
 * Email clients are stuck in 2003: tables, inline styles, no web fonts, no SVG.
 * Pixel art is shipped as attached PNGs so it shows without a "load remote images" click.
 */
export async function render(issue: Issue, c: NewsletterConfig, viewUrl?: string): Promise<Rendered> {
  const assets: Asset[] = []
  const add = (cid: string, content: Buffer) => { if (!assets.some(a => a.cid === cid)) assets.push({ cid, content, contentType: imageType(content) }); return `cid:${cid}` }
  add('banner', emailBanner(issue.server, Math.floor(issue.end / 86400)))

  const wanted = [...issue.movies.slice(0, MAX_FULL), ...issue.shows.slice(0, MAX_FULL), ...issue.albums.slice(0, MAX_FULL)].slice(0, MAX_POSTERS)
  const albums = new Set(issue.albums)
  for (let i = 0; i < wanted.length; i += 8) await Promise.all(wanted.slice(i, i + 8).map(async e => {
    const b = e.thumb ? await image(e.thumb, 184, albums.has(e) ? 184 : 276) : null
    if (b) add(`p${e.rating_key}`, b)
  }))
  const hasPoster = new Set(assets.map(a => a.cid))

  const spacer = (h: number) => `<tr><td height="${h}" style="height:${h}px;line-height:${h}px;font-size:1px;">&nbsp;</td></tr>`
  const heading = (icon: string, title: string, note: string) => `
    <tr><td style="padding:0 24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
      <td width="36" style="padding:0 12px 10px 0;border-bottom:4px solid ${PAL.line};"><img src="${add(`i-${icon}`, emailIcon(icon))}" width="24" height="24" alt="" style="display:block;"></td>
      <td style="padding:0 0 10px;border-bottom:4px solid ${PAL.line};${FONT}font-size:20px;font-weight:bold;color:${PAL.cream};">${esc(title)}</td>
      <td align="right" style="padding:0 0 10px;border-bottom:4px solid ${PAL.line};${FONT}font-size:13px;color:${PAL.haze};">${esc(note)}</td>
    </tr></table></td></tr>${spacer(16)}`
  const card = (e: Entry, square = false) => `
    <tr><td style="padding:0 24px 16px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAL.wall}" style="background:${PAL.wall};border:3px solid ${PAL.line};"><tr>
      ${hasPoster.has(`p${e.rating_key}`) ? `<td width="92" valign="top" style="padding:12px 0 12px 12px;"><a href="${esc(e.url)}"><img src="cid:p${e.rating_key}" width="92" height="${square ? 92 : 138}" alt="${esc(e.title)}" style="display:block;border:0;"></a></td>` : ''}
      <td valign="top" style="padding:12px 14px;${FONT}">
        <a href="${esc(e.url)}" style="color:${PAL.cream};font-size:17px;line-height:22px;font-weight:bold;text-decoration:none;">${esc(e.title)}</a>
        ${e.sub ? `<div style="color:${PAL.lamp};font-size:14px;line-height:20px;font-weight:bold;">${esc(e.sub)}${e.detail ? ` <span style="color:${PAL.cream};font-weight:normal;">${esc(e.detail)}</span>` : ''}</div>` : ''}
        <div style="color:${PAL.haze};font-size:13px;line-height:19px;">${e.meta.map(esc).join(' &middot; ')}</div>
        ${c.show_summaries && e.summary ? `<div style="color:#c9cbdc;font-size:13px;line-height:19px;padding-top:7px;">${esc(clip(e.summary, 230))}</div>` : ''}
      </td></tr></table></td></tr>`
  const section = (icon: string, title: string, note: string, list: Entry[], square = false) => !list.length ? '' :
    heading(icon, title, note) + list.slice(0, MAX_FULL).map(e => card(e, square)).join('') +
    (list.length > MAX_FULL ? `<tr><td style="padding:0 24px 16px;${FONT}font-size:13px;line-height:20px;color:${PAL.haze};">Also new: ${list.slice(MAX_FULL).map(e => `<a href="${esc(e.url)}" style="color:${PAL.cream};">${esc(e.title)}</a>`).join(', ')}</td></tr>` : '') + spacer(14)

  const n = issue.counts
  const stat = (v: string | number, l: string) => `<td align="center" width="25%" style="padding:12px 4px;${FONT}"><div style="font-size:24px;line-height:28px;font-weight:bold;color:${PAL.lamp};">${esc(v)}</div><div style="font-size:12px;line-height:16px;color:${PAL.haze};">${esc(l)}</div></td>`
  const max = Math.max(1, ...issue.top.map(t => t.plays))
  const top = issue.top.length ? heading('trophy', 'High scores', 'most played') + `<tr><td style="padding:0 24px 8px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${issue.top.map((t, i) => `
      <tr><td width="28" style="${FONT}font-size:14px;color:${PAL.haze};padding:5px 0;">${i + 1}.</td><td style="${FONT}font-size:14px;color:${PAL.cream};padding:5px 8px 5px 0;">${esc(t.title)}</td>
      <td width="120" style="padding:5px 0;"><table role="presentation" width="${Math.max(6, Math.round((t.plays / max) * 100))}%" cellpadding="0" cellspacing="0" border="0"><tr><td height="12" bgcolor="${PAL.gold}" style="height:12px;line-height:12px;font-size:1px;background:${PAL.gold};">&nbsp;</td></tr></table></td>
      <td width="70" align="right" style="${FONT}font-size:13px;color:${PAL.haze};">${t.plays} play${t.plays === 1 ? '' : 's'}</td></tr>`).join('')}</table></td></tr>${spacer(14)}` : ''
  const stats = issue.stats ? `<tr><td style="padding:0 24px 20px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:3px solid ${PAL.line};"><tr>${stat(issue.stats.plays, 'plays')}${stat(issue.stats.hours, 'hours')}${stat(issue.stats.viewers, issue.stats.viewers === 1 ? 'viewer' : 'viewers')}${stat(issue.stats.busiest.slice(0, 3), 'busiest day')}</tr></table></td></tr>` : ''

  const subject = fill(c.subject, issue)
  const dates = `${shortDate(issue.start)} to ${shortDate(issue.end, true)}`
  const intro = c.intro ? `<tr><td style="padding:0 24px 20px;${FONT}font-size:15px;line-height:23px;color:${PAL.cream};">${esc(fill(c.intro, issue)).replace(/\n/g, '<br>')}</td></tr>` : ''
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${PAL.ink};" bgcolor="${PAL.ink}">
<div style="display:none;max-height:0;overflow:hidden;">${esc(summaryLine(issue))}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAL.ink}" style="background:${PAL.ink};"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">
  <tr><td><img src="cid:banner" width="600" alt="${esc(issue.server)}" style="display:block;width:100%;height:auto;border:0;"></td></tr>
  ${spacer(22)}
  <tr><td style="padding:0 24px 4px;${FONT}font-size:24px;line-height:30px;font-weight:bold;color:${PAL.cream};">${esc(isEmpty(issue) ? 'A quiet week' : 'New on the shelf')}</td></tr>
  <tr><td style="padding:0 24px 20px;${FONT}font-size:14px;line-height:20px;color:${PAL.haze};">${esc(dates)} &middot; ${esc(summaryLine(issue))}</td></tr>
  ${intro}
  ${section('film', 'Movies', `${n.movies} new`, issue.movies)}
  ${section('tv', 'TV shows', `${n.episodes} episode${n.episodes === 1 ? '' : 's'}`, issue.shows)}
  ${section('music', 'Music', `${n.albums} album${n.albums === 1 ? '' : 's'}`, issue.albums, true)}
  ${top}${stats}
  <tr><td align="center" style="padding:8px 24px 32px;${FONT}font-size:12px;line-height:18px;color:${PAL.haze};">Sent by ${esc(issue.server)}, because you have access to its library.<br>To stop these, reply and ask.${viewUrl ? `<br><a href="${esc(viewUrl)}" style="color:${PAL.lamp};">Open in a browser</a>` : ''}</td></tr>
</table></td></tr></table></body></html>`

  const lines = (title: string, list: Entry[]) => (list.length ? [`\n${title.toUpperCase()}`, ...list.map(e => `- ${e.title}${e.sub ? ` (${e.sub})` : ''}${e.meta[0] ? `, ${e.meta[0]}` : ''}`)] : [])
  const text = [`${issue.server}, ${dates}`, summaryLine(issue), ...(c.intro ? ['', fill(c.intro, issue)] : []), ...lines('Movies', issue.movies), ...lines('TV shows', issue.shows), ...lines('Music', issue.albums),
    ...(issue.top.length ? ['\nHIGH SCORES', ...issue.top.map((t, i) => `${i + 1}. ${t.title}, ${t.plays} plays`)] : []), ...(viewUrl ? [`\n${viewUrl}`] : [])].join('\n')
  return { html, text, subject, assets }
}

/** Swap attachments for data URIs, giving one self-contained page for previews and the archive. */
export function standalone(r: Rendered) {
  const data = new Map(r.assets.map(a => [a.cid, `data:${a.contentType};base64,${a.content.toString('base64')}`]))
  return r.html.replace(/src="cid:([\w-]+)"/g, (m, id) => (data.has(id) ? `src="${data.get(id)}"` : m))
}
