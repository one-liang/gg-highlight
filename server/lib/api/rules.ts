// Business rules of the API: Highlight ranges, Watch Folder settings, titles and download names.
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Layout, SourceKind } from '../../../shared/types/domain'
import { pathKey } from '../library'
import { badRequest, unprocessable } from './errors'

export const MIN_HIGHLIGHT_SECONDS = 0.5

/** Texts for a video whose file is gone: a local original, or a YouTube download (design.md「YouTube」→「其他」). */
export const MISSING_FILE_MESSAGES = {
  export: { local: '找不到原始影片檔，無法輸出剪輯', youtube: '找不到下載的影片檔，無法輸出剪輯' },
  media: { local: '找不到原始影片檔，可能已被移動或刪除', youtube: '找不到下載的影片檔，可能已被刪除' },
} as const

/** The 422 of an Export (or the 404 of the media route) when the video's file is not on disk. */
export function missingFileMessage(video: { sourceKind: SourceKind }, action: keyof typeof MISSING_FILE_MESSAGES): string {
  return MISSING_FILE_MESSAGES[action][video.sourceKind === 'youtube' ? 'youtube' : 'local']
}

// Times from the UI come from a <video> element and text inputs; allow a millisecond of slack.
const EPS = 0.001
/**
 * The UI shows the video length rounded (to 0.1 s, or to whole seconds), up to 0.5 s above the real
 * length; an end up to that far past the video is accepted and clamped to the length.
 */
export const END_SLACK_SECONDS = 0.5

const round3 = (x: number) => Math.round(x * 1000) / 1000

/** m:ss for messages, e.g. 75.4 → "1:15". */
export function clock(sec: number): string {
  const total = Math.max(0, Math.floor(sec))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/**
 * 0 <= start < end <= duration and at least 0.5 s long; returns the range rounded to ms, with an end
 * up to END_SLACK_SECONDS past the video clamped to its length. Throws 422.
 */
export function checkHighlightRange(start: number, end: number, durationSec: number): { start: number, end: number } {
  if (start < 0) throw unprocessable('起點不能小於 0')
  if (end <= start) throw unprocessable('終點必須晚於起點')
  if (end > durationSec + END_SLACK_SECONDS) throw unprocessable(`終點不能超過影片長度（${clock(durationSec)}）`)
  if (start >= durationSec) throw unprocessable(`起點必須在影片長度（${clock(durationSec)}）之內`)
  const range = { start: round3(start), end: round3(Math.min(end, durationSec)) }
  if (range.end - range.start < MIN_HIGHLIGHT_SECONDS - EPS) throw unprocessable(`精華片段至少要 ${MIN_HIGHLIGHT_SECONDS} 秒`)
  return range
}

/** Title of a new Source Video: the file name without its extension. */
export function titleFromFileName(fileName: string): string {
  const base = path.basename(fileName.replace(/\\/g, '/'))
  const title = path.parse(base).name.trim()
  return title || base || '未命名影片'
}

/**
 * Validates and normalises the Watch Folders: each must be an existing absolute directory
 * (a 400 names the bad one); blanks are dropped and duplicates removed (case-insensitive on Windows).
 */
export async function normalizeWatchFolders(input: string[]): Promise<string[]> {
  const result: string[] = []
  const seen = new Set<string>()
  for (const raw of input) {
    let folder = raw.trim()
    if (folder.length >= 2 && /^(["']).*\1$/.test(folder)) folder = folder.slice(1, -1).trim()
    if (!folder) continue
    if (!path.isAbsolute(folder)) throw badRequest(`「${folder}」不是完整的資料夾路徑`)
    const resolved = path.resolve(folder)
    let isDir = false
    try {
      isDir = (await fs.stat(resolved)).isDirectory()
    }
    catch {
      throw badRequest(`找不到資料夾「${folder}」`)
    }
    if (!isDir) throw badRequest(`「${folder}」不是資料夾`)
    const key = pathKey(resolved)
    if (seen.has(key)) continue
    seen.add(key)
    result.push(resolved)
  }
  return result
}

export const LAYOUT_LABELS: Record<Layout, string> = {
  'blurred-background': '模糊背景',
  'center-crop': '置中裁切',
  'original': '原比例',
}

/** Characters Windows does not allow in file names, plus control characters. */
const UNSAFE_FILE_CHARS = /[<>:"/\\|?*\p{Cc}]/gu

export function safeFileNamePart(text: string, fallback = '剪輯'): string {
  const cleaned = text.replace(UNSAFE_FILE_CHARS, '_').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '')
  return cleaned || fallback
}

/** Download name of a compilation clip: 「合集名稱_版型.mp4」／「合集名稱_版型.srt」. */
export function compilationDownloadName(name: string, layout: Layout, ext: '.mp4' | '.srt'): string {
  return `${safeFileNamePart(name, '合集')}_${LAYOUT_LABELS[layout]}${ext}`
}

/** Download name of a compilation clip's chapter list: 「合集名稱_章節.txt」. */
export function chaptersDownloadName(name: string): string {
  return `${safeFileNamePart(name, '合集')}_章節.txt`
}

/** Clip start for file names: m-ss (minutes may exceed 59), e.g. 75.4 → "1-15". */
export function fileNameClock(sec: number): string {
  return clock(sec).replace(':', '-')
}

/** Download name 「影片標題_起點_版型.ext」, e.g. 我的直播_1-15_模糊背景.mp4. */
export function clipDownloadName(title: string, start: number, layout: Layout, ext: '.mp4' | '.srt'): string {
  return `${safeFileNamePart(title)}_${fileNameClock(start)}_${LAYOUT_LABELS[layout]}${ext}`
}
