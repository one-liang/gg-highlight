// Compilation export (ADR-0004): each segment is encoded on its own to the clip's spec — canvas, frame
// rate, the same h264 settings, 48 kHz stereo PCM with short fades — into a .mov in a work folder; the
// concat demuxer then joins them, copying the video and encoding the audio to AAC once. Encoding the audio
// once keeps every join sample-exact (AAC frames would add ~20 ms at each join and drift the sound).
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Layout, MediaInfo } from '../../../shared/types/domain'
import { COMPILATION_LANDSCAPE_CANVAS } from '../../../shared/utils/compilation'
import { type EncoderFallbackOptions, withEncoderFallback } from './encoder'
import { escapeFilterPath } from './escape'
import { formatSeconds, layoutChain, videoEncoderArgs } from './export'
import { writeAtomically } from './files'
import { runFfmpeg } from './process'
import type { MediaTools, RunOptions, VideoEncoder } from './types'

/** Fade in and out at both ends of every segment, so a hard cut never pops. */
export const AUDIO_FADE_SECONDS = 0.03
const AUDIO_RATE = 48000
/** Fits 1080p60, so every segment gets the same SPS whatever its source. */
const H264_LEVEL = '4.2'
/** Same timescale in every segment, so the joined track keeps exact frame times. */
const VIDEO_TIMESCALE = '90000'

export interface CompilationSegmentInput {
  input: string
  media: MediaInfo
  start: number
  /** Length in the clip: whole frames at the clip's fps (segmentDuration). */
  duration: number
  /** ASS file with the segment's subtitles (times from the segment start), or null. */
  assPath: string | null
}

export interface CompilationJob {
  segments: CompilationSegmentInput[]
  layout: Layout
  fps: 30 | 60
  fontsDir: string
  /** Folder for the segment files; the caller creates and deletes it. */
  workDir: string
  output: string
  encoder: VideoEncoder
}

/** Video chain of one segment, unlabelled output: frame rate first, then the Layout (原比例 = 1920×1080 with black bars). */
function videoChain(layout: Layout, media: MediaInfo, fps: number): string {
  const head = `[0:v:0]setpts=PTS-STARTPTS,fps=${fps}[src];`
  if (layout === 'original') {
    const { width: W, height: H } = COMPILATION_LANDSCAPE_CANVAS
    return `${head}[src]scale=${W}:${H}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black`
  }
  return head + layoutChain(layout, media, '[src]')
}

function hasAudio(media: MediaInfo): boolean {
  return media.audioTracks.length > 0
}

/** -filter_complex of one segment, producing [v] and [a]. Audio = track 0, or silence (input 1) when there is none. */
export function buildSegmentFilterGraph(segment: CompilationSegmentInput, opts: Pick<CompilationJob, 'layout' | 'fps' | 'fontsDir'>): string {
  let video = `${videoChain(opts.layout, segment.media, opts.fps)},setsar=1`
  if (segment.assPath) {
    video += `,subtitles=filename=${escapeFilterPath(segment.assPath)}:fontsdir=${escapeFilterPath(opts.fontsDir)}`
  }
  const d = formatSeconds(segment.duration)
  const fade = formatSeconds(AUDIO_FADE_SECONDS)
  const fadeOutAt = formatSeconds(segment.duration - AUDIO_FADE_SECONDS)
  // apad + atrim: exactly the segment length even when the source's sound ends early.
  const audio = hasAudio(segment.media)
    ? `[0:a:0]asetpts=PTS-STARTPTS,aresample=${AUDIO_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo,`
      + `apad=whole_dur=${d},atrim=0:${d},afade=t=in:st=0:d=${fade},afade=t=out:st=${fadeOutAt}:d=${fade}`
    : `[1:a]atrim=0:${d}`
  return `${video}[v];${audio}[a]`
}

/** ffmpeg argv (without the binary) encoding one segment to `output` (.mov, h264 + PCM). */
export function buildSegmentArgs(segment: CompilationSegmentInput, opts: Pick<CompilationJob, 'layout' | 'fps' | 'fontsDir' | 'encoder'> & { output: string }): string[] {
  if (!(Number.isFinite(segment.start) && Number.isFinite(segment.duration) && segment.start >= 0 && segment.duration > 0)) {
    throw new Error('片段的起訖時間不正確')
  }
  const d = formatSeconds(segment.duration)
  const args = ['-ss', formatSeconds(segment.start), '-i', segment.input]
  if (!hasAudio(segment.media)) args.push('-f', 'lavfi', '-t', d, '-i', `anullsrc=channel_layout=stereo:sample_rate=${AUDIO_RATE}`)
  args.push(
    '-t', d,
    '-filter_complex', buildSegmentFilterGraph(segment, opts),
    '-map', '[v]',
    '-map', '[a]',
    ...videoEncoderArgs(opts.encoder),
    '-level:v', H264_LEVEL,
    '-pix_fmt', 'yuv420p',
    '-r', String(opts.fps),
    // Same colour tags everywhere, whatever the sources say.
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-c:a', 'pcm_s16le', '-ar', String(AUDIO_RATE), '-ac', '2',
    '-video_track_timescale', VIDEO_TIMESCALE,
    '-sn', '-dn',
    '-f', 'mov',
    opts.output,
  )
  return args
}

/** concat demuxer list of file names next to the list file (quotes escaped the concat way). */
export function concatListText(fileNames: readonly string[]): string {
  return fileNames.map(name => `file '${name.replace(/'/g, `'\\''`)}'\n`).join('')
}

/** ffmpeg argv joining the segments: video copied, audio encoded once to 48 kHz stereo AAC 160k. */
export function buildConcatArgs(listFile: string, output: string): string[] {
  return [
    '-f', 'concat', '-safe', '0',
    '-i', listFile,
    '-map', '0:v:0',
    '-map', '0:a:0',
    '-c:v', 'copy',
    '-c:a', 'aac', '-b:a', '160k', '-ar', String(AUDIO_RATE), '-ac', '2',
    '-movflags', '+faststart',
    '-sn', '-dn',
    '-f', 'mp4',
    output,
  ]
}

/** Segment file names in the work folder. */
export function segmentFileName(index: number): string {
  return `seg-${String(index).padStart(3, '0')}.mov`
}

/**
 * Encodes every segment and joins them into `output`. Progress = length processed / total length (the
 * join itself is quick). An h264_nvenc failure redoes every segment with libx264 (onEncoderFallback):
 * all segments must come from the same encoder to be joined without re-encoding.
 */
export async function exportCompilation(
  tools: MediaTools,
  job: CompilationJob,
  opts: RunOptions & { onEncoderFallback?: EncoderFallbackOptions['onFallback'] } = {},
): Promise<void> {
  const { onEncoderFallback, onProgress, signal } = opts
  if (!job.segments.length) throw new Error('合集裡沒有片段')
  const workDir = path.resolve(job.workDir)
  const fontsDir = path.resolve(job.fontsDir)
  const segments = job.segments.map(s => ({ ...s, input: path.resolve(s.input), assPath: s.assPath ? path.resolve(s.assPath) : null }))
  for (const segment of segments) {
    await fs.access(segment.input).catch(() => {
      throw new Error('找不到原始影片檔')
    })
    if (segment.assPath) {
      await fs.access(segment.assPath).catch(() => {
        throw new Error('找不到字幕檔')
      })
    }
  }
  await fs.mkdir(workDir, { recursive: true })

  const total = segments.reduce((sum, s) => sum + s.duration, 0)
  let reported = 0
  const report = (processed: number) => {
    const value = Math.min(0.99, processed / total)
    if (value <= reported) return
    reported = value
    onProgress?.(value)
  }

  const names = segments.map((_, i) => segmentFileName(i))
  await withEncoderFallback(job.encoder, async (encoder) => {
    let processed = 0
    for (const [i, segment] of segments.entries()) {
      await runFfmpeg(tools, buildSegmentArgs(segment, { layout: job.layout, fps: job.fps, fontsDir, encoder, output: path.join(workDir, names[i]!) }), {
        signal,
        // libass resolves relative font paths from the cwd; the ASS path itself is absolute.
        cwd: segment.assPath ? path.dirname(segment.assPath) : undefined,
        durationSec: segment.duration,
        onProgress: value => report(processed + value * segment.duration),
      })
      processed += segment.duration
    }
  }, { signal, onFallback: onEncoderFallback })

  const listFile = path.join(workDir, 'segments.txt')
  await fs.writeFile(listFile, concatListText(names), 'utf8')
  await writeAtomically(path.resolve(job.output), tmp => runFfmpeg(tools, buildConcatArgs(listFile, tmp), { signal, cwd: workDir }))
}
