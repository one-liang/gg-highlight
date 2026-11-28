// Compilation rules shared by the server (Export, chapter list) and the UI (defaults, hints). Pure.
import { type CompilationSegment, type Layout, MAX_SHORTS_SECONDS } from '../types/domain'

/** Canvas of the vertical Layouts (same as a single Clip). */
export const COMPILATION_VERTICAL_CANVAS = { width: 1080, height: 1920 } as const
/** 原比例 in a Compilation is always 1920×1080; other aspect ratios get black bars. */
export const COMPILATION_LANDSCAPE_CANVAS = { width: 1920, height: 1080 } as const

export function compilationCanvas(layout: Layout): { width: number, height: number } {
  return layout === 'original' ? { ...COMPILATION_LANDSCAPE_CANVAS } : { ...COMPILATION_VERTICAL_CANVAS }
}

/** Frame rate of a compilation clip: 60 when any source is faster than 30 fps, else 30. */
export function compilationFps(sourceFps: readonly number[]): 30 | 60 {
  return sourceFps.some(fps => Number.isFinite(fps) && fps > 30) ? 60 : 30
}

/** Frames a segment of [start, end] takes at fps (at least one). */
function segmentFrames(start: number, end: number, fps: number): number {
  return Math.max(1, Math.round((end - start) * fps))
}

/** A segment's length in the clip: the Highlight length rounded to whole frames, so every join lands on a frame. */
export function segmentDuration(start: number, end: number, fps: number): number {
  return segmentFrames(start, end, fps) / fps
}

export type SegmentSource = Omit<CompilationSegment, 'offset'>

/** Segments with their offsets in the clip (whole frames at fps), and the clip length. */
export function layoutSegments(sources: readonly SegmentSource[], fps: number): { segments: CompilationSegment[], durationSec: number } {
  let frames = 0
  const segments = sources.map((source) => {
    const segment = { ...source, offset: frames / fps }
    frames += segmentFrames(source.start, source.end, fps)
    return segment
  })
  return { segments, durationSec: frames / fps }
}

/** Layout the export dialog preselects: 模糊背景 up to the Shorts limit (180 s), 原比例 above it. */
export function defaultCompilationLayout(durationSec: number): Layout {
  return durationSec <= MAX_SHORTS_SECONDS ? 'blurred-background' : 'original'
}

const pad2 = (n: number) => String(n).padStart(2, '0')

/** Name of a new Compilation: 「合集 YYYY-MM-DD」 (local date). */
export function defaultCompilationName(date: Date = new Date()): string {
  return `合集 ${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

/** YouTube shows chapters only with at least this many timestamps… */
export const MIN_CHAPTERS = 3
/** …each at least this long. */
export const MIN_CHAPTER_SECONDS = 10

/** A chapter timestamp: MM:SS below an hour (the first is always 00:00), H:MM:SS from an hour on. */
export function formatChapterTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec + 1e-6))
  const h = Math.floor(total / 3600)
  const m = Math.floor(total / 60) % 60
  const s = total % 60
  return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`
}

/**
 * YouTube chapter list (GLOSSARY「章節時間表」): one 「時間 影片標題」 line per segment, the first at
 * 00:00; a video with several segments repeats its title.
 */
export function buildChapterList(segments: ReadonlyArray<Pick<CompilationSegment, 'offset' | 'videoTitle'>>): string {
  if (!segments.length) return ''
  const lines = segments.map((segment, i) => {
    const title = segment.videoTitle.replace(/\s+/gu, ' ').trim() || '未命名影片'
    return `${formatChapterTime(i === 0 ? 0 : segment.offset)} ${title}`
  })
  return `${lines.join('\n')}\n`
}

/** Why YouTube would not show these segments as chapters (at least 3, each at least 10 s); empty when it would. */
export function chapterProblems(durations: readonly number[]): string[] {
  const problems: string[] = []
  if (durations.length < MIN_CHAPTERS) problems.push(`YouTube 章節至少要 ${MIN_CHAPTERS} 段，現在只有 ${durations.length} 段`)
  const short = durations.filter(d => d < MIN_CHAPTER_SECONDS - 1e-6).length
  if (short > 0) problems.push(`有 ${short} 段不到 ${MIN_CHAPTER_SECONDS} 秒，YouTube 章節每段至少要 ${MIN_CHAPTER_SECONDS} 秒`)
  return problems
}
