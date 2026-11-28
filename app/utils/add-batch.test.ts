import { describe, expect, it, vi } from 'vitest'
import type { AddVideoBody, MediaInfo, SourceVideo, UploadResult, WatchFolderFile, YoutubeInfo } from '../../shared/types/domain'
import { PLAYLIST_OR_CHANNEL_MESSAGE } from '../../shared/utils/youtube-url'
import {
  type AddBatchDeps, addOrder, type BatchFile, type BatchSource, createAddBatch, NO_AUDIO_MESSAGE, parseYoutubeLines,
} from './add-batch'
import type { UploadHandle } from './upload'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** Lets pending promise callbacks run. */
const flush = () => new Promise(resolve => setTimeout(resolve, 0))

function media(tracks = 1): MediaInfo {
  return {
    durationSec: 60,
    width: 1920,
    height: 1080,
    fps: 60,
    videoCodec: 'h264',
    container: 'matroska',
    audioTracks: Array.from({ length: tracks }, (_, index) => ({ index, codec: 'aac', channels: 2, language: null, title: null })),
  }
}

function folderFile(name: string, modifiedAt: string, inLibrary = false): WatchFolderFile {
  return { path: `C:\\rec\\${name}`, name, folder: 'C:\\rec', sizeBytes: 1000, modifiedAt, inLibrary }
}

function batchFile(name: string, lastModified: number, size = 100): BatchFile {
  return Object.assign(new Blob([new Uint8Array(size)]), { name, lastModified })
}

function youtubeInfo(id: string, overrides: Partial<YoutubeInfo> = {}): YoutubeInfo {
  return {
    id,
    url: `https://www.youtube.com/watch?v=${id}`,
    title: `影片 ${id}`,
    channel: '頻道',
    durationSec: 60,
    liveStatus: 'not_live',
    uploadDate: '2026-11-01',
    chatAvailable: false,
    heatmapAvailable: false,
    languageHint: null,
    inLibraryVideoId: null,
    ...overrides,
  }
}

function video(id: string): SourceVideo {
  return { id } as SourceVideo
}

function httpError(statusCode: number, statusMessage: string) {
  return Object.assign(new Error(statusMessage), { statusCode, data: { statusMessage } })
}

/** Deps whose answers the test controls; every call is recorded. */
function fakeDeps(overrides: Partial<AddBatchDeps> = {}) {
  const added: AddVideoBody[] = []
  const deleted: string[] = []
  const uploads: { file: BatchFile, progress: (l: number, t: number) => void, done: ReturnType<typeof deferred<UploadResult>>, aborted: boolean }[] = []
  const deps: AddBatchDeps = {
    probeFile: vi.fn(async () => media()),
    probeYoutube: vi.fn(async (url: string) => youtubeInfo(new URL(url).searchParams.get('v')!)),
    upload: vi.fn((file: BatchFile, progress: (l: number, t: number) => void): UploadHandle<UploadResult> => {
      const done = deferred<UploadResult>()
      const entry = { file, progress, done, aborted: false }
      uploads.push(entry)
      return {
        promise: done.promise,
        abort: () => {
          entry.aborted = true
          done.reject(Object.assign(new Error('Upload aborted'), { name: 'AbortError' }))
        },
      }
    }),
    deleteUpload: vi.fn(async (id: string) => {
      deleted.push(id)
    }),
    addVideo: vi.fn(async (body: AddVideoBody) => {
      added.push(body)
      return video(`v${added.length}`)
    }),
    ...overrides,
  }
  return { deps, added, deleted, uploads }
}

describe('parseYoutubeLines', () => {
  it('keeps one line per video, with the reason for lines that cannot be used', () => {
    const parsed = parseYoutubeLines([
      'https://youtu.be/ggVodChat01?si=x',
      '',
      '   ',
      'https://www.youtube.com/playlist?list=PL1234567890abcdef',
      'https://www.youtube.com/watch?v=ggVodChat01',
      'not a link',
      'https://www.youtube.com/watch?v=ggNoChat001\r',
    ].join('\n'))
    expect(parsed).toEqual({
      lines: [
        { ok: true, input: 'https://youtu.be/ggVodChat01?si=x', id: 'ggVodChat01', url: 'https://www.youtube.com/watch?v=ggVodChat01' },
        { ok: false, input: 'https://www.youtube.com/playlist?list=PL1234567890abcdef', message: PLAYLIST_OR_CHANNEL_MESSAGE },
        { ok: false, input: 'not a link', message: '這不是 YouTube 影片連結' },
        { ok: true, input: 'https://www.youtube.com/watch?v=ggNoChat001', id: 'ggNoChat001', url: 'https://www.youtube.com/watch?v=ggNoChat001' },
      ],
      valid: 2,
      invalid: 2,
      duplicates: 1,
    })
    expect(parseYoutubeLines('  \n ')).toEqual({ lines: [], valid: 0, invalid: 0, duplicates: 0 })
  })
})

describe('addOrder', () => {
  it('is oldest Video Date first, unknown dates last, ties as listed', () => {
    const rows = [
      { name: 'c', videoDate: '2026-11-03T00:00:00.000Z' },
      { name: 'none', videoDate: null },
      { name: 'a', videoDate: '2026-11-01T00:00:00.000Z' },
      { name: 'b1', videoDate: '2026-11-02T00:00:00.000Z' },
      { name: 'b2', videoDate: '2026-11-02T00:00:00.000Z' },
      { name: 'broken', videoDate: 'x' },
    ]
    expect(addOrder(rows).map(r => r.name)).toEqual(['a', 'b1', 'b2', 'c', 'none', 'broken'])
  })
})

describe('createAddBatch', () => {
  it('reads Watch Folder files, skips the ones in the Library and adds the rest oldest first', async () => {
    const { deps, added } = fakeDeps()
    const batch = createAddBatch(deps)
    const sources: BatchSource[] = [
      { kind: 'watch-folder', file: folderFile('new.mkv', '2026-11-20T10:00:00.000Z') },
      { kind: 'watch-folder', file: folderFile('old.mkv', '2026-11-18T10:00:00.000Z') },
      { kind: 'watch-folder', file: folderFile('dup.mkv', '2026-11-01T10:00:00.000Z', true) },
    ]
    await batch.start(sources)
    expect(batch.rows.map(r => [r.name, r.status])).toEqual([['new.mkv', 'ready'], ['old.mkv', 'ready'], ['dup.mkv', 'in-library']])
    expect(deps.probeFile).toHaveBeenCalledTimes(2)
    expect(batch.readyCount).toBe(2)
    expect(batch.canSubmit).toBe(true)

    batch.setLanguage(batch.rows[0]!.key, 'en')
    const result = await batch.submit()
    expect(added).toEqual([
      { sourceKind: 'watch-folder', filePath: 'C:\\rec\\old.mkv', language: 'zh', audioTrack: 0 },
      { sourceKind: 'watch-folder', filePath: 'C:\\rec\\new.mkv', language: 'en', audioTrack: 0 },
    ])
    expect(result).toEqual({ added: [video('v1'), video('v2')], inLibrary: 0, failed: 0 })
    expect(batch.rows.map(r => [r.name, r.status, r.videoId])).toEqual([['new.mkv', 'added', 'v2'], ['old.mkv', 'added', 'v1'], ['dup.mkv', 'in-library', null]])
    expect(batch.canSubmit).toBe(false)
  })

  it('marks files without audio and unreadable files as failed without stopping the others', async () => {
    const probeFile = vi.fn(async (p: string) => {
      if (p.endsWith('silent.mkv')) return media(0)
      if (p.endsWith('broken.mkv')) throw httpError(422, '無法讀取這個影片檔：格式不支援')
      return media(2)
    })
    const { deps } = fakeDeps({ probeFile })
    const batch = createAddBatch(deps)
    await batch.start(['ok.mkv', 'silent.mkv', 'broken.mkv'].map(name => ({ kind: 'watch-folder' as const, file: folderFile(name, '2026-11-01T00:00:00.000Z') })))
    expect(batch.rows.map(r => [r.name, r.status, r.error])).toEqual([
      ['ok.mkv', 'ready', null],
      ['silent.mkv', 'failed', NO_AUDIO_MESSAGE],
      ['broken.mkv', 'failed', '無法讀取這個影片檔：格式不支援'],
    ])
    // two audio tracks: the analysis track can be chosen, only among the file's tracks
    const ok = batch.rows[0]!
    batch.setAudioTrack(ok.key, 1)
    batch.setAudioTrack(ok.key, 5)
    expect(batch.rows[0]!.audioTrack).toBe(1)
    expect(batch.canSubmit).toBe(true)
  })

  it('reads YouTube links: the title, the language hint, the upload date order, and videos already in the Library', async () => {
    const probeYoutube = vi.fn(async (url: string) => {
      const id = new URL(url).searchParams.get('v')!
      if (id === 'ggEnglish01') return youtubeInfo(id, { languageHint: 'en', uploadDate: '2026-10-01' })
      if (id === 'ggInLib0001') return youtubeInfo(id, { inLibraryVideoId: 'existing' })
      if (id === 'ggPrivate01') throw httpError(422, '這是私人影片，無法下載')
      return youtubeInfo(id)
    })
    const { deps, added } = fakeDeps({ probeYoutube })
    const batch = createAddBatch(deps)
    const { lines } = parseYoutubeLines([
      'https://youtu.be/ggVodChat01',
      'https://www.youtube.com/watch?v=ggEnglish01',
      'https://www.youtube.com/watch?v=ggInLib0001',
      'https://www.youtube.com/watch?v=ggPrivate01',
      'https://www.youtube.com/@channel',
    ].join('\n'))
    await batch.start(lines.map(line => ({ kind: 'youtube' as const, line })))
    expect(batch.rows.map(r => [r.name, r.status, r.language, r.error])).toEqual([
      ['影片 ggVodChat01', 'ready', 'zh', null],
      ['影片 ggEnglish01', 'ready', 'en', null],
      ['影片 ggInLib0001', 'in-library', 'zh', '這支影片已在影片庫'],
      ['https://www.youtube.com/watch?v=ggPrivate01', 'failed', 'zh', '這是私人影片，無法下載'],
      ['https://www.youtube.com/@channel', 'failed', 'zh', PLAYLIST_OR_CHANNEL_MESSAGE],
    ])
    expect(batch.rows[2]!.videoId).toBe('existing')
    // the invalid line was never sent
    expect(probeYoutube).toHaveBeenCalledTimes(4)

    await batch.submit()
    // the older upload date first
    expect(added).toEqual([
      { sourceKind: 'youtube', youtubeUrl: 'https://www.youtube.com/watch?v=ggEnglish01', language: 'en', audioTrack: 0 },
      { sourceKind: 'youtube', youtubeUrl: 'https://www.youtube.com/watch?v=ggVodChat01', language: 'zh', audioTrack: 0 },
    ])
  })

  it('keeps a language picked before the YouTube language hint arrives', async () => {
    const answer = deferred<YoutubeInfo>()
    const { deps } = fakeDeps({ probeYoutube: vi.fn(() => answer.promise) })
    const batch = createAddBatch(deps)
    const { lines } = parseYoutubeLines('https://youtu.be/ggEnglish01')
    const started = batch.start(lines.map(line => ({ kind: 'youtube' as const, line })))
    expect(batch.rows[0]!.status).toBe('preparing')
    expect(batch.canSubmit).toBe(false)
    batch.applyLanguage('zh')
    answer.resolve(youtubeInfo('ggEnglish01', { languageHint: 'en' }))
    await started
    expect(batch.rows[0]).toMatchObject({ status: 'ready', language: 'zh' })
  })

  it('reads a few at a time', async () => {
    let running = 0
    let most = 0
    const probeFile = vi.fn(async () => {
      running++
      most = Math.max(most, running)
      await flush()
      running--
      return media()
    })
    const { deps } = fakeDeps({ probeFile, readConcurrency: 2 })
    const batch = createAddBatch(deps)
    await batch.start(Array.from({ length: 5 }, (_, i) => ({ kind: 'watch-folder' as const, file: folderFile(`${i}.mkv`, '2026-11-01T00:00:00.000Z') })))
    expect(probeFile).toHaveBeenCalledTimes(5)
    expect(most).toBe(2)
  })

  it('uploads one file at a time with progress; 加入 waits until every upload is done', async () => {
    const { deps, uploads, added } = fakeDeps()
    const batch = createAddBatch(deps)
    const started = batch.start([
      { kind: 'upload', file: batchFile('b.mp4', Date.UTC(2026, 10, 2), 200) },
      { kind: 'upload', file: batchFile('a.mp4', Date.UTC(2026, 10, 1), 100) },
    ])
    expect(uploads).toHaveLength(1)
    expect(batch.rows.map(r => r.status)).toEqual(['preparing', 'waiting'])
    expect(batch.uploading).toBe(true)
    expect(batch.needsDiscardConfirm).toBe(true)

    uploads[0]!.progress(50, 200)
    expect(batch.rows[0]).toMatchObject({ loaded: 50, total: 200 })
    uploads[0]!.done.resolve({ uploadId: 'u-b', fileName: 'b.mp4', media: media() })
    await flush()
    expect(batch.rows[0]).toMatchObject({ status: 'ready', loaded: 200 })
    expect(uploads).toHaveLength(2)
    expect(batch.canSubmit).toBe(false)

    uploads[1]!.done.resolve({ uploadId: 'u-a', fileName: 'a.mp4', media: media() })
    await started
    expect(batch.uploading).toBe(false)
    // uploaded but not added yet: closing would still throw them away
    expect(batch.needsDiscardConfirm).toBe(true)
    expect(batch.canSubmit).toBe(true)

    await batch.submit()
    expect(added.map(b => b.uploadId)).toEqual(['u-a', 'u-b'])
    expect(batch.needsDiscardConfirm).toBe(false)
  })

  it('a failed upload shows why and the next one still goes', async () => {
    const { deps, uploads } = fakeDeps()
    const batch = createAddBatch(deps)
    const started = batch.start([
      { kind: 'upload', file: batchFile('bad.mp4', Date.UTC(2026, 10, 1)) },
      { kind: 'upload', file: batchFile('good.mp4', Date.UTC(2026, 10, 2)) },
    ])
    uploads[0]!.done.reject(httpError(422, '無法讀取這個影片檔：壞掉了'))
    await flush()
    uploads[1]!.done.resolve({ uploadId: 'u-good', fileName: 'good.mp4', media: media() })
    await started
    expect(batch.rows.map(r => [r.status, r.error])).toEqual([['failed', '無法讀取這個影片檔：壞掉了'], ['ready', null]])
  })

  it('discard cancels the running upload and deletes finished uploads that were not added', async () => {
    const { deps, uploads, deleted } = fakeDeps()
    const batch = createAddBatch(deps)
    void batch.start([
      { kind: 'upload', file: batchFile('done.mp4', 1_700_000_000_000) },
      { kind: 'upload', file: batchFile('running.mp4', 1_700_000_000_000) },
      { kind: 'upload', file: batchFile('waiting.mp4', 1_700_000_000_000) },
    ])
    uploads[0]!.done.resolve({ uploadId: 'u-done', fileName: 'done.mp4', media: media() })
    await flush()
    expect(uploads).toHaveLength(2)

    await batch.discard()
    expect(uploads[1]!.aborted).toBe(true)
    expect(deleted).toEqual(['u-done'])
    expect(batch.rows).toEqual([])
    await flush()
    // the waiting file is never uploaded
    expect(uploads).toHaveLength(2)
    expect(batch.needsDiscardConfirm).toBe(false)
  })

  it('an upload that finishes after the batch was discarded is deleted', async () => {
    const neverAborts = deferred<UploadResult>()
    const { deps, deleted } = fakeDeps({ upload: vi.fn(() => ({ promise: neverAborts.promise, abort: () => {} })) })
    const batch = createAddBatch(deps)
    const started = batch.start([{ kind: 'upload', file: batchFile('late.mp4', 1_700_000_000_000) }])
    await batch.discard()
    neverAborts.resolve({ uploadId: 'u-late', fileName: 'late.mp4', media: media() })
    await started
    expect(deleted).toEqual(['u-late'])
  })

  it('removing a row cancels or deletes its upload', async () => {
    const { deps, uploads, deleted } = fakeDeps()
    const batch = createAddBatch(deps)
    const started = batch.start([
      { kind: 'upload', file: batchFile('a.mp4', 1_700_000_000_000) },
      { kind: 'upload', file: batchFile('b.mp4', 1_700_000_000_000) },
    ])
    uploads[0]!.done.resolve({ uploadId: 'u-a', fileName: 'a.mp4', media: media() })
    await flush()
    await batch.remove(batch.rows[0]!.key)
    expect(deleted).toEqual(['u-a'])
    await batch.remove(batch.rows[0]!.key)
    expect(uploads[1]!.aborted).toBe(true)
    await started
    expect(batch.rows).toEqual([])
  })

  it('a 409 while adding marks the row as already in the Library; other errors fail the row; the rest are added', async () => {
    const addVideo = vi.fn(async (body: AddVideoBody) => {
      if (body.filePath?.endsWith('dup.mkv')) throw httpError(409, '這個影片檔已經在影片庫裡了')
      if (body.filePath?.endsWith('gone.mkv')) throw httpError(404, '找不到這個影片檔，可能已被移動或刪除')
      return video('v-ok')
    })
    const { deps } = fakeDeps({ addVideo })
    const batch = createAddBatch(deps)
    await batch.start(['dup.mkv', 'gone.mkv', 'ok.mkv'].map((name, i) => ({ kind: 'watch-folder' as const, file: folderFile(name, `2026-11-0${i + 1}T00:00:00.000Z`) })))
    const result = await batch.submit()
    expect(result).toEqual({ added: [video('v-ok')], inLibrary: 1, failed: 1 })
    expect(batch.rows.map(r => [r.status, r.error])).toEqual([
      ['in-library', '這個影片檔已經在影片庫裡了'],
      ['failed', '找不到這個影片檔，可能已被移動或刪除'],
      ['added', null],
    ])
    expect(batch.submitted).toBe(true)
  })

  it('「重試」 reads a failed row again; links that cannot be used and files without audio cannot be retried', async () => {
    let calls = 0
    const probeYoutube = vi.fn(async (url: string) => {
      calls++
      if (calls === 1) throw httpError(422, 'YouTube 暫時拒絕這台電腦的連線，請過一段時間再按「重試」')
      return youtubeInfo(new URL(url).searchParams.get('v')!)
    })
    const { deps } = fakeDeps({ probeYoutube })
    const batch = createAddBatch(deps)
    const { lines } = parseYoutubeLines(['https://youtu.be/ggVodChat01', 'https://www.youtube.com/@channel'].join('\n'))
    await batch.start(lines.map(line => ({ kind: 'youtube' as const, line })))
    expect(batch.rows.map(r => [r.status, r.retryable])).toEqual([['failed', true], ['failed', false]])
    await batch.retry(batch.rows[1]!.key)
    expect(probeYoutube).toHaveBeenCalledTimes(1)
    await batch.retry(batch.rows[0]!.key)
    expect(batch.rows[0]).toMatchObject({ status: 'ready', error: null, retryable: false, name: '影片 ggVodChat01' })
  })

  it('a failed upload can be uploaded again, after the uploads still queued', async () => {
    const { deps, uploads } = fakeDeps()
    const batch = createAddBatch(deps)
    const started = batch.start([
      { kind: 'upload', file: batchFile('a.mp4', 1_700_000_000_000) },
      { kind: 'upload', file: batchFile('b.mp4', 1_700_000_000_000) },
    ])
    uploads[0]!.done.reject(new Error('Upload network error'))
    await flush()
    expect(batch.rows[0]).toMatchObject({ status: 'failed', retryable: true })
    const retried = batch.retry(batch.rows[0]!.key)
    // b.mp4 is uploading: a.mp4 waits for it
    expect(batch.rows[0]!.status).toBe('waiting')
    expect(uploads).toHaveLength(2)
    uploads[1]!.done.resolve({ uploadId: 'u-b', fileName: 'b.mp4', media: media() })
    await flush()
    expect(uploads).toHaveLength(3)
    expect(uploads[2]!.file.name).toBe('a.mp4')
    uploads[2]!.done.resolve({ uploadId: 'u-a', fileName: 'a.mp4', media: media() })
    await Promise.all([started, retried])
    expect(batch.rows.map(r => r.status)).toEqual(['ready', 'ready'])
  })

  it('picked files that are not videos are listed as failed and not uploaded', async () => {
    const { deps, uploads } = fakeDeps()
    const batch = createAddBatch(deps)
    await batch.start([
      { kind: 'upload', file: batchFile('notes.txt', 1_700_000_000_000), error: '「notes.txt」看起來不是影片檔' },
    ])
    expect(uploads).toHaveLength(0)
    expect(batch.rows[0]).toMatchObject({ status: 'failed', error: '「notes.txt」看起來不是影片檔', retryable: false })
    expect(batch.needsDiscardConfirm).toBe(false)
  })

  it('an uploaded file that cannot be added (no audio) is deleted without asking', async () => {
    const { deps, uploads, deleted } = fakeDeps()
    const batch = createAddBatch(deps)
    const started = batch.start([{ kind: 'upload', file: batchFile('silent.mp4', 1_700_000_000_000) }])
    uploads[0]!.done.resolve({ uploadId: 'u-silent', fileName: 'silent.mp4', media: media(0) })
    await started
    expect(batch.rows[0]).toMatchObject({ status: 'failed', error: NO_AUDIO_MESSAGE, retryable: false })
    expect(batch.needsDiscardConfirm).toBe(false)
    await batch.discard()
    expect(deleted).toEqual(['u-silent'])
  })

  it('applies a language to every row that can still change', async () => {
    const { deps } = fakeDeps()
    const batch = createAddBatch(deps)
    await batch.start([
      { kind: 'watch-folder', file: folderFile('a.mkv', '2026-11-01T00:00:00.000Z') },
      { kind: 'watch-folder', file: folderFile('b.mkv', '2026-11-01T00:00:00.000Z', true) },
    ])
    batch.applyLanguage('en')
    expect(batch.rows.map(r => r.language)).toEqual(['en', 'zh'])
  })
})
