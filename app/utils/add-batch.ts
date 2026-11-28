// 「加入影片」 batches (design.md「加入影片」→「批次加入」): the picked files or links become rows that are read
// in the background (Watch Folder files and YouTube links probed a few at a time, uploads sent one at a
// time), get a language and audio track, then are added one by one, oldest Video Date first, so the
// Analysis queue runs in that order. No Nuxt here, only Vue's reactive(), so it is unit-tested directly.
import { reactive } from 'vue'
import type {
  AddVideoBody, Language, MediaInfo, SourceKind, SourceVideo, UploadResult, WatchFolderFile, YoutubeInfo,
} from '../../shared/types/domain'
import { videoDateFromMtime, videoDateFromUploadDate } from '../../shared/utils/video-date'
import { parseYoutubeUrl } from '../../shared/utils/youtube-url'
import { describeApiError } from './api-error'
import type { UploadableFile, UploadHandle } from './upload'
import { languageFromHint, youtubeAddBody } from './youtube'

export const NO_AUDIO_MESSAGE = '這支影片沒有音軌，沒有聲音就無法產生逐字稿'
/** Watch Folder probes and YouTube reads that run at once (uploads always go one at a time). */
export const DEFAULT_READ_CONCURRENCY = 3

/** A file from the upload picker (a browser File: its lastModified is the Video Date). */
export type BatchFile = UploadableFile & { lastModified: number }

/** One non-empty line of the YouTube box: a link to read, or why it cannot be used. */
export type YoutubeLine =
  | { ok: true, input: string, id: string, url: string }
  | { ok: false, input: string, message: string }

export interface ParsedYoutubeLines {
  /** In typed order; a later line with the same video as an earlier one is left out. */
  lines: YoutubeLine[]
  valid: number
  invalid: number
  /** Lines left out because an earlier line is the same video. */
  duplicates: number
}

/** The YouTube box, one link per line, checked with the parser the server uses. */
export function parseYoutubeLines(text: string): ParsedYoutubeLines {
  const seen = new Set<string>()
  const lines: YoutubeLine[] = []
  let duplicates = 0
  for (const raw of text.split(/\r?\n/)) {
    const input = raw.trim()
    if (!input) continue
    const parsed = parseYoutubeUrl(input)
    if (!parsed.ok) {
      lines.push({ ok: false, input, message: parsed.message })
      continue
    }
    if (seen.has(parsed.id)) {
      duplicates++
      continue
    }
    seen.add(parsed.id)
    lines.push({ ok: true, input, id: parsed.id, url: parsed.url })
  }
  const valid = lines.filter(l => l.ok).length
  return { lines, valid, invalid: lines.length - valid, duplicates }
}

export type BatchSource =
  | { kind: 'watch-folder', file: WatchFolderFile }
  /** `error`: a picked file that will not be uploaded (not a video), shown as a failed row. */
  | { kind: 'upload', file: BatchFile, error?: string }
  | { kind: 'youtube', line: YoutubeLine }

export type BatchRowStatus =
  /** Queued to be read (uploads wait for the one before). */
  | 'waiting'
  /** Being probed, read from YouTube or uploaded. */
  | 'preparing'
  | 'ready'
  /** Already in the Library: skipped. */
  | 'in-library'
  /** Cannot be read or added; `error` says why. */
  | 'failed'
  | 'adding'
  | 'added'

export interface BatchRow {
  key: string
  kind: SourceKind
  /** File name; for YouTube the title once read (the link before). */
  name: string
  status: BatchRowStatus
  error: string | null
  /** A failed read or upload that 「重試」 can run again (the YouTube error texts say 按「重試」). */
  retryable: boolean
  /** Upload progress in bytes. */
  loaded: number
  total: number
  sizeBytes: number | null
  media: MediaInfo | null
  file: WatchFolderFile | null
  upload: UploadResult | null
  youtube: YoutubeInfo | null
  language: Language
  /** Set once the user picked the language, so a YouTube language hint arriving later does not undo it. */
  languageChosen: boolean
  audioTrack: number
  /** Video Date (ISO) used for the adding order; null when unknown (added last). */
  videoDate: string | null
  /** The Library video this row already is (in-library) or became (added); null when unknown. */
  videoId: string | null
}

export interface AddBatchDeps {
  probeFile: (filePath: string) => Promise<MediaInfo>
  probeYoutube: (url: string) => Promise<YoutubeInfo>
  upload: (file: BatchFile, onProgress: (loaded: number, total: number) => void) => UploadHandle<UploadResult>
  /** DELETE /api/uploads/:id: an upload that will not be added. */
  deleteUpload: (uploadId: string) => Promise<unknown>
  addVideo: (body: AddVideoBody) => Promise<SourceVideo>
  readConcurrency?: number
}

export interface SubmitResult {
  added: SourceVideo[]
  /** Rows that turned out to be in the Library already (409). */
  inLibrary: number
  failed: number
}

const ACTIVE: ReadonlySet<BatchRowStatus> = new Set(['waiting', 'preparing'])
/** Rows whose language / audio track can still change. */
const EDITABLE: ReadonlySet<BatchRowStatus> = new Set(['waiting', 'preparing', 'ready', 'failed'])

/** Rows in adding order: oldest Video Date first, unknown dates last, otherwise as listed. */
export function addOrder<T extends Pick<BatchRow, 'videoDate'>>(rows: readonly T[]): T[] {
  const time = (row: T) => {
    const ms = row.videoDate ? Date.parse(row.videoDate) : Number.NaN
    return Number.isNaN(ms) ? Number.POSITIVE_INFINITY : ms
  }
  return rows.map((row, index) => ({ row, index, t: time(row) }))
    .sort((a, b) => (a.t === b.t ? a.index - b.index : a.t < b.t ? -1 : 1))
    .map(x => x.row)
}

/** POST /api/videos body of a ready row. */
export function rowAddBody(row: BatchRow): AddVideoBody {
  if (row.kind === 'watch-folder' && row.file) {
    return { sourceKind: 'watch-folder', filePath: row.file.path, language: row.language, audioTrack: row.audioTrack }
  }
  if (row.kind === 'upload' && row.upload) {
    return { sourceKind: 'upload', uploadId: row.upload.uploadId, language: row.language, audioTrack: row.audioTrack }
  }
  if (row.kind === 'youtube' && row.youtube) return youtubeAddBody(row.youtube, row.language)
  throw new Error(`row ${row.key} is not ready to add`)
}

async function runPool<T>(items: readonly T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const lane = async () => {
    while (next < items.length) await worker(items[next++]!)
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, lane))
}

export function createAddBatch(deps: AddBatchDeps) {
  const sources = new Map<string, BatchSource>()
  const handles = new Map<string, UploadHandle<UploadResult>>()
  /** Bumped by start / discard: answers for an older batch are dropped (and their uploads deleted). */
  let generation = 0
  let seq = 0

  const state = reactive({
    rows: [] as BatchRow[],
    submitting: false,
    /** Set by the first submit: what is left unadded afterwards failed, closing needs no confirmation. */
    submitted: false,
  })

  /** The live (reactive) row, or undefined once it was removed or its batch replaced. */
  const rowOf = (key: string, gen: number): BatchRow | undefined =>
    gen === generation ? state.rows.find(r => r.key === key) : undefined

  function deleteQuietly(uploadId: string): Promise<void> {
    return deps.deleteUpload(uploadId).then(() => {}, () => {})
  }

  /** A read or upload failed: the row shows why and can be tried again. */
  function failRead(row: BatchRow, err: unknown, fallback: string) {
    row.status = 'failed'
    row.error = describeApiError(err, fallback).message
    row.retryable = true
  }

  function applyMedia(row: BatchRow, media: MediaInfo) {
    row.media = media
    const first = media.audioTracks[0]
    row.audioTrack = first ? first.index : 0
    if (first) {
      row.status = 'ready'
      row.error = null
    }
    else {
      row.status = 'failed'
      row.error = NO_AUDIO_MESSAGE
    }
  }

  function makeRow(key: string, source: BatchSource): BatchRow {
    const row: BatchRow = {
      key,
      kind: source.kind,
      name: '',
      status: 'waiting',
      error: null,
      retryable: false,
      loaded: 0,
      total: 0,
      sizeBytes: null,
      media: null,
      file: null,
      upload: null,
      youtube: null,
      language: 'zh',
      languageChosen: false,
      audioTrack: 0,
      videoDate: null,
      videoId: null,
    }
    if (source.kind === 'watch-folder') {
      row.name = source.file.name
      row.file = source.file
      row.sizeBytes = source.file.sizeBytes
      row.videoDate = videoDateFromMtime(Date.parse(source.file.modifiedAt))
      if (source.file.inLibrary) {
        row.status = 'in-library'
        row.error = '這個影片檔已經在影片庫裡了'
      }
    }
    else if (source.kind === 'upload') {
      row.name = source.file.name
      row.sizeBytes = source.file.size
      row.total = source.file.size
      row.videoDate = videoDateFromMtime(source.file.lastModified)
      if (source.error) {
        row.status = 'failed'
        row.error = source.error
      }
    }
    else {
      row.name = source.line.input
      if (!source.line.ok) {
        row.status = 'failed'
        row.error = source.line.message
      }
    }
    return row
  }

  async function readFile(key: string, file: WatchFolderFile, gen: number) {
    const row = rowOf(key, gen)
    if (!row || row.status !== 'waiting') return
    row.status = 'preparing'
    try {
      const media = await deps.probeFile(file.path)
      const live = rowOf(key, gen)
      if (live) applyMedia(live, media)
    }
    catch (err) {
      const live = rowOf(key, gen)
      if (live) failRead(live, err, '無法讀取影片資訊')
    }
  }

  async function readYoutube(key: string, url: string, gen: number) {
    const row = rowOf(key, gen)
    if (!row || row.status !== 'waiting') return
    row.status = 'preparing'
    try {
      const info = await deps.probeYoutube(url)
      const live = rowOf(key, gen)
      if (!live) return
      live.youtube = info
      live.name = info.title
      live.videoDate = videoDateFromUploadDate(info.uploadDate)
      if (!live.languageChosen) live.language = languageFromHint(info.languageHint)
      if (info.inLibraryVideoId) {
        live.status = 'in-library'
        live.error = '這支影片已在影片庫'
        live.videoId = info.inLibraryVideoId
      }
      else {
        live.status = 'ready'
        live.error = null
      }
    }
    catch (err) {
      const live = rowOf(key, gen)
      if (live) failRead(live, err, '無法讀取影片資訊')
    }
  }

  async function uploadOne(key: string, file: BatchFile, gen: number) {
    const row = rowOf(key, gen)
    if (!row || row.status !== 'waiting') return
    row.status = 'preparing'
    row.loaded = 0
    row.total = file.size
    const handle = deps.upload(file, (loaded, total) => {
      const live = rowOf(key, gen)
      if (!live) return
      live.loaded = loaded
      live.total = total || file.size
    })
    handles.set(key, handle)
    try {
      const result = await handle.promise
      const live = rowOf(key, gen)
      // removed, or the batch discarded, while the upload finished: nobody will add it
      if (!live) {
        await deleteQuietly(result.uploadId)
        return
      }
      live.upload = result
      live.loaded = live.total
      applyMedia(live, result.media)
    }
    catch (err) {
      const live = rowOf(key, gen)
      if (live) failRead(live, err, '上傳失敗')
    }
    finally {
      handles.delete(key)
    }
  }

  /** Uploads run one after another: each waits for the one queued before it. */
  let uploadTail: Promise<void> | null = null
  function enqueueUpload(key: string, file: BatchFile, gen: number): Promise<void> {
    // nothing running: start now (not a tick later), so the first row shows its progress at once
    const run = uploadTail ? uploadTail.then(() => uploadOne(key, file, gen)) : uploadOne(key, file, gen)
    const tail: Promise<void> = run.then(() => {
      if (uploadTail === tail) uploadTail = null
    })
    uploadTail = tail
    return run
  }

  /** Reading this source: an upload joins the upload queue, a read runs now. */
  function readSource(key: string, source: BatchSource, gen: number): Promise<void> {
    if (source.kind === 'upload') return enqueueUpload(key, source.file, gen)
    if (source.kind === 'watch-folder') return readFile(key, source.file, gen)
    return source.line.ok ? readYoutube(key, source.line.url, gen) : Promise.resolve()
  }

  async function prepare(gen: number) {
    const waiting = state.rows.filter(r => r.status === 'waiting').map(r => r.key)
    const uploads: string[] = []
    const reads: string[] = []
    for (const key of waiting) (sources.get(key)?.kind === 'upload' ? uploads : reads).push(key)
    const run = (key: string) => {
      const source = sources.get(key)
      return source ? readSource(key, source, gen) : Promise.resolve()
    }
    await Promise.all([
      ...uploads.map(run),
      runPool(reads, deps.readConcurrency ?? DEFAULT_READ_CONCURRENCY, run),
    ])
  }

  /** Replaces the rows with these sources and starts reading them. Discard a previous batch first. */
  function start(list: readonly BatchSource[]): Promise<void> {
    generation++
    const gen = generation
    uploadTail = null
    sources.clear()
    state.rows.splice(0)
    state.submitted = false
    for (const source of list) {
      const key = `row-${++seq}`
      sources.set(key, source)
      state.rows.push(makeRow(key, source))
    }
    return prepare(gen)
  }

  /** Takes a row out of the batch: a running upload is cancelled, a finished one deleted. */
  async function remove(key: string): Promise<void> {
    const index = state.rows.findIndex(r => r.key === key)
    if (index < 0 || state.rows[index]!.status === 'adding') return
    const [row] = state.rows.splice(index, 1)
    sources.delete(key)
    handles.get(key)?.abort()
    if (row?.upload && row.status !== 'added') await deleteQuietly(row.upload.uploadId)
  }

  /** 「重試」 of a row whose read or upload failed. */
  function retry(key: string): Promise<void> {
    const row = state.rows.find(r => r.key === key)
    const source = sources.get(key)
    if (!row || !source || row.status !== 'failed' || !row.retryable) return Promise.resolve()
    row.status = 'waiting'
    row.error = null
    row.retryable = false
    row.loaded = 0
    return readSource(key, source, generation)
  }

  function setLanguage(key: string, language: Language) {
    const row = state.rows.find(r => r.key === key)
    if (!row || !EDITABLE.has(row.status)) return
    row.language = language
    row.languageChosen = true
  }

  /** 「語言全部套用」. */
  function applyLanguage(language: Language) {
    for (const row of state.rows) {
      if (!EDITABLE.has(row.status)) continue
      row.language = language
      row.languageChosen = true
    }
  }

  function setAudioTrack(key: string, audioTrack: number) {
    const row = state.rows.find(r => r.key === key)
    if (!row || !EDITABLE.has(row.status)) return
    if (row.media && !row.media.audioTracks.some(t => t.index === audioTrack)) return
    row.audioTrack = audioTrack
  }

  const preparing = () => state.rows.some(r => ACTIVE.has(r.status))
  const readyCount = () => state.rows.filter(r => r.status === 'ready').length
  const canSubmit = () => !state.submitting && !preparing() && readyCount() > 0

  /** Adds the ready rows one by one, oldest Video Date first. A 409 marks the row 「已在影片庫」. */
  async function submit(): Promise<SubmitResult> {
    const result: SubmitResult = { added: [], inLibrary: 0, failed: 0 }
    if (!canSubmit()) return result
    const gen = generation
    state.submitting = true
    try {
      for (const { key } of addOrder(state.rows.filter(r => r.status === 'ready'))) {
        const row = rowOf(key, gen)
        if (!row || row.status !== 'ready') continue
        row.status = 'adding'
        row.error = null
        row.retryable = false
        try {
          const video = await deps.addVideo(rowAddBody(row))
          result.added.push(video)
          const live = rowOf(key, gen)
          if (live) {
            live.status = 'added'
            live.videoId = video.id
          }
        }
        catch (err) {
          const info = describeApiError(err, '無法加入影片')
          const live = rowOf(key, gen)
          if (!live) continue
          live.status = info.status === 409 ? 'in-library' : 'failed'
          live.error = info.message
          if (info.status === 409) result.inLibrary++
          else result.failed++
        }
      }
    }
    finally {
      if (gen === generation) {
        state.submitting = false
        state.submitted = true
      }
    }
    return result
  }

  /** Drops the batch: running uploads are cancelled and uploads that were not added are deleted. */
  async function discard(): Promise<void> {
    generation++
    uploadTail = null
    for (const handle of handles.values()) handle.abort()
    handles.clear()
    // a row being added keeps its upload: the server is adding it right now
    const uploads = state.rows
      .filter(r => r.upload && r.status !== 'added' && r.status !== 'adding')
      .map(r => r.upload!.uploadId)
    sources.clear()
    state.rows.splice(0)
    state.submitting = false
    state.submitted = false
    await Promise.all(uploads.map(deleteQuietly))
  }

  return {
    get rows(): readonly BatchRow[] {
      return state.rows
    },
    get submitting() {
      return state.submitting
    },
    get submitted() {
      return state.submitted
    },
    /** Some row is still being read or uploaded (「加入」 waits for all of them). */
    get preparing() {
      return preparing()
    },
    get uploading() {
      return state.rows.some(r => r.kind === 'upload' && ACTIVE.has(r.status))
    },
    get readyCount() {
      return readyCount()
    },
    get canSubmit() {
      return canSubmit()
    },
    /**
     * Closing (or 上一步) would throw work away: an upload is running, or an uploaded file is ready to add.
     * Uploads that cannot be added (no audio, adding failed) go without asking.
     */
    get needsDiscardConfirm() {
      return this.uploading || state.rows.some(r => r.upload !== null && r.status === 'ready')
    },
    start,
    remove,
    setLanguage,
    applyLanguage,
    setAudioTrack,
    retry,
    submit,
    discard,
  }
}

export type AddBatch = ReturnType<typeof createAddBatch>
