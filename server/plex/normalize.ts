import { int, type HistoryColumn } from '../db.ts'

export type Decision = 'direct play' | 'copy' | 'transcode'
export type StreamInfo = Partial<Record<HistoryColumn, any>> & {
  session_key: string
  session_id: string
  state: 'playing' | 'paused' | 'buffering'
  view_offset: number
  duration: number
  decision: Decision
  library_name?: string
  summary?: string
  file?: string
  transcode?: { key?: string; progress: number; speed: number; throttled: boolean; protocol?: string }
  device?: string
  public_ip?: string
  audio_title?: string
  video_title?: string
  subtitle_title?: string
}

const str = (v: any) => (v === undefined || v === null || v === '' ? null : String(v))
const tags = (a: any) => (Array.isArray(a) && a.length ? a.map(t => t.tag).join(';') : null)
const flag = (v: any) => Number(v === true || v === 1 || v === '1' || v === 'true')

export function resolution(v: any, height?: any): string | null {
  const r = String(v ?? '').toLowerCase()
  if (r === '4k' || r === 'sd' || r === '8k') return r
  if (/^\d+$/.test(r)) return r
  const h = int(height)
  return !h ? null : h <= 480 ? 'sd' : h <= 576 ? '576' : h <= 720 ? '720' : h <= 1088 ? '1080' : h <= 1440 ? '2k' : '4k'
}

function range(s: any): string | null {
  if (!s) return null
  if (s.DOVIPresent) return 'Dolby Vision'
  if (s.colorTrc === 'smpte2084') return /10\+/.test(s.extendedDisplayTitle ?? s.displayTitle ?? '') ? 'HDR10+' : 'HDR10'
  if (s.colorTrc === 'arib-std-b67') return 'HLG'
  return 'SDR'
}
const pick = (list: any[] | undefined) => list?.find(x => x.selected) ?? list?.[0]
const streamOf = (part: any, type: number) => {
  const all = (part?.Stream ?? []).filter((s: any) => int(s.streamType) === type)
  return type === 3 ? all.find((s: any) => s.selected) : pick(all)
}

/** Metadata columns, shared by live sessions and library items. */
export function metaColumns(m: any) {
  const credits = (m.Marker ?? []).find((x: any) => x.type === 'credits')
  return {
    rating_key: int(m.ratingKey) || null, parent_rating_key: int(m.parentRatingKey) || null, grandparent_rating_key: int(m.grandparentRatingKey) || null,
    guid: str(m.guid), media_type: String(m.type ?? 'clip'), section_id: int(m.librarySectionID) || null,
    title: str(m.title), parent_title: str(m.parentTitle), grandparent_title: str(m.grandparentTitle), original_title: str(m.originalTitle),
    full_title: m.grandparentTitle ? `${m.grandparentTitle} - ${m.title}` : str(m.title),
    media_index: m.index === undefined ? null : int(m.index), parent_media_index: m.parentIndex === undefined ? null : int(m.parentIndex),
    year: int(m.year) || null, originally_available_at: str(m.originallyAvailableAt),
    thumb: str(m.thumb), parent_thumb: str(m.parentThumb), grandparent_thumb: str(m.grandparentThumb), art: str(m.art ?? m.grandparentArt),
    content_rating: str(m.contentRating), genres: tags(m.Genre), directors: tags(m.Director), actors: tags(m.Role?.slice?.(0, 12)), studio: str(m.studio),
    duration: int(m.duration), credits_offset: credits ? int(credits.startTimeOffset) : null,
  }
}

/**
 * Merge a /status/sessions entry (which describes what is being *delivered*)
 * with the library metadata of the item (which describes the *source* file).
 */
export function normalizeSession(s: any, source?: any): StreamInfo {
  const base = metaColumns({ ...source, ...s, Genre: source?.Genre ?? s.Genre, Director: source?.Director ?? s.Director, Role: source?.Role ?? s.Role, Marker: source?.Marker })
  const outMedia = pick(s.Media) ?? {}
  const outPart = pick(outMedia.Part) ?? {}
  const inMedia = source?.Media?.find((m: any) => String(m.id) === String(outMedia.id)) ?? pick(source?.Media) ?? outMedia
  const inPart = inMedia.Part?.find((p: any) => String(p.id) === String(outPart.id)) ?? pick(inMedia.Part) ?? outPart
  const inV = streamOf(inPart, 1) ?? {}, outV = streamOf(outPart, 1) ?? {}
  const outA = streamOf(outPart, 2) ?? {}
  const inA = inPart.Stream?.find((x: any) => int(x.streamType) === 2 && String(x.id) === String(outA.id)) ?? streamOf(inPart, 2) ?? {}
  const sub = streamOf(outPart, 3) ?? {}
  const t = s.TranscodeSession
  const vd: Decision | null = base.media_type === 'track' ? null : (t?.videoDecision ?? outV.decision ?? 'direct play') === 'directplay' ? 'direct play' : (t?.videoDecision ?? outV.decision ?? 'direct play')
  const ad: Decision = t?.audioDecision ?? outA.decision ?? 'direct play'
  const decision: Decision = vd === 'transcode' || ad === 'transcode' ? 'transcode' : t && (vd === 'copy' || ad === 'copy') ? 'copy' : 'direct play'
  const live = flag(s.live)
  const p = s.Player ?? {}
  const video = base.media_type !== 'track'
  const streamBitrate = int(outMedia.bitrate) || int(s.Session?.bandwidth)
  return {
    ...base,
    duration: int(s.duration) || int(source?.duration) || int(outMedia.duration),
    session_key: String(s.sessionKey), session_id: String(s.Session?.id ?? s.sessionKey),
    state: p.state === 'paused' || p.state === 'buffering' ? p.state : 'playing',
    view_offset: int(s.viewOffset), live, library_name: s.librarySectionTitle ?? source?.librarySectionTitle, summary: s.summary ?? source?.summary,
    user_id: int(s.User?.id), user: str(s.User?.title) ?? 'Local', ip: str(p.remotePublicAddress && !flag(p.local) ? p.remotePublicAddress : p.address), public_ip: p.remotePublicAddress,
    location: str(s.Session?.location) ?? (flag(p.local) ? 'lan' : 'wan'), secure: flag(p.secure), relayed: flag(p.relayed), bandwidth: int(s.Session?.bandwidth),
    player: str(p.title) ?? str(p.product), product: str(p.product), product_version: str(p.version), platform: str(p.platform), platform_version: str(p.platformVersion),
    machine_id: str(p.machineIdentifier), device: p.device ?? p.model,
    decision, video_decision: vd, audio_decision: ad, subtitle_decision: str(t?.subtitleDecision ?? sub.decision),
    quality_profile: decision === 'direct play' ? 'Original' : streamBitrate ? `${(streamBitrate / 1000).toFixed(1)} Mbps` : null,
    container: str(inMedia.container), bitrate: int(inMedia.bitrate) || null,
    video_codec: video ? str(inV.codec ?? inMedia.videoCodec) : null, video_resolution: video ? resolution(inMedia.videoResolution, inMedia.height ?? inV.height) : null, video_range: video ? range(inV.codec ? inV : outV) : null,
    audio_codec: str(inA.codec ?? inMedia.audioCodec), audio_channels: int(inA.channels ?? inMedia.audioChannels) || null,
    stream_container: str(t?.container ?? outMedia.container ?? inMedia.container), stream_bitrate: streamBitrate || null,
    stream_video_codec: video ? str(t?.videoCodec ?? outV.codec ?? outMedia.videoCodec) : null,
    stream_video_resolution: video ? resolution(outMedia.videoResolution, t?.height ?? outMedia.height) : null, stream_video_range: video ? (vd === 'transcode' ? range(outV.colorTrc || outV.DOVIPresent ? outV : { colorTrc: 'bt709' }) : range(inV.codec ? inV : outV)) : null,
    stream_audio_codec: str(t?.audioCodec ?? outA.codec ?? outMedia.audioCodec), stream_audio_channels: int(t?.audioChannels ?? outA.channels ?? outMedia.audioChannels) || null,
    subtitle_codec: str(sub.codec), subtitle_language: str(sub.language),
    // These hold the name of the hardware API (e.g. "vaapi") rather than a boolean.
    hw_decode: Number(!!t?.transcodeHwDecoding && t.transcodeHwDecoding !== '0'), hw_encode: Number(!!t?.transcodeHwEncoding && t.transcodeHwEncoding !== '0'),
    file: inPart.file,
    audio_title: inA.displayTitle, video_title: inV.displayTitle, subtitle_title: sub.displayTitle,
    transcode: t ? { key: t.key, progress: Number(t.progress) || 0, speed: Number(t.speed) || 0, throttled: flag(t.throttled) === 1, protocol: t.protocol } : undefined,
  }
}
