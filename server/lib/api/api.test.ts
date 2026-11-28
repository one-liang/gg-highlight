import fsp from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { H3Error } from 'h3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AnalysisMode, AnalysisStatus, LibraryHighlight, MediaInfo } from '../../../shared/types/domain'
import { startFakeOllama } from '../llm/test-helpers/fake-ollama.mjs'
import {
  addCompilationItemSchema, addVideoSchema, allowedMethods, asHttpError, canTranscribe, chaptersDownloadName, checkHighlightRange,
  checkReanalyze, clipDownloadName, COMPILATION_EMPTY_MESSAGE, compilationDownloadName, compilationExportError, compilationSnapshot,
  createClipSchema, createCompilationSchema, END_SLACK_SECONDS, type ExportCheck, fileNameClock, httpError, isActive, isHttpError,
  MAX_COMPILATION_NAME_CHARS, missingFileMessage, normalizeWatchFolders, NOT_READY_MESSAGES, ollamaInfo, parseIndexParam, parseWith,
  reanalyzeSchema, REANALYZE_BUSY_MESSAGE, REANALYZE_CLIPS_BUSY_MESSAGE, REANALYZE_COMPILATION_CLIPS_BUSY_MESSAGE,
  REANALYZE_MISSING_SOURCE_MESSAGE, REANALYZE_NO_TRANSCRIPT_MESSAGE, reorderCompilationSchema, requireTranscriptReady, safeFileNamePart,
  settingsSchema, titleFromFileName, transcriptReady, unreadableVideo, updateCompilationSchema, updateHighlightSchema, updateSegmentSchema,
  YOUTUBE_AUDIO_TRACK_MESSAGE, YOUTUBE_URL_REQUIRED_MESSAGE, youtubeProbeSchema,
} from '.'

function statusOf(fn: () => unknown): { statusCode: number, statusMessage: string } {
  try {
    fn()
  }
  catch (err) {
    const e = err as H3Error
    return { statusCode: e.statusCode, statusMessage: e.statusMessage ?? '' }
  }
  throw new Error('expected a throw')
}

async function statusOfAsync(fn: () => Promise<unknown>): Promise<{ statusCode: number, statusMessage: string }> {
  try {
    await fn()
  }
  catch (err) {
    const e = err as H3Error
    return { statusCode: e.statusCode, statusMessage: e.statusMessage ?? '' }
  }
  throw new Error('expected a throw')
}

describe('httpError', () => {
  it('builds an H3Error with the Chinese text as statusMessage and message', () => {
    const err = httpError(409, '這個影片檔已經在影片庫裡了')
    expect(err).toBeInstanceOf(H3Error)
    expect(isHttpError(err)).toBe(true)
    expect(err.statusCode).toBe(409)
    expect(err.statusMessage).toBe('這個影片檔已經在影片庫裡了')
    expect(err.message).toBe('這個影片檔已經在影片庫裡了')
  })

  it('asHttpError keeps HTTP errors and wraps others without stack lines', () => {
    const original = httpError(404, 'x')
    expect(asHttpError(original, 500, 'y')).toBe(original)
    const wrapped = asHttpError(new Error('boom\n    at foo (a.ts:1:1)'), 422, '無法讀取')
    expect(wrapped.statusCode).toBe(422)
    expect(wrapped.statusMessage).toBe('無法讀取：boom')
    expect(isHttpError(new Error('x'))).toBe(false)
  })

  it('unreadableVideo is a 422 that does not repeat probeMedia\'s prefix', () => {
    const err = unreadableVideo(new Error('無法讀取影片：Invalid data found when processing input\nmore'))
    expect(err.statusCode).toBe(422)
    expect(err.statusMessage).toBe('無法讀取這個影片檔：Invalid data found when processing input')
    expect(unreadableVideo(new Error('無法讀取影片：找不到影像軌')).statusMessage).toBe('無法讀取這個影片檔：找不到影像軌')
    expect(unreadableVideo(new Error('')).statusMessage).toBe('無法讀取這個影片檔')
  })
})

describe('validation', () => {
  it('addVideoSchema defaults the audio track and rejects bad values in Chinese', () => {
    expect(parseWith(addVideoSchema, { sourceKind: 'upload', uploadId: 'u', language: 'zh' })).toEqual({ sourceKind: 'upload', uploadId: 'u', language: 'zh', audioTrack: 0 })
    expect(statusOf(() => parseWith(addVideoSchema, null))).toEqual({ statusCode: 400, statusMessage: '請求內容必須是 JSON 物件' })
    expect(statusOf(() => parseWith(addVideoSchema, { sourceKind: 'upload', language: 'zh', audioTrack: 1.5 })).statusMessage).toBe('音軌必須是整數')
    expect(statusOf(() => parseWith(addVideoSchema, { sourceKind: 'upload', language: 'zh', audioTrack: -1 })).statusMessage).toBe('音軌不能小於 0')
    expect(statusOf(() => parseWith(addVideoSchema, { sourceKind: 'x', language: 'zh' })).statusMessage).toBe('來源必須是 watch-folder、upload 或 youtube')
  })

  it('addVideoSchema: YouTube needs a link and audio track 0 (defaulted when left out)', () => {
    const url = 'https://youtu.be/dQw4w9WgXcQ'
    expect(parseWith(addVideoSchema, { sourceKind: 'youtube', youtubeUrl: url, language: 'zh' })).toEqual({ sourceKind: 'youtube', youtubeUrl: url, language: 'zh', audioTrack: 0 })
    expect(parseWith(addVideoSchema, { sourceKind: 'youtube', youtubeUrl: url, language: 'en', audioTrack: 0 }).audioTrack).toBe(0)
    for (const body of [{ sourceKind: 'youtube', language: 'zh' }, { sourceKind: 'youtube', youtubeUrl: '  ', language: 'zh', audioTrack: 1 }]) {
      expect(statusOf(() => parseWith(addVideoSchema, body))).toEqual({ statusCode: 400, statusMessage: YOUTUBE_URL_REQUIRED_MESSAGE })
    }
    for (const audioTrack of [1, 3]) {
      expect(statusOf(() => parseWith(addVideoSchema, { sourceKind: 'youtube', youtubeUrl: url, language: 'zh', audioTrack }))).toEqual({ statusCode: 400, statusMessage: YOUTUBE_AUDIO_TRACK_MESSAGE })
    }
    expect(statusOf(() => parseWith(addVideoSchema, { sourceKind: 'youtube', youtubeUrl: 3, language: 'zh' })).statusMessage).toBe('YouTube 連結必須是文字')
    expect(statusOf(() => parseWith(addVideoSchema, { sourceKind: 'youtube', youtubeUrl: url, language: 'fr' })).statusMessage).toContain('語言')
    // other sources ignore youtubeUrl and keep their own audio track rules
    expect(parseWith(addVideoSchema, { sourceKind: 'upload', uploadId: 'u', youtubeUrl: url, language: 'zh', audioTrack: 2 }).audioTrack).toBe(2)
  })

  it('youtubeProbeSchema wants a non-blank url (trimmed)', () => {
    expect(parseWith(youtubeProbeSchema, { url: '  https://youtu.be/dQw4w9WgXcQ ' })).toEqual({ url: 'https://youtu.be/dQw4w9WgXcQ' })
    for (const bad of [{}, { url: '' }, { url: '   ' }, { url: 42 }]) {
      expect(statusOf(() => parseWith(youtubeProbeSchema, bad)), JSON.stringify(bad)).toEqual({ statusCode: 400, statusMessage: YOUTUBE_URL_REQUIRED_MESSAGE })
    }
    expect(statusOf(() => parseWith(youtubeProbeSchema, null))).toEqual({ statusCode: 400, statusMessage: '請求內容必須是 JSON 物件' })
  })

  it('updateSegmentSchema trims and limits to 200 characters (by code point)', () => {
    expect(parseWith(updateSegmentSchema, { text: '  好  ' })).toEqual({ text: '好' })
    expect(statusOf(() => parseWith(updateSegmentSchema, { text: ' \n ' })).statusMessage).toBe('字幕文字不能是空的')
    expect(parseWith(updateSegmentSchema, { text: '😀'.repeat(200) }).text).toHaveLength(400)
    expect(statusOf(() => parseWith(updateSegmentSchema, { text: '字'.repeat(201) })).statusMessage).toBe('字幕文字最多 200 字')
    expect(statusOf(() => parseWith(updateSegmentSchema, { text: 3 })).statusMessage).toBe('字幕文字必須是文字')
  })

  it('updateHighlightSchema needs at least one field', () => {
    expect(parseWith(updateHighlightSchema, { status: 'dismissed' })).toEqual({ status: 'dismissed' })
    expect(statusOf(() => parseWith(updateHighlightSchema, {})).statusMessage).toBe('沒有要修改的內容')
    expect(statusOf(() => parseWith(updateHighlightSchema, { start: Number.NaN })).statusCode).toBe(400)
  })

  it('createClipSchema checks the Layout and defaults burnSubtitles to true', () => {
    expect(parseWith(createClipSchema, { layout: 'center-crop' })).toEqual({ layout: 'center-crop', burnSubtitles: true })
    expect(statusOf(() => parseWith(createClipSchema, { layout: 'square', burnSubtitles: true })).statusMessage).toContain('版型')
  })

  it('settingsSchema wants a list of strings', () => {
    expect(statusOf(() => parseWith(settingsSchema, { watchFolders: [1] })).statusMessage).toBe('資料夾路徑必須是文字')
  })

  it('parseIndexParam accepts only non-negative integers', () => {
    expect(parseIndexParam('0', '段落編號')).toBe(0)
    expect(parseIndexParam('12', '段落編號')).toBe(12)
    for (const bad of [undefined, '', '-1', '1.5', 'abc', '1e3']) {
      expect(statusOf(() => parseIndexParam(bad, '段落編號'))).toEqual({ statusCode: 400, statusMessage: '段落編號必須是 0 以上的整數' })
    }
  })
})

describe('checkHighlightRange', () => {
  it('accepts 0 <= start < end <= duration with at least 0.5 s', () => {
    expect(checkHighlightRange(0, 0.5, 10)).toEqual({ start: 0, end: 0.5 })
    expect(checkHighlightRange(1.23456, 9.87654, 10)).toEqual({ start: 1.235, end: 9.877 })
    // A millisecond past the end (float noise from the player) is clamped.
    expect(checkHighlightRange(5, 10.0004, 10)).toEqual({ start: 5, end: 10 })
  })

  it('accepts an end up to the rounding of the shown length past the video, clamped to the length', () => {
    // 17.86 s is shown as 0:17.9 / 0:18; 1:02:05.6 as 1:02:06; 1:59:59.7 as 2:00:00
    expect(checkHighlightRange(1, 17.9, 17.86)).toEqual({ start: 1, end: 17.86 })
    expect(checkHighlightRange(1, 18, 17.86)).toEqual({ start: 1, end: 17.86 })
    expect(checkHighlightRange(0, 3726, 3725.6)).toEqual({ start: 0, end: 3725.6 })
    expect(checkHighlightRange(7000, 7200, 7199.7)).toEqual({ start: 7000, end: 7199.7 })
    expect(checkHighlightRange(1, 17.86 + END_SLACK_SECONDS, 17.86)).toEqual({ start: 1, end: 17.86 })
    // the length named in the message is accepted too
    expect(statusOf(() => checkHighlightRange(1, 18.4, 17.86))).toEqual({ statusCode: 422, statusMessage: '終點不能超過影片長度（0:17）' })
    expect(checkHighlightRange(1, 17, 17.86)).toEqual({ start: 1, end: 17 })
    // the minimum length counts from the clamped end
    expect(statusOf(() => checkHighlightRange(17.5, 17.9, 17.86))).toEqual({ statusCode: 422, statusMessage: '精華片段至少要 0.5 秒' })
  })

  it('rejects everything else with a 422', () => {
    const cases: Array<[number, number, string]> = [
      [-0.1, 2, '起點不能小於 0'],
      [3, 3, '終點必須晚於起點'],
      [4, 3, '終點必須晚於起點'],
      [1, 70.5, '終點不能超過影片長度（1:05）'],
      [1, 1.4, '精華片段至少要 0.5 秒'],
    ]
    for (const [start, end, message] of cases) {
      expect(statusOf(() => checkHighlightRange(start, end, 65.2))).toEqual({ statusCode: 422, statusMessage: message })
    }
  })
})

describe('allowedMethods (the /api/** fallback)', () => {
  const h = () => {}
  it('lists the methods of the route that matched the path', () => {
    expect(allowedMethods({ path: '/api/settings', handlers: { get: h, put: h } }, '/api/**')).toEqual(['GET', 'HEAD', 'PUT'])
    expect(allowedMethods({ path: '/api/videos/:id/retry', handlers: { post: h } }, '/api/**')).toEqual(['POST'])
  })

  it('ignores the catch-all that h3 caches on a route as its \'all\' handler', () => {
    expect(allowedMethods({ path: '/api/videos/:id', handlers: { get: h, delete: h, all: h } }, '/api/**')).toEqual(['DELETE', 'GET', 'HEAD'])
  })

  it('is empty when only the catch-all matched (an unknown path)', () => {
    expect(allowedMethods({ path: '/api/**', handlers: { all: h } }, '/api/**')).toEqual([])
    expect(allowedMethods(undefined, '/api/**')).toEqual([])
    expect(allowedMethods({ path: '/api/x' }, '/api/**')).toEqual([])
  })
})

describe('names', () => {
  it('titleFromFileName drops the extension and folders', () => {
    expect(titleFromFileName('2026-11-08 20-15-33.mkv')).toBe('2026-11-08 20-15-33')
    expect(titleFromFileName('C:\\Videos\\我的直播.mp4')).toBe('我的直播')
    expect(titleFromFileName('/a/b/clip.final.mov')).toBe('clip.final')
    expect(titleFromFileName('.mp4')).toBe('.mp4')
  })

  it('fileNameClock is m-ss with minutes past 59', () => {
    expect(fileNameClock(0)).toBe('0-00')
    expect(fileNameClock(75.9)).toBe('1-15')
    expect(fileNameClock(3725)).toBe('62-05')
  })

  it('clipDownloadName is 影片標題_起點_版型 with unsafe characters replaced', () => {
    expect(clipDownloadName('我的直播', 75.4, 'blurred-background', '.mp4')).toBe('我的直播_1-15_模糊背景.mp4')
    expect(clipDownloadName('a/b:c*?"<>|', 0, 'center-crop', '.mp4')).toBe('a_b_c_______0-00_置中裁切.mp4')
    expect(clipDownloadName('   ', 5, 'original', '.srt')).toBe('剪輯_0-05_原比例.srt')
    expect(safeFileNamePart('trailing dots... ')).toBe('trailing dots')
  })
})

describe('normalizeWatchFolders', () => {
  let tmp: string
  beforeAll(async () => {
    tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'gg-api-rules-'))
    await fsp.mkdir(path.join(tmp, 'OBS 錄影'))
    await fsp.writeFile(path.join(tmp, 'file.mp4'), 'x')
  })
  afterAll(async () => {
    await fsp.rm(tmp, { recursive: true, force: true })
  })

  it('resolves, drops blanks and duplicates, strips quotes', async () => {
    const dir = path.join(tmp, 'OBS 錄影')
    expect(await normalizeWatchFolders([dir, ` ${dir}${path.sep} `, '', `"${dir}"`, path.join(dir, '..', 'OBS 錄影')])).toEqual([dir])
    expect(await normalizeWatchFolders([])).toEqual([])
  })

  it('names the bad folder', async () => {
    expect(await statusOfAsync(() => normalizeWatchFolders(['relative/dir']))).toEqual({ statusCode: 400, statusMessage: '「relative/dir」不是完整的資料夾路徑' })
    const missing = path.join(tmp, 'missing')
    expect(await statusOfAsync(() => normalizeWatchFolders([missing]))).toEqual({ statusCode: 400, statusMessage: `找不到資料夾「${missing}」` })
    const file = path.join(tmp, 'file.mp4')
    expect(await statusOfAsync(() => normalizeWatchFolders([file]))).toEqual({ statusCode: 400, statusMessage: `「${file}」不是資料夾` })
  })
})

describe('re-analysis rules', () => {
  /** `version` null = no Analysis of this video has finished yet (a first run). */
  const video = (status: AnalysisStatus, mode: AnalysisMode, version: number | null = null) => ({ analysis: { status, mode, version } })
  const statuses: AnalysisStatus[] = ['queued', 'running', 'done', 'failed']

  it('transcriptReady: a done Analysis, or any highlights-only run', () => {
    for (const status of statuses) {
      expect(transcriptReady(video(status, 'highlights')), status).toBe(true)
      expect(transcriptReady(video(status, 'full')), status).toBe(status === 'done')
    }
  })

  it('transcriptReady: a full re-run that failed (or was cancelled) after an earlier Analysis finished', () => {
    for (const version of [1, 2]) {
      expect(transcriptReady(video('failed', 'full', version)), `v${version}`).toBe(true)
      // queued or running: the Transcript is about to be replaced
      expect(transcriptReady(video('queued', 'full', version))).toBe(false)
      expect(transcriptReady(video('running', 'full', version))).toBe(false)
    }
    // a first Analysis that failed never made a Transcript
    expect(transcriptReady(video('failed', 'full', null))).toBe(false)
    expect(() => requireTranscriptReady(video('failed', 'full', 2), 'export')).not.toThrow()
    expect(() => checkReanalyze(video('failed', 'full', 2), 'highlights', { activeClips: 0, sourceExists: false })).not.toThrow()
    expect(statusOf(() => checkReanalyze(video('failed', 'full', 2), 'full', { activeClips: 1, sourceExists: true }))).toEqual({ statusCode: 409, statusMessage: REANALYZE_CLIPS_BUSY_MESSAGE })
  })

  it('requireTranscriptReady answers a 409 with the route\'s message', () => {
    expect(() => requireTranscriptReady(video('done', 'full'), 'export')).not.toThrow()
    expect(() => requireTranscriptReady(video('failed', 'highlights'), 'editTranscript')).not.toThrow()
    for (const action of Object.keys(NOT_READY_MESSAGES) as Array<keyof typeof NOT_READY_MESSAGES>) {
      expect(statusOf(() => requireTranscriptReady(video('running', 'full'), action))).toEqual({ statusCode: 409, statusMessage: NOT_READY_MESSAGES[action] })
    }
    expect(NOT_READY_MESSAGES.export).toBe('影片分析完成後才能輸出剪輯')
  })

  it('checkReanalyze: 409 while queued or running, for highlights without a Transcript, for full with clips exporting; 422 for full without the source', () => {
    const ok = { activeClips: 0, sourceExists: true }
    for (const mode of ['full', 'highlights'] as const) {
      for (const status of ['queued', 'running'] as const) {
        for (const current of ['full', 'highlights'] as const) {
          expect(statusOf(() => checkReanalyze(video(status, current), mode, ok))).toEqual({ statusCode: 409, statusMessage: REANALYZE_BUSY_MESSAGE })
        }
      }
    }
    expect(() => checkReanalyze(video('done', 'full'), 'highlights', ok)).not.toThrow()
    expect(() => checkReanalyze(video('failed', 'highlights'), 'highlights', ok)).not.toThrow()
    expect(statusOf(() => checkReanalyze(video('failed', 'full'), 'highlights', ok))).toEqual({ statusCode: 409, statusMessage: REANALYZE_NO_TRANSCRIPT_MESSAGE })
    // highlights-only does not need the source file (the loudness is then missing) and ignores clips
    expect(() => checkReanalyze(video('done', 'full'), 'highlights', { activeClips: 2, sourceExists: false })).not.toThrow()

    expect(() => checkReanalyze(video('done', 'full'), 'full', ok)).not.toThrow()
    expect(() => checkReanalyze(video('failed', 'full'), 'full', ok)).not.toThrow()
    expect(() => checkReanalyze(video('failed', 'highlights'), 'full', ok)).not.toThrow()
    expect(statusOf(() => checkReanalyze(video('done', 'full'), 'full', { activeClips: 1, sourceExists: true }))).toEqual({ statusCode: 409, statusMessage: REANALYZE_CLIPS_BUSY_MESSAGE })
    expect(statusOf(() => checkReanalyze(video('done', 'highlights'), 'full', { activeClips: 0, sourceExists: false }))).toEqual({ statusCode: 422, statusMessage: REANALYZE_MISSING_SOURCE_MESSAGE })
  })

  it('checkReanalyze: a YouTube video may run full without its downloaded file (the download step gets it again)', () => {
    const youtube = (status: AnalysisStatus, mode: AnalysisMode) => ({ ...video(status, mode, 2), sourceKind: 'youtube' as const })
    const missing = { activeClips: 0, sourceExists: false }
    expect(() => checkReanalyze(youtube('done', 'full'), 'full', missing)).not.toThrow()
    expect(() => checkReanalyze(youtube('failed', 'full'), 'full', missing)).not.toThrow()
    expect(() => checkReanalyze(youtube('done', 'highlights'), 'highlights', missing)).not.toThrow()
    // the other rules still apply
    expect(statusOf(() => checkReanalyze(youtube('running', 'full'), 'full', missing))).toEqual({ statusCode: 409, statusMessage: REANALYZE_BUSY_MESSAGE })
    expect(statusOf(() => checkReanalyze(youtube('done', 'full'), 'full', { activeClips: 1, sourceExists: false }))).toEqual({ statusCode: 409, statusMessage: REANALYZE_CLIPS_BUSY_MESSAGE })
    // local videos still need the file
    for (const sourceKind of ['watch-folder', 'upload'] as const) {
      expect(statusOf(() => checkReanalyze({ ...video('done', 'full'), sourceKind }, 'full', missing))).toEqual({ statusCode: 422, statusMessage: REANALYZE_MISSING_SOURCE_MESSAGE })
    }
    expect(canTranscribe({ sourceKind: 'youtube' }, false)).toBe(true)
    expect(canTranscribe({ sourceKind: 'upload' }, false)).toBe(false)
    expect(canTranscribe({ sourceKind: 'watch-folder' }, true)).toBe(true)
    expect(canTranscribe({}, false)).toBe(false)
  })

  it('reanalyzeSchema takes full or highlights', () => {
    expect(parseWith(reanalyzeSchema, { mode: 'full' })).toEqual({ mode: 'full' })
    expect(parseWith(reanalyzeSchema, { mode: 'highlights' })).toEqual({ mode: 'highlights' })
    for (const bad of [{}, { mode: 'all' }, { mode: 1 }]) {
      expect(statusOf(() => parseWith(reanalyzeSchema, bad)).statusMessage).toBe('重新分析的方式必須是 full（重新辨識語音並找精華）或 highlights（只重新找精華片段）')
    }
    expect(statusOf(() => parseWith(reanalyzeSchema, null)).statusCode).toBe(400)
  })
})

describe('compilation validation', () => {
  const NOT_OBJECT = { statusCode: 400, statusMessage: '請求內容必須是 JSON 物件' }

  it('createCompilationSchema: the name is optional, whitespace collapsed; blank means the default name', () => {
    expect(parseWith(createCompilationSchema, {})).toEqual({})
    expect(parseWith(createCompilationSchema, { name: '  週末\t精華\n  合集 ' })).toEqual({ name: '週末 精華 合集' })
    expect(parseWith(createCompilationSchema, { name: '   ' })).toEqual({ name: '' })
    expect(statusOf(() => parseWith(createCompilationSchema, { name: 3 }))).toEqual({ statusCode: 400, statusMessage: '合集名稱必須是文字' })
    expect(statusOf(() => parseWith(createCompilationSchema, null))).toEqual(NOT_OBJECT)
  })

  it('limits the name to 100 characters (code points, after collapsing)', () => {
    expect(MAX_COMPILATION_NAME_CHARS).toBe(100)
    expect(parseWith(createCompilationSchema, { name: '精'.repeat(100) }).name).toBe('精'.repeat(100))
    expect(parseWith(createCompilationSchema, { name: '😀'.repeat(100) }).name).toBe('😀'.repeat(100))
    expect(parseWith(createCompilationSchema, { name: `  ${'a'.repeat(100)}    ` }).name).toBe('a'.repeat(100))
    const tooLong = { statusCode: 400, statusMessage: '合集名稱最多 100 字' }
    expect(statusOf(() => parseWith(createCompilationSchema, { name: '精'.repeat(101) }))).toEqual(tooLong)
    expect(statusOf(() => parseWith(updateCompilationSchema, { name: '精'.repeat(101) }))).toEqual(tooLong)
  })

  it('updateCompilationSchema: a non-empty name and/or an order, at least one of them', () => {
    expect(parseWith(updateCompilationSchema, { name: ' 新 名稱 ' })).toEqual({ name: '新 名稱' })
    expect(parseWith(updateCompilationSchema, { order: 'manual' })).toEqual({ order: 'manual' })
    expect(parseWith(updateCompilationSchema, { name: 'x', order: 'chronological' })).toEqual({ name: 'x', order: 'chronological' })
    expect(statusOf(() => parseWith(updateCompilationSchema, {}))).toEqual({ statusCode: 400, statusMessage: '沒有要修改的內容' })
    expect(statusOf(() => parseWith(updateCompilationSchema, { name: ' \n ' }))).toEqual({ statusCode: 400, statusMessage: '合集名稱不能是空的' })
    expect(statusOf(() => parseWith(updateCompilationSchema, { order: 'random' })))
      .toEqual({ statusCode: 400, statusMessage: '排序方式必須是 chronological（依時間）或 manual（手動）' })
    expect(statusOf(() => parseWith(updateCompilationSchema, null))).toEqual(NOT_OBJECT)
  })

  it('addCompilationItemSchema needs a Highlight id', () => {
    expect(parseWith(addCompilationItemSchema, { highlightId: 'h1' })).toEqual({ highlightId: 'h1' })
    for (const bad of [{}, { highlightId: '' }, { highlightId: 5 }]) {
      expect(statusOf(() => parseWith(addCompilationItemSchema, bad)), JSON.stringify(bad)).toEqual({ statusCode: 400, statusMessage: '請指定精華片段' })
    }
    expect(statusOf(() => parseWith(addCompilationItemSchema, null))).toEqual(NOT_OBJECT)
  })

  it('reorderCompilationSchema takes a list of up to 2000 ids', () => {
    expect(parseWith(reorderCompilationSchema, { highlightIds: ['b', 'a'] })).toEqual({ highlightIds: ['b', 'a'] })
    expect(parseWith(reorderCompilationSchema, { highlightIds: [] })).toEqual({ highlightIds: [] })
    expect(parseWith(reorderCompilationSchema, { highlightIds: Array.from({ length: 2000 }, (_, i) => `h${i}`) }).highlightIds).toHaveLength(2000)
    expect(statusOf(() => parseWith(reorderCompilationSchema, {}))).toEqual({ statusCode: 400, statusMessage: '片段順序必須是清單' })
    expect(statusOf(() => parseWith(reorderCompilationSchema, { highlightIds: 'a' }))).toEqual({ statusCode: 400, statusMessage: '片段順序必須是清單' })
    expect(statusOf(() => parseWith(reorderCompilationSchema, { highlightIds: ['a', 1] }))).toEqual({ statusCode: 400, statusMessage: '精華片段編號必須是文字' })
    expect(statusOf(() => parseWith(reorderCompilationSchema, { highlightIds: Array.from({ length: 2001 }, (_, i) => `h${i}`) })))
      .toEqual({ statusCode: 400, statusMessage: '片段太多了' })
  })
})

describe('compilation export rules', () => {
  function item(id: string, videoId: string, videoTitle: string, start: number, end: number): LibraryHighlight {
    return { id, videoId, videoTitle, videoDate: '2026-11-20T00:00:00.000Z', sourceKind: 'upload', start, end, origin: 'analysis', score: 0.8, reason: null }
  }

  function check(entry: LibraryHighlight, fileExists = true, ready = true): ExportCheck {
    return { item: entry, fileExists, transcriptReady: ready }
  }

  function media(fps: number): MediaInfo {
    return { durationSec: 600, width: 1920, height: 1080, fps, videoCodec: 'h264', container: 'mov,mp4,m4a,3gp,3g2,mj2', audioTracks: [] }
  }

  const a = item('h1', 'v1', '週一直播', 10, 12.5)
  const b = item('h2', 'v2', '週二直播', 65.4, 80.9)
  const c = item('h3', 'v1', '週一直播', 100, 115)

  it('compilationExportError: 409 for an empty Compilation, null when every item can be exported', () => {
    const empty = compilationExportError([])!
    expect(empty.statusCode).toBe(409)
    expect(empty.statusMessage).toBe(COMPILATION_EMPTY_MESSAGE)
    expect(COMPILATION_EMPTY_MESSAGE).toBe('合集裡至少要有一段才能輸出')
    expect(compilationExportError([check(a), check(b)])).toBeNull()
  })

  it('compilationExportError: 409 listing the items without a usable Transcript', () => {
    const err = compilationExportError([check(a), check(b, true, false)])!
    expect(err.statusCode).toBe(409)
    expect(err.statusMessage).toBe('有 1 段的影片還沒有可用的逐字稿：\n・「週二直播」1:05 – 1:20')
    expect(err.data).toEqual({ missingFile: [], transcriptNotReady: ['h2'] })
  })

  it('compilationExportError: 422 when any video file is missing, missing files listed first', () => {
    const err = compilationExportError([check(a, false), check(b, true, false), check(c, false, false)])!
    expect(err.statusCode).toBe(422)
    expect(err.statusMessage).toBe([
      '有 2 段找不到影片檔：',
      '・「週一直播」0:10 – 0:12',
      '・「週一直播」1:40 – 1:55',
      '有 2 段的影片還沒有可用的逐字稿：',
      '・「週二直播」1:05 – 1:20',
      '・「週一直播」1:40 – 1:55',
    ].join('\n'))
    expect(err.data).toEqual({ missingFile: ['h1', 'h3'], transcriptNotReady: ['h2', 'h3'] })
  })

  it('compilationSnapshot: 60 fps when a source is faster than 30, offsets in whole frames, the canvas of the Layout and the chapters', () => {
    const fpsOf: Record<string, number> = { v1: 30, v2: 59.94 }
    const snapshot = compilationSnapshot('cmp1', [a, b, c], videoId => media(fpsOf[videoId]!), { layout: 'original', burnSubtitles: false })
    // 2.5 s = 150 frames, 15.5 s = 930 frames, 15 s = 900 frames at 60 fps
    expect(snapshot).toEqual({
      compilationId: 'cmp1',
      layout: 'original',
      burnSubtitles: false,
      width: 1920,
      height: 1080,
      fps: 60,
      durationSec: 1980 / 60,
      segments: [
        { highlightId: 'h1', videoId: 'v1', videoTitle: '週一直播', start: 10, end: 12.5, offset: 0 },
        { highlightId: 'h2', videoId: 'v2', videoTitle: '週二直播', start: 65.4, end: 80.9, offset: 150 / 60 },
        { highlightId: 'h3', videoId: 'v1', videoTitle: '週一直播', start: 100, end: 115, offset: 1080 / 60 },
      ],
      chapters: '00:00 週一直播\n00:02 週二直播\n00:18 週一直播\n',
    })
  })

  it('compilationSnapshot: 30 fps and the vertical canvas; a video without MediaInfo counts as 30 fps', () => {
    const short = item('h4', 'v3', '短片', 0, 1.51)
    const snapshot = compilationSnapshot('cmp2', [short, a], videoId => (videoId === 'v1' ? media(25) : null), { layout: 'center-crop', burnSubtitles: true })
    expect(snapshot).toMatchObject({ compilationId: 'cmp2', layout: 'center-crop', burnSubtitles: true, width: 1080, height: 1920, fps: 30 })
    // 1.51 s rounds to 45 frames at 30 fps
    expect(snapshot.segments.map(s => s.offset)).toEqual([0, 45 / 30])
    expect(snapshot.durationSec).toBe(120 / 30)
    expect(snapshot.chapters).toBe('00:00 短片\n00:01 週一直播\n')
  })

  it('isActive: queued and running compilation clips', () => {
    expect(isActive({ status: 'queued' })).toBe(true)
    expect(isActive({ status: 'running' })).toBe(true)
    expect(isActive({ status: 'done' })).toBe(false)
    expect(isActive({ status: 'failed' })).toBe(false)
  })

  it('download names: 合集名稱_版型 and 合集名稱_章節.txt, unsafe characters replaced, 合集 when the name is unusable', () => {
    expect(compilationDownloadName('週末 精華', 'original', '.mp4')).toBe('週末 精華_原比例.mp4')
    expect(compilationDownloadName('a/b:c', 'center-crop', '.srt')).toBe('a_b_c_置中裁切.srt')
    expect(compilationDownloadName('   ', 'blurred-background', '.mp4')).toBe('合集_模糊背景.mp4')
    expect(chaptersDownloadName('合集 2026-11-28')).toBe('合集 2026-11-28_章節.txt')
    expect(chaptersDownloadName('...')).toBe('合集_章節.txt')
    expect(safeFileNamePart('tab\there\u0007', '合集')).toBe('tab_here_')
    expect(safeFileNamePart('', '合集')).toBe('合集')
    expect(safeFileNamePart('')).toBe('剪輯')
  })
})

describe('re-analysis with compilation clips', () => {
  const video = { analysis: { status: 'done' as AnalysisStatus, mode: 'full' as AnalysisMode, version: 1 } }

  it('a full re-analysis waits for queued or running compilation clips that use the video; highlights-only does not', () => {
    expect(REANALYZE_COMPILATION_CLIPS_BUSY_MESSAGE).toBe('有包含這支影片的合集剪輯在排隊或輸出中，請等輸出完成再重新辨識語音')
    expect(statusOf(() => checkReanalyze(video, 'full', { activeClips: 0, activeCompilationClips: 1, sourceExists: true })))
      .toEqual({ statusCode: 409, statusMessage: REANALYZE_COMPILATION_CLIPS_BUSY_MESSAGE })
    expect(() => checkReanalyze(video, 'highlights', { activeClips: 0, activeCompilationClips: 3, sourceExists: true })).not.toThrow()
    expect(() => checkReanalyze(video, 'full', { activeClips: 0, activeCompilationClips: 0, sourceExists: true })).not.toThrow()
    expect(() => checkReanalyze(video, 'full', { activeClips: 0, sourceExists: true })).not.toThrow()
  })

  it('names the video\'s own clips first when both are busy', () => {
    expect(statusOf(() => checkReanalyze(video, 'full', { activeClips: 1, activeCompilationClips: 1, sourceExists: true })))
      .toEqual({ statusCode: 409, statusMessage: REANALYZE_CLIPS_BUSY_MESSAGE })
  })
})

describe('missingFileMessage', () => {
  it('names the downloaded file for YouTube and the original for local videos', () => {
    expect(missingFileMessage({ sourceKind: 'watch-folder' }, 'export')).toBe('找不到原始影片檔，無法輸出剪輯')
    expect(missingFileMessage({ sourceKind: 'upload' }, 'export')).toBe('找不到原始影片檔，無法輸出剪輯')
    expect(missingFileMessage({ sourceKind: 'youtube' }, 'export')).toBe('找不到下載的影片檔，無法輸出剪輯')
    expect(missingFileMessage({ sourceKind: 'watch-folder' }, 'media')).toBe('找不到原始影片檔，可能已被移動或刪除')
    expect(missingFileMessage({ sourceKind: 'youtube' }, 'media')).toBe('找不到下載的影片檔，可能已被刪除')
  })
})

describe('ollamaInfo (GET /api/system)', () => {
  it('reports ready, model-missing and outdated from the fake Ollama, and disabled without a request', async () => {
    const fake = await startFakeOllama({ version: '0.40.15' })
    try {
      const config = { url: fake.url, model: 'qwen3.5:9b' }
      expect(await ollamaInfo(config)).toEqual({ url: fake.url, model: 'qwen3.5:9b', status: 'ready', version: '0.40.15' })
      fake.setScenario('model-missing')
      expect(await ollamaInfo(config)).toMatchObject({ status: 'model-missing', version: '0.40.15' })
      fake.setScenario('old-version')
      expect(await ollamaInfo(config)).toMatchObject({ status: 'outdated', version: '0.20.0' })
      fake.requests.length = 0
      expect(await ollamaInfo({ url: null, model: 'qwen3.5:9b' })).toEqual({ url: null, model: 'qwen3.5:9b', status: 'disabled', version: null })
      expect(fake.requests).toEqual([])
    }
    finally {
      await fake.close()
    }
  })

  it('is unreachable, within the timeout, when nothing answers or the port is closed', async () => {
    // accepts connections but never answers
    const silent = net.createServer(() => {})
    await new Promise<void>(resolve => silent.listen(0, '127.0.0.1', resolve))
    const { port } = silent.address() as net.AddressInfo
    try {
      const started = Date.now()
      expect(await ollamaInfo({ url: `http://127.0.0.1:${port}`, model: 'm' }, { timeoutMs: 300 })).toEqual({
        url: `http://127.0.0.1:${port}`, model: 'm', status: 'unreachable', version: null,
      })
      expect(Date.now() - started).toBeLessThan(2000)
    }
    finally {
      silent.close()
    }
    expect((await ollamaInfo({ url: `http://127.0.0.1:${port}`, model: 'm' })).status).toBe('unreachable')
    expect((await ollamaInfo({ url: 'http://127.0.0.1:1', model: 'm' }, { fetch: () => Promise.reject(new Error('boom')) })).status).toBe('unreachable')
  })
})
