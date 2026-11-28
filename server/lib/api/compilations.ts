// API rules of Compilations: the Compilation object, the checks before an Export, the snapshot it freezes.
import type { H3Error } from 'h3'
import type { Compilation, CompilationSegment, Layout, LibraryHighlight, MediaInfo } from '../../../shared/types/domain'
import { buildChapterList, compilationCanvas, compilationFps, layoutSegments } from '../../../shared/utils/compilation'
import type { CompilationClipRecord, CompilationRecord, NewCompilationClip, Repositories } from '../db'
import { transcriptReady } from './analysis'
import { conflict, unprocessable } from './errors'
import { clock } from './rules'

export const COMPILATION_EMPTY_MESSAGE = '合集裡至少要有一段才能輸出'
export const NOT_SELECTED_MESSAGE = '只有選用的精華片段可以加入合集'
export const ALREADY_IN_COMPILATION_MESSAGE = '這個精華片段已經在合集裡'
export const REORDER_STALE_MESSAGE = '合集的片段已經變了，請重新整理後再排序'

/** The Compilation with its items in order. */
export function compilationWithItems(repos: Repositories, record: CompilationRecord): Compilation {
  return { ...record, items: repos.compilations.listItems(record.id) }
}

export function isActive(clip: Pick<CompilationClipRecord, 'status'>): boolean {
  return clip.status === 'queued' || clip.status === 'running'
}

/** Queued or running compilation clips with a segment from this video (they block a 'full' re-analysis). */
export function activeCompilationClipsWithVideo(repos: Repositories, videoId: string): number {
  return repos.compilationClips.listWithVideo(videoId).filter(isActive).length
}

/** One item of a Compilation as the pre-export check sees it. */
export interface ExportCheck {
  item: LibraryHighlight
  /** The video file is on disk (a local original where it was, or the YouTube download). */
  fileExists: boolean
  /** The video's Transcript can be used (transcriptReady). */
  transcriptReady: boolean
}

function segmentLine(item: Pick<LibraryHighlight, 'videoTitle' | 'start' | 'end'>): string {
  return `・「${item.videoTitle}」${clock(item.start)} – ${clock(item.end)}`
}

/**
 * Why the Compilation cannot be exported now, or null: no items (409); items whose video file is gone
 * (422) and items whose video has no usable Transcript (409), each listed on its own line. `data` holds
 * the Highlight ids of each problem, so the page can mark the items.
 */
export function compilationExportError(checks: readonly ExportCheck[]): H3Error | null {
  if (!checks.length) return conflict(COMPILATION_EMPTY_MESSAGE)
  const missing = checks.filter(c => !c.fileExists).map(c => c.item)
  const notReady = checks.filter(c => !c.transcriptReady).map(c => c.item)
  if (!missing.length && !notReady.length) return null
  const lines: string[] = []
  if (missing.length) lines.push(`有 ${missing.length} 段找不到影片檔：`, ...missing.map(segmentLine))
  if (notReady.length) lines.push(`有 ${notReady.length} 段的影片還沒有可用的逐字稿：`, ...notReady.map(segmentLine))
  const err = (missing.length ? unprocessable : conflict)(lines.join('\n'))
  err.data = { missingFile: missing.map(i => i.id), transcriptNotReady: notReady.map(i => i.id) }
  return err
}

/**
 * The checks of each item, from the videos as they are now and `fileExists` (videoId → file on disk,
 * looked up before; a video missing from it counts as no file).
 */
export function exportChecks(repos: Repositories, items: readonly LibraryHighlight[], fileExists: ReadonlyMap<string, boolean>): ExportCheck[] {
  return items.map((item) => {
    const video = repos.videos.get(item.videoId)
    return { item, fileExists: !!video && (fileExists.get(item.videoId) ?? false), transcriptReady: !!video && transcriptReady(video) }
  })
}

/**
 * The compilation clip an Export freezes: the items as segments (offsets in whole frames at the clip's
 * fps, from each video's MediaInfo), the canvas of the Layout and the chapter list.
 */
export function compilationSnapshot(
  compilationId: string,
  items: readonly LibraryHighlight[],
  mediaOf: (videoId: string) => MediaInfo | null,
  opts: { layout: Layout, burnSubtitles: boolean },
): NewCompilationClip {
  const fps = compilationFps(items.map(item => mediaOf(item.videoId)?.fps ?? 30))
  const sources: Omit<CompilationSegment, 'offset'>[] = items.map(item => ({
    highlightId: item.id,
    videoId: item.videoId,
    videoTitle: item.videoTitle,
    start: item.start,
    end: item.end,
  }))
  const { segments, durationSec } = layoutSegments(sources, fps)
  return {
    compilationId,
    layout: opts.layout,
    burnSubtitles: opts.burnSubtitles,
    ...compilationCanvas(opts.layout),
    fps,
    durationSec,
    segments,
    chapters: buildChapterList(segments),
  }
}
