// Compilation Export with the real ffmpeg: sources of different size, frame rate and audio joined into one clip.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { fixtures, type Fixtures } from '../../../tests/fixtures'
import type { Layout } from '../../../shared/types/domain'
import { compilationSnapshot } from '../api/compilations'
import type { CompilationClipRecord, VideoRecord } from '../db'
import { probeMedia } from '../media'
import { CAN_FAKE_FFMPEG, fakeFfmpegCalls, rawProbe, writeFailingNvencFfmpeg } from '../media/test-utils'
import { compilationClipFiles } from './compilation-export'
import { CANCELLED_MESSAGE } from './errors'
import { clipFiles, COMPILATION_SOURCE_REMOVED_MESSAGE, ExportQueue } from './export'
import { createJobTestEnv, type JobTestEnv, waitFor } from './test-helpers/setup'

let fx: Fixtures
let env: JobTestEnv
let tmp: string
/** 320×180 at 60 fps, 44.1 kHz mono tone. */
let src60: string
const queues: ExportQueue[] = []

beforeAll(async () => {
  fx = fixtures()
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'gg-compilation-'))
  src60 = path.join(tmp, 'src60.mp4')
  const made = spawnSync('ffmpeg', ['-v', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=60:duration=4',
    '-f', 'lavfi', '-i', 'sine=frequency=500:sample_rate=44100:duration=4',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '1', src60], { encoding: 'utf8' })
  if (made.status !== 0) throw new Error(made.stderr)
})

afterAll(async () => {
  await fsp.rm(tmp, { recursive: true, force: true })
})

beforeEach(async () => {
  env = await createJobTestEnv()
})

afterEach(async () => {
  await Promise.all(queues.splice(0).map(q => q.stop()))
  await env.cleanup()
})

function makeQueue(overrides: Partial<ConstructorParameters<typeof ExportQueue>[0]> = {}) {
  const queue = new ExportQueue({ config: env.config, repos: env.repos, tools: env.tools, transcriberCommand: [], log: () => {}, ...overrides })
  queues.push(queue)
  return queue
}

async function runToEnd(queue: ExportQueue) {
  queue.start()
  await queue.whenIdle()
}

/** An analysed video (real MediaInfo) with a Transcript. */
async function addVideo(filePath: string, title: string, transcript: Array<{ start: number, end: number, text: string }>): Promise<VideoRecord> {
  const video = env.repos.videos.insert({
    title,
    sourceKind: 'watch-folder',
    filePath,
    youtubeUrl: null,
    youtube: null,
    language: 'zh',
    audioTrack: 0,
    media: await probeMedia(env.tools, filePath),
  })
  env.repos.videos.updateAnalysis(video.id, { status: 'running' })
  env.repos.videos.updateAnalysis(video.id, { status: 'done' })
  env.repos.transcript.replace(video.id, transcript)
  return env.repos.videos.get(video.id)!
}

function enVideo() {
  return addVideo(fx.sampleEnMkv, '英文直播', [
    { start: 0.3, end: 2.9, text: 'Hello everyone, welcome back to the stream.' },
    { start: 3.1, end: 6.2, text: 'Today we are going to play a brand new game.' },
  ])
}

/** A Compilation with these selected ranges, in this (manual) order, and its queued compilation clip. */
function addCompilationClip(ranges: Array<{ video: VideoRecord, start: number, end: number }>, opts: { layout?: Layout, burnSubtitles?: boolean } = {}): CompilationClipRecord {
  const compilation = env.repos.compilations.insert({ name: '測試合集' })
  const ids = ranges.map(({ video, start, end }) => {
    const h = env.repos.highlights.insert({ videoId: video.id, start, end, status: 'selected', origin: 'manual', score: null, reason: null })
    env.repos.compilations.addItem(compilation.id, h.id)
    return h.id
  })
  env.repos.compilations.reorder(compilation.id, ids)
  const items = env.repos.compilations.listItems(compilation.id)
  return env.repos.compilationClips.insert(compilationSnapshot(compilation.id, items, id => env.repos.videos.get(id)?.media ?? null, {
    layout: opts.layout ?? 'original',
    burnSubtitles: opts.burnSubtitles ?? true,
  }))
}

/** Mono 48 kHz samples of the clip's sound (s16). */
function decodeAudio(file: string): Int16Array {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 's16le', '-'], { maxBuffer: 64 * 1024 * 1024 })
  if (r.status !== 0) throw new Error(r.stderr.toString())
  const buf = r.stdout as Buffer
  return new Int16Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 2))
}

function peak(samples: Int16Array, fromSec: number, toSec: number): number {
  let max = 0
  for (let i = Math.max(0, Math.floor(fromSec * 48000)); i < Math.min(samples.length, Math.ceil(toSec * 48000)); i++) max = Math.max(max, Math.abs(samples[i]!))
  return max
}

describe('compilation Export with the real ffmpeg', () => {
  it('joins sources of different size, frame rate and audio into one 1920×1080 60 fps clip with a merged SRT and quiet joins', async () => {
    const en = await enVideo()
    const vertical = await addVideo(fx.verticalMp4, '直式影片', [{ start: 0.6, end: 1.6, text: '直式影片的字幕' }])
    const silent = await addVideo(fx.noAudioMp4, '沒有聲音', [{ start: 0.3, end: 1.5, text: '沒有聲音的影片' }])
    const fast = await addVideo(src60, '六十幀', [{ start: 0.6, end: 1.9, text: '六十幀的影片' }])
    const clip = addCompilationClip([
      { video: en, start: 2, end: 3.5 },
      { video: vertical, start: 0.5, end: 2 },
      { video: silent, start: 0.2, end: 1.8 },
      { video: fast, start: 0.5, end: 2 },
    ], { layout: 'original', burnSubtitles: true })
    expect(clip).toMatchObject({ width: 1920, height: 1080, fps: 60, durationSec: 6.1 })
    expect(clip.segments.map(s => s.offset)).toEqual([0, 1.5, 3, 4.6])

    await runToEnd(makeQueue())

    const done = env.repos.compilationClips.get(clip.id)!
    expect(done).toMatchObject({ status: 'done', progress: 1, error: null, fileName: `${clip.id}.mp4`, srtFileName: `${clip.id}.srt` })
    const files = compilationClipFiles(env, clip)
    expect(files.dir).toBe(path.join(env.dataDir, 'compilations', clip.compilationId))
    // only the results stay: the work folder (segments, ASS files) is gone
    expect(fs.readdirSync(files.dir).sort()).toEqual([`${clip.id}.mp4`, `${clip.id}.srt`].sort())

    const raw = rawProbe(files.mp4)
    const video = raw.streams.filter(s => s.codec_type === 'video')
    const audio = raw.streams.filter(s => s.codec_type === 'audio')
    expect(video).toHaveLength(1)
    expect(video[0]).toMatchObject({ codec_name: 'h264', width: 1920, height: 1080, pix_fmt: 'yuv420p', avg_frame_rate: '60/1' })
    expect(audio).toHaveLength(1)
    expect(audio[0]).toMatchObject({ codec_name: 'aac', sample_rate: '48000', channels: 2 })
    expect(Number(raw.format.duration)).toBeCloseTo(6.1, 1)

    const srt = await fsp.readFile(files.srt, 'utf8')
    expect(srt).toContain('00:00:00,000 --> 00:00:00,900\nHello everyone, welcome back to the stream.')
    expect(srt).toContain('00:00:01,100 --> 00:00:01,500\nToday we are going to play a brand new game.')
    expect(srt).toContain('00:00:01,600 --> 00:00:02,600\n直式影片的字幕')
    expect(srt).toContain('00:00:03,100 --> 00:00:04,300\n沒有聲音的影片')
    expect(srt).toContain('00:00:04,700 --> 00:00:06,000\n六十幀的影片')

    // every join fades through silence: no pop; the silent source stays silent
    const samples = decodeAudio(files.mp4)
    expect(peak(samples, 0.5, 1.4)).toBeGreaterThan(1000)
    expect(peak(samples, 1.6, 2.9)).toBeGreaterThan(1000)
    expect(peak(samples, 3.1, 4.5)).toBeLessThan(50)
    expect(peak(samples, 4.7, 6.0)).toBeGreaterThan(1000)
    for (const join of [1.5, 4.6]) expect(peak(samples, join - 0.002, join + 0.002)).toBeLessThan(600)
  }, 120_000)

  it('uses the vertical canvas at 30 fps when no source is faster than 30 fps', async () => {
    const en = await enVideo()
    const vertical = await addVideo(fx.verticalMp4, '直式影片', [{ start: 0.6, end: 1.6, text: '直式影片的字幕' }])
    const clip = addCompilationClip([{ video: vertical, start: 0.5, end: 2 }, { video: en, start: 2, end: 3.5 }], { layout: 'blurred-background' })
    expect(clip).toMatchObject({ width: 1080, height: 1920, fps: 30, durationSec: 3 })
    await runToEnd(makeQueue())
    expect(env.repos.compilationClips.get(clip.id)!.status).toBe('done')
    const raw = rawProbe(compilationClipFiles(env, clip).mp4)
    expect(raw.streams.find(s => s.codec_type === 'video')).toMatchObject({ width: 1080, height: 1920, avg_frame_rate: '30/1' })
    expect(Number(raw.format.duration)).toBeCloseTo(3, 1)
  }, 60_000)
})

describe('compilation Export: failures, cancel, recover and the shared queue', () => {
  it('fails readably when a segment\'s video file is gone or the video was removed, leaving no files', async () => {
    const copy = path.join(env.dataDir, 'copy.mkv')
    await fsp.copyFile(fx.sampleEnMkv, copy)
    const en = await addVideo(copy, '會被刪掉的影片', [])
    const vertical = await addVideo(fx.verticalMp4, '直式影片', [])
    const missingFile = addCompilationClip([{ video: vertical, start: 0, end: 1 }, { video: en, start: 0, end: 1 }])
    const removed = addCompilationClip([{ video: vertical, start: 0, end: 1 }])
    await fsp.rm(copy)
    env.repos.videos.delete(vertical.id)
    await runToEnd(makeQueue())

    expect(env.repos.compilationClips.get(missingFile.id)).toMatchObject({ status: 'failed', error: '找不到「直式影片」這支影片，可能已從影片庫移除', fileName: null })
    expect(env.repos.compilationClips.get(removed.id)).toMatchObject({ status: 'failed', error: '找不到「直式影片」這支影片，可能已從影片庫移除' })
    for (const clip of [missingFile, removed]) {
      const files = compilationClipFiles(env, clip)
      expect(fs.existsSync(files.mp4)).toBe(false)
      expect(fs.existsSync(files.srt)).toBe(false)
      expect(fs.existsSync(files.work)).toBe(false)
    }
  })

  it('names the video whose file is gone', async () => {
    const copy = path.join(env.dataDir, 'copy.mkv')
    await fsp.copyFile(fx.sampleEnMkv, copy)
    const en = await addVideo(copy, '會被刪掉的影片', [])
    const clip = addCompilationClip([{ video: en, start: 0, end: 1 }])
    await fsp.rm(copy)
    await runToEnd(makeQueue())
    expect(env.repos.compilationClips.get(clip.id)).toMatchObject({ status: 'failed', error: '找不到「會被刪掉的影片」的原始影片檔' })
  })

  it('cancelCompilation() aborts the running export, cancels its queued clips and leaves no files', async () => {
    const en = await enVideo()
    const running = addCompilationClip([{ video: en, start: 0, end: 10.5 }, { video: en, start: 0.5, end: 9 }], { layout: 'blurred-background' })
    const queued = env.repos.compilationClips.insert({ ...running, segments: running.segments, chapters: running.chapters })
    const queue = makeQueue()
    queue.start()
    await waitFor(() => queue.runningCompilationClipId === running.id)
    await queue.cancelCompilation(running.compilationId)

    expect(env.repos.compilationClips.get(running.id)).toMatchObject({ status: 'failed', error: CANCELLED_MESSAGE, fileName: null })
    expect(env.repos.compilationClips.get(queued.id)).toMatchObject({ status: 'failed', error: CANCELLED_MESSAGE })
    const files = compilationClipFiles(env, running)
    expect(fs.existsSync(files.mp4)).toBe(false)
    expect(fs.existsSync(files.work)).toBe(false)
  })

  it('cancel(videoId) cancels the queued and running compilation clips using the video, and keeps finished ones', async () => {
    const en = await enVideo()
    const vertical = await addVideo(fx.verticalMp4, '直式影片', [])
    const finished = addCompilationClip([{ video: vertical, start: 0, end: 1 }], { burnSubtitles: false })
    await runToEnd(makeQueue())
    expect(env.repos.compilationClips.get(finished.id)!.status).toBe('done')

    const running = addCompilationClip([{ video: en, start: 0, end: 10.5 }, { video: vertical, start: 0, end: 2 }], { layout: 'blurred-background' })
    const queued = addCompilationClip([{ video: vertical, start: 0, end: 1 }])
    const unrelated = addCompilationClip([{ video: en, start: 0, end: 1 }], { burnSubtitles: false })
    const queue = makeQueue()
    queue.start()
    await waitFor(() => queue.runningCompilationClipId === running.id)
    await queue.cancel(vertical.id)

    expect(env.repos.compilationClips.get(running.id)).toMatchObject({ status: 'failed', error: COMPILATION_SOURCE_REMOVED_MESSAGE })
    expect(env.repos.compilationClips.get(queued.id)).toMatchObject({ status: 'failed', error: COMPILATION_SOURCE_REMOVED_MESSAGE })
    expect(env.repos.compilationClips.get(finished.id)!.status).toBe('done')
    await queue.whenIdle()
    expect(env.repos.compilationClips.get(unrelated.id)!.status).toBe('done')
  })

  it('recover() puts compilation clips left running back in the queue and removes their work folder', async () => {
    const en = await enVideo()
    const clip = addCompilationClip([{ video: en, start: 2, end: 3 }], { burnSubtitles: false })
    env.repos.compilationClips.update(clip.id, { status: 'running', progress: 0.4 })
    const files = compilationClipFiles(env, clip)
    await fsp.mkdir(files.work, { recursive: true })
    await fsp.writeFile(path.join(files.work, 'seg-000.mov'), 'x')
    await fsp.writeFile(path.join(files.dir, `${clip.id}.tmp-abcd1234.mp4`), 'x')

    const queue = makeQueue()
    expect(await queue.recover()).toEqual([clip.id])
    expect(env.repos.compilationClips.get(clip.id)).toMatchObject({ status: 'queued', progress: 0 })
    expect(fs.existsSync(files.work)).toBe(false)
    expect(fs.existsSync(path.join(files.dir, `${clip.id}.tmp-abcd1234.mp4`))).toBe(false)
    await runToEnd(queue)
    expect(env.repos.compilationClips.get(clip.id)!.status).toBe('done')
  })

  it('runs Clips and compilation clips in one queue, one at a time, oldest first', async () => {
    const en = await enVideo()
    const h = env.repos.highlights.insert({ videoId: en.id, start: 2, end: 3, status: 'selected', origin: 'manual', score: null, reason: null })
    const first = addCompilationClip([{ video: en, start: 2, end: 3 }], { burnSubtitles: false })
    await new Promise(resolve => setTimeout(resolve, 5))
    const second = env.repos.clips.insert({ videoId: en.id, highlightId: h.id, start: 2, end: 3, layout: 'original', burnSubtitles: false })
    await new Promise(resolve => setTimeout(resolve, 5))
    const third = addCompilationClip([{ video: en, start: 3, end: 4 }], { burnSubtitles: false })

    const order: string[] = []
    let running = 0
    let maxRunning = 0
    const track = (id: string, status: string | undefined) => {
      if (status === 'running') {
        order.push(id)
        running++
        maxRunning = Math.max(maxRunning, running)
      }
      if (status === 'done' || status === 'failed') running--
    }
    const updateClip = env.repos.clips.update.bind(env.repos.clips)
    env.repos.clips.update = (id, patch) => {
      track(id, patch.status)
      return updateClip(id, patch)
    }
    const updateCompilationClip = env.repos.compilationClips.update.bind(env.repos.compilationClips)
    env.repos.compilationClips.update = (id, patch) => {
      track(id, patch.status)
      return updateCompilationClip(id, patch)
    }
    await runToEnd(makeQueue())
    expect(order).toEqual([first.id, second.id, third.id])
    expect(maxRunning).toBe(1)
    expect(fs.existsSync(clipFiles(env, second).mp4)).toBe(true)
  })

  it.skipIf(!CAN_FAKE_FFMPEG)('redoes every segment with libx264 when NVENC fails at runtime (injected failing NVENC)', async () => {
    const fake = await writeFailingNvencFfmpeg(await fsp.mkdtemp(path.join(env.dataDir, 'fake-')))
    const logs: string[] = []
    const queue = makeQueue({ config: { ...env.config, videoEncoderOverride: 'h264_nvenc' }, tools: { ...env.tools, ffmpegPath: fake.ffmpegPath }, log: m => logs.push(m) })
    const en = await enVideo()
    const clip = addCompilationClip([{ video: en, start: 2, end: 3 }, { video: en, start: 4, end: 5 }], { burnSubtitles: false })
    await runToEnd(queue)
    expect(env.repos.compilationClips.get(clip.id)).toMatchObject({ status: 'done', error: null })
    // the first segment fails with NVENC; both segments are then encoded with libx264, then joined (video copied)
    expect(await fakeFfmpegCalls(fake.calls)).toEqual(['h264_nvenc', 'libx264', 'libx264', 'copy'])
    expect(logs).toEqual([expect.stringMatching(new RegExp(`^\\[compilation ${clip.id}\\] NVENC 硬體編碼失敗`))])
  })
})
