// Export of a Compilation (ADR-0004): the frozen segments, each with its own video's current Transcript,
// become one clip — merged SRT always, burned-in subtitles per segment when asked, then the mp4.
import fs from 'node:fs/promises'
import path from 'node:path'
import type { MediaInfo, TranscriptSegment } from '../../../shared/types/domain'
import { compilationCanvas, segmentDuration } from '../../../shared/utils/compilation'
import { compilationDir } from '../config'
import type { CompilationClipRecord, VideoRecord } from '../db'
import { detectVideoEncoder, encoderFallbackMessage, exportCompilation, probeMedia, type CompilationSegmentInput } from '../media'
import { buildAss, buildSrt, type Cue, cuesForRange } from '../subtitles'
import { CANCELLED_MESSAGE, readableError } from './errors'
import { isFile, removeQuietly, writeTextAtomic } from './files'
import { createThrottledProgress } from './progress'
import type { JobDeps } from './types'
import { abortKind, throwIfAborted } from './worker'

export function compilationClipFiles(deps: Pick<JobDeps, 'config'>, clip: Pick<CompilationClipRecord, 'id' | 'compilationId'>) {
  const dir = compilationDir(deps.config, clip.compilationId)
  const names = { mp4: `${clip.id}.mp4`, srt: `${clip.id}.srt` }
  return {
    dir,
    names,
    mp4: path.join(dir, names.mp4),
    srt: path.join(dir, names.srt),
    /** Segment files and ASS files while it is exported; always deleted afterwards. */
    work: path.join(dir, `${clip.id}.work`),
  }
}

/** A segment whose video is gone from the Library. */
export function missingVideoMessage(title: string): string {
  return `找不到「${title}」這支影片，可能已從影片庫移除`
}

/** A segment whose video file is gone. */
export function missingVideoFileMessage(video: Pick<VideoRecord, 'title' | 'sourceKind'>): string {
  return `找不到「${video.title}」的${video.sourceKind === 'youtube' ? '下載的影片檔' : '原始影片檔'}`
}

export async function removeWorkDir(dir: string): Promise<void> {
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
}

/** Runs one compilation Export and records the result. Never throws for job failures. */
export async function runCompilationExport(deps: JobDeps, clipId: string, signal: AbortSignal): Promise<void> {
  const { repos, config, tools } = deps
  const clip = repos.compilationClips.get(clipId)
  if (!clip || clip.status !== 'queued') return
  const files = compilationClipFiles(deps, clip)

  repos.compilationClips.update(clipId, { status: 'running', progress: 0, error: null, fileName: null, srtFileName: null })
  const progress = createThrottledProgress(
    value => repos.compilationClips.update(clipId, { progress: value }),
    deps.now,
    deps.progressIntervalMs ?? 250,
  )

  try {
    if (!clip.segments.length) throw new Error('合集裡沒有片段')
    const videos = new Map<string, { video: VideoRecord, input: string, media: MediaInfo, transcript: TranscriptSegment[] }>()
    for (const segment of clip.segments) {
      if (videos.has(segment.videoId)) continue
      const video = repos.videos.get(segment.videoId)
      if (!video) throw new Error(missingVideoMessage(segment.videoTitle))
      if (!video.filePath || !(await isFile(video.filePath))) throw new Error(missingVideoFileMessage(video))
      const media = video.media ?? await probeMedia(tools, video.filePath)
      // The Transcript as it is now, like a single Clip.
      videos.set(video.id, { video, input: video.filePath, media, transcript: repos.transcript.list(video.id) })
      throwIfAborted(signal)
    }

    await removeWorkDir(files.work)
    await fs.mkdir(files.work, { recursive: true })
    const canvas = compilationCanvas(clip.layout)
    const srtCues: Cue[] = []
    const inputs: CompilationSegmentInput[] = []
    for (const [i, segment] of clip.segments.entries()) {
      const source = videos.get(segment.videoId)!
      const duration = segmentDuration(segment.start, segment.end, clip.fps)
      const cues = cuesForRange(source.transcript, segment.start, segment.start + duration)
      for (const cue of cues) srtCues.push({ ...cue, start: cue.start + segment.offset, end: cue.end + segment.offset })
      let assPath: string | null = null
      if (clip.burnSubtitles) {
        assPath = path.join(files.work, `seg-${String(i).padStart(3, '0')}.ass`)
        await writeTextAtomic(assPath, buildAss(cues, { ...canvas, layout: clip.layout }))
      }
      inputs.push({ input: source.input, media: source.media, start: segment.start, duration, assPath })
    }
    await writeTextAtomic(files.srt, buildSrt(srtCues))
    throwIfAborted(signal)

    const encoder = await detectVideoEncoder(tools, config.videoEncoderOverride)
    await exportCompilation(tools, {
      segments: inputs,
      layout: clip.layout,
      fps: clip.fps,
      fontsDir: config.fontsDir,
      workDir: files.work,
      output: files.mp4,
      encoder,
    }, {
      signal,
      onProgress: value => progress.report(value),
      onEncoderFallback: err => deps.log(`[compilation ${clipId}] ${encoderFallbackMessage(err)}`),
    })
    throwIfAborted(signal)

    repos.compilationClips.update(clipId, {
      status: 'done',
      progress: 1,
      error: null,
      fileName: files.names.mp4,
      srtFileName: files.names.srt,
      finishedAt: new Date().toISOString(),
    })
  }
  catch (err) {
    await Promise.all([files.mp4, files.srt].map(removeQuietly))
    const kind = abortKind(signal)
    if (kind === 'shutdown') return
    const message = kind === 'cancel' ? CANCELLED_MESSAGE : readableError(err, '輸出合集')
    if (kind !== 'cancel') deps.log(`[compilation ${clipId}] 失敗：${message}`)
    repos.compilationClips.update(clipId, { status: 'failed', error: message })
  }
  finally {
    await removeWorkDir(files.work)
  }
}
