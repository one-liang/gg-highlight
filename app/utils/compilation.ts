// Compilation page logic: picker filters, ordering, chapter hints, export problems, sequence playback. Pure.
import type { CompilationClip, CompilationOrder, Layout, LibraryHighlight, SourceKind } from '../../shared/types/domain'
import { chapterProblems } from '../../shared/utils/compilation'

export const compilationOrderLabels: Record<CompilationOrder, string> = {
  chronological: '依時間排序',
  manual: '手動排序',
}

export const compilationOrderHints: Record<CompilationOrder, string> = {
  chronological: '依影片日期、再依片段起點排列；新加入的片段會自動插到該在的位置。拖曳任一段就會改成手動排序。',
  manual: '照你拖曳的順序排列；新加入的片段會放在最後面。',
}

/** What each Layout makes of a Compilation (原比例 differs from a single Clip: always 1920×1080). */
export const compilationLayoutDescriptions: Record<Layout, string> = {
  'blurred-background': '直式 1080×1920，每段畫面完整置中，上下用放大模糊的同一畫面補滿。',
  'center-crop': '直式 1080×1920，每段從畫面中央裁出直式，左右兩側會被裁掉。',
  'original': '橫式 1920×1080；不是 16:9 的片段會補上黑邊。',
}

/** Sum of the Highlight lengths, seconds. */
export function totalDuration(items: ReadonlyArray<Pick<LibraryHighlight, 'start' | 'end'>>): number {
  return items.reduce((sum, item) => sum + Math.max(0, item.end - item.start), 0)
}

/** The Video Date as YYYY-MM-DD, by the same rule as formatVideoDate (YouTube in UTC, files in local time). */
export function videoDateKey(videoDate: string, sourceKind: SourceKind): string {
  const d = new Date(videoDate)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return sourceKind === 'youtube'
    ? `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
    : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export interface PickerFilters {
  /** A video id, or null for every video. */
  videoId: string | null
  /** Minimum Highlight Score 0–1, or null for any (manual Highlights have no score and only show with null). */
  minScore: number | null
  /** Inclusive YYYY-MM-DD bounds of the Video Date, or '' for none. */
  dateFrom: string
  dateTo: string
}

export const EMPTY_PICKER_FILTERS: PickerFilters = { videoId: null, minScore: null, dateFrom: '', dateTo: '' }

export const SCORE_FILTERS: ReadonlyArray<{ label: string, value: number | null }> = [
  { label: '不限分數', value: null },
  { label: '80 分以上', value: 0.8 },
  { label: '60 分以上', value: 0.6 },
  { label: '40 分以上', value: 0.4 },
]

export function filterPicker<T extends Pick<LibraryHighlight, 'videoId' | 'score' | 'videoDate' | 'sourceKind'>>(list: readonly T[], filters: PickerFilters): T[] {
  return list.filter((h) => {
    if (filters.videoId && h.videoId !== filters.videoId) return false
    if (filters.minScore !== null && (h.score === null || h.score < filters.minScore - 1e-9)) return false
    if (filters.dateFrom || filters.dateTo) {
      const key = videoDateKey(h.videoDate, h.sourceKind)
      if (filters.dateFrom && key < filters.dateFrom) return false
      if (filters.dateTo && key > filters.dateTo) return false
    }
    return true
  })
}

export function hasActiveFilters(filters: PickerFilters): boolean {
  return filters.videoId !== null || filters.minScore !== null || filters.dateFrom !== '' || filters.dateTo !== ''
}

/** One option per video in the picker list, in list order (newest Video Date first). */
export function pickerVideoOptions(list: ReadonlyArray<Pick<LibraryHighlight, 'videoId' | 'videoTitle'>>): Array<{ label: string, value: string }> {
  const seen = new Map<string, string>()
  for (const h of list) if (!seen.has(h.videoId)) seen.set(h.videoId, h.videoTitle)
  return [...seen].map(([value, label]) => ({ label, value }))
}

/** The list with the item at `from` moved to `to` (both clamped); the same array when nothing moves. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= list.length) return [...list]
  const target = Math.max(0, Math.min(list.length - 1, to))
  if (target === from) return [...list]
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(target, 0, item!)
  return next
}

/** Chapter lengths of an exported clip (each segment up to the next one, the last up to the end). */
export function clipChapterDurations(clip: Pick<CompilationClip, 'segments' | 'durationSec'>): number[] {
  return clip.segments.map((s, i) => (clip.segments[i + 1]?.offset ?? clip.durationSec) - s.offset)
}

/** Why YouTube would not show the clip's chapters; empty when it would. */
export function clipChapterProblems(clip: Pick<CompilationClip, 'segments' | 'durationSec'>): string[] {
  return chapterProblems(clipChapterDurations(clip))
}

/** Why YouTube would not show chapters for these items if exported now. */
export function itemChapterProblems(items: ReadonlyArray<Pick<LibraryHighlight, 'start' | 'end'>>): string[] {
  return chapterProblems(items.map(i => i.end - i.start))
}

export interface ExportProblems {
  missingFile: string[]
  transcriptNotReady: string[]
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

/** Highlight ids the server listed in a refused compilation Export (POST …/clips 409 / 422), or null. */
export function exportProblemIds(err: unknown): ExportProblems | null {
  const body = (err as { data?: { data?: unknown } } | null)?.data
  const data = body && typeof body === 'object' ? (body as { data?: unknown }).data : undefined
  if (!data || typeof data !== 'object') return null
  const d = data as Record<string, unknown>
  const problems = { missingFile: stringList(d.missingFile), transcriptNotReady: stringList(d.transcriptNotReady) }
  return problems.missingFile.length || problems.transcriptNotReady.length ? problems : null
}

/** Where sequence playback goes after item `index` ends: the next index, or null when it was the last. */
export function nextSequenceIndex(length: number, index: number): number | null {
  return index + 1 < length ? index + 1 : null
}
