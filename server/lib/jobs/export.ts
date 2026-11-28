// Export: one Clip at a time — SRT always, ASS when burning subtitles, then the mp4. The same queue runs
// compilation clips (compilation-export.ts).
import path from 'node:path'
import { clipsDir } from '../config'
import type { ClipRecord, CompilationClipRecord } from '../db'
import { detectVideoEncoder, encoderFallbackMessage, exportClip, outputSizeFor, probeMedia } from '../media'
import { buildAss, buildSrt, cuesForRange } from '../subtitles'
import { CANCELLED_MESSAGE, MISSING_SOURCE_MESSAGE, readableError } from './errors'
import { isFile, removeLeftovers, removeQuietly, writeTextAtomic } from './files'
import { compilationClipFiles, removeWorkDir, runCompilationExport } from './compilation-export'
import { createThrottledProgress } from './progress'
import { type JobDeps, type JobDepsInput, type JobQueue, resolveDeps } from './types'
import { abortKind, SerialWorker, throwIfAborted } from './worker'

/**
 * An Export of a YouTube video whose downloaded file is gone (MISSING_SOURCE_MESSAGE is about a local
 * original); worded like the 422 of POST /api/highlights/:id/clips.
 */
const EXPORT_MISSING_DOWNLOAD_MESSAGE = '找不到下載的影片檔'

export function clipFiles(deps: Pick<JobDeps, 'config'>, clip: Pick<ClipRecord, 'id' | 'videoId'>) {
  const dir = clipsDir(deps.config, clip.videoId)
  const names = { mp4: `${clip.id}.mp4`, srt: `${clip.id}.srt`, ass: `${clip.id}.ass` }
  return {
    dir,
    names,
    mp4: path.join(dir, names.mp4),
    srt: path.join(dir, names.srt),
    ass: path.join(dir, names.ass),
  }
}

/** Runs one Export and records the result on the clip. Never throws for job failures. */
export async function runExport(deps: JobDeps, clipId: string, signal: AbortSignal): Promise<void> {
  const { repos, config, tools } = deps
  const clip = repos.clips.get(clipId)
  if (!clip || clip.status !== 'queued') return
  const files = clipFiles(deps, clip)

  repos.clips.update(clipId, { status: 'running', progress: 0, error: null, fileName: null, srtFileName: null })
  const progress = createThrottledProgress(
    value => repos.clips.update(clipId, { progress: value }),
    deps.now,
    deps.progressIntervalMs ?? 250,
  )

  try {
    const video = repos.videos.get(clip.videoId)
    if (!video) throw new Error('找不到這支影片')
    const input = video.filePath
    if (!input || !(await isFile(input))) {
      throw new Error(video.sourceKind === 'youtube' ? EXPORT_MISSING_DOWNLOAD_MESSAGE : MISSING_SOURCE_MESSAGE)
    }
    const media = video.media ?? await probeMedia(tools, input)
    throwIfAborted(signal)

    const cues = cuesForRange(repos.transcript.list(video.id), clip.start, clip.end)
    await writeTextAtomic(files.srt, buildSrt(cues))
    let assPath: string | null = null
    if (clip.burnSubtitles) {
      const size = outputSizeFor(clip.layout, media)
      await writeTextAtomic(files.ass, buildAss(cues, { ...size, layout: clip.layout }))
      assPath = files.ass
    }

    const encoder = await detectVideoEncoder(tools, config.videoEncoderOverride)
    await exportClip(tools, {
      input,
      media,
      start: clip.start,
      end: clip.end,
      layout: clip.layout,
      assPath,
      fontsDir: config.fontsDir,
      output: files.mp4,
      encoder,
    }, {
      signal,
      onProgress: value => progress.report(value),
      onEncoderFallback: err => deps.log(`[export ${clipId}] ${encoderFallbackMessage(err)}`),
    })
    throwIfAborted(signal)

    repos.clips.update(clipId, {
      status: 'done',
      progress: 1,
      error: null,
      fileName: files.names.mp4,
      srtFileName: files.names.srt,
      finishedAt: new Date().toISOString(),
    })
  }
  catch (err) {
    await Promise.all([files.mp4, files.srt, files.ass].map(removeQuietly))
    const kind = abortKind(signal)
    if (kind === 'shutdown') return
    const message = kind === 'cancel' ? CANCELLED_MESSAGE : readableError(err, '輸出剪輯')
    if (kind !== 'cancel') deps.log(`[export ${clipId}] 失敗：${message}`)
    repos.clips.update(clipId, { status: 'failed', error: message })
  }
}

/** Owner of a compilation Export in the SerialWorker (Source Video ids are UUIDs, so this never collides). */
export function compilationOwner(compilationId: string): string {
  return `compilation:${compilationId}`
}

/** `error` of a queued or running compilation clip whose Source Video was removed from the Library. */
export const COMPILATION_SOURCE_REMOVED_MESSAGE = '已取消：有片段的原始影片已從影片庫移除'

/** A job of the Export queue: a Clip of one Highlight, or a compilation clip. */
export type QueuedExport =
  | { kind: 'clip', record: ClipRecord }
  | { kind: 'compilation', record: CompilationClipRecord }

function usesVideo(job: QueuedExport, videoId: string): boolean {
  return job.kind === 'compilation' && job.record.segments.some(s => s.videoId === videoId)
}

/**
 * The Export queue: Clips and compilation clips share one SerialWorker, one at a time, oldest request
 * first (by createdAt; a Clip first on a tie).
 */
export class ExportQueue implements JobQueue {
  readonly deps: JobDeps
  private readonly worker: SerialWorker<QueuedExport>

  constructor(input: JobDepsInput) {
    this.deps = resolveDeps(input)
    this.worker = new SerialWorker<QueuedExport>({
      name: 'export',
      next: () => this.nextJob(),
      ownerOf: job => (job.kind === 'clip' ? job.record.videoId : compilationOwner(job.record.compilationId)),
      run: (job, signal) => (job.kind === 'clip'
        ? runExport(this.deps, job.record.id, signal)
        : runCompilationExport(this.deps, job.record.id, signal)),
      log: this.deps.log,
    })
  }

  private nextJob(): QueuedExport | null {
    const clip = this.deps.repos.clips.nextQueued()
    const compilation = this.deps.repos.compilationClips.nextQueued()
    if (compilation && (!clip || compilation.createdAt < clip.createdAt)) return { kind: 'compilation', record: compilation }
    return clip ? { kind: 'clip', record: clip } : null
  }

  /** Id of the clip being exported right now. */
  get runningClipId(): string | null {
    const job = this.worker.currentJob
    return job?.kind === 'clip' ? job.record.id : null
  }

  /** Id of the compilation clip being exported right now. */
  get runningCompilationClipId(): string | null {
    const job = this.worker.currentJob
    return job?.kind === 'compilation' ? job.record.id : null
  }

  start(): void {
    this.worker.start()
  }

  stop(): Promise<void> {
    return this.worker.stop()
  }

  kick(): void {
    this.worker.kick()
  }

  /** New clips are inserted as 'queued'; this only wakes the worker. */
  enqueue(_clipId?: string): void {
    this.kick()
  }

  /**
   * The video is being removed: its Clips are cancelled, and so is every queued or running compilation
   * clip with a segment from it (COMPILATION_SOURCE_REMOVED_MESSAGE). Finished ones stay.
   */
  async cancel(videoId: string): Promise<void> {
    const { clips, compilationClips } = this.deps.repos
    for (const clip of clips.listByVideo(videoId)) {
      if (clip.status === 'queued') clips.update(clip.id, { status: 'failed', error: CANCELLED_MESSAGE })
    }
    for (const clip of compilationClips.listWithVideo(videoId)) {
      if (clip.status === 'queued') compilationClips.update(clip.id, { status: 'failed', error: COMPILATION_SOURCE_REMOVED_MESSAGE })
    }
    await this.worker.cancel(videoId)
    const aborted = await this.worker.cancelWhere(job => usesVideo(job, videoId))
    if (aborted?.kind === 'compilation' && compilationClips.get(aborted.record.id)?.status === 'failed') {
      compilationClips.update(aborted.record.id, { error: COMPILATION_SOURCE_REMOVED_MESSAGE })
    }
  }

  /** The Compilation is being deleted: its queued clips are cancelled and a running one is aborted (and waited for). */
  async cancelCompilation(compilationId: string): Promise<void> {
    const { compilationClips } = this.deps.repos
    for (const clip of compilationClips.listByCompilation(compilationId)) {
      if (clip.status === 'queued') compilationClips.update(clip.id, { status: 'failed', error: CANCELLED_MESSAGE })
    }
    await this.worker.cancel(compilationOwner(compilationId))
  }

  async recover(): Promise<string[]> {
    const { clips, compilationClips } = this.deps.repos
    const recovered: ClipRecord[] = []
    for (const clip of clips.listByStatus('running')) {
      if (clip.id === this.runningClipId) continue
      clips.update(clip.id, { status: 'queued', progress: 0, error: null })
      recovered.push(clip)
    }
    const recoveredCompilations: CompilationClipRecord[] = []
    for (const clip of compilationClips.listByStatus('running')) {
      if (clip.id === this.runningCompilationClipId) continue
      compilationClips.update(clip.id, { status: 'queued', progress: 0, error: null })
      recoveredCompilations.push(clip)
    }
    for (const clip of recovered) {
      await removeLeftovers(clipFiles(this.deps, clip).dir, [`${clip.id}.tmp-`, `${clip.id}.srt.tmp-`, `${clip.id}.ass.tmp-`])
    }
    for (const clip of recoveredCompilations) {
      const files = compilationClipFiles(this.deps, clip)
      await removeWorkDir(files.work)
      await removeLeftovers(files.dir, [`${clip.id}.tmp-`, `${clip.id}.srt.tmp-`])
    }
    return [...recovered.map(c => c.id), ...recoveredCompilations.map(c => c.id)]
  }

  whenIdle(): Promise<void> {
    return this.worker.whenIdle()
  }
}
