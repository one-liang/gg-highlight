import type { DatabaseSync } from 'node:sqlite'
import type {
  AnalysisState, Clip, CompilationClip, CompilationOrder, CompilationSegment, CompilationSummary, Highlight, HighlightOrigin,
  HighlightStatus, Language, Layout, LibraryHighlight, MediaInfo, Settings, SourceKind, SourceVideo, TranscriptSegment,
  YoutubeMeta,
} from '../../../shared/types/domain'
import type { SegmentDraft } from '../subtitles'

export type Db = DatabaseSync

/** A stored Source Video; fileMissing is computed by the library layer. */
export type VideoRecord = Omit<SourceVideo, 'fileMissing'> & { previewPath: string | null }

export interface NewVideo {
  title: string
  sourceKind: SourceKind
  filePath: string | null
  youtubeUrl: string | null
  /** Stored in videos.youtube_json (youtube.id also in videos.youtube_id for findByYoutubeId); null for local files. */
  youtube: YoutubeMeta | null
  language: Language
  audioTrack: number
  media: MediaInfo | null
  /** The Video Date (ISO); null or omitted = the time it is added. */
  videoDate?: string | null
}

export type ClipRecord = Omit<Clip, 'hasFile' | 'hasSrt'> & {
  fileName: string | null
  srtFileName: string | null
}

/** A stored Compilation; itemCount, durationSec and clipCount are counted when it is read. */
export type CompilationRecord = CompilationSummary

export type CompilationClipRecord = Omit<CompilationClip, 'hasFile' | 'hasSrt'> & {
  /** YouTube chapter list, made when the Export was requested. */
  chapters: string
  fileName: string | null
  srtFileName: string | null
}

export interface NewCompilationClip {
  compilationId: string
  layout: Layout
  burnSubtitles: boolean
  width: number
  height: number
  fps: 30 | 60
  durationSec: number
  segments: CompilationSegment[]
  chapters: string
}

export interface NewHighlight {
  videoId: string
  start: number
  end: number
  status: HighlightStatus
  origin: HighlightOrigin
  score: number | null
  reason: string | null
}

/** A candidate Highlight from the Analysis (buildCandidates' CandidateDraft). */
export interface AnalysisCandidateDraft {
  start: number
  end: number
  score: number
  reason: string
}

export interface Repositories {
  videos: {
    /** New videos start with analysis status 'queued'. */
    insert(video: NewVideo): VideoRecord
    get(id: string): VideoRecord | null
    /** Newest first. */
    list(): VideoRecord[]
    findByFilePath(filePath: string): VideoRecord | null
    /** The Source Video of this 11-character YouTube id, or null. */
    findByYoutubeId(youtubeId: string): VideoRecord | null
    update(id: string, patch: Partial<Pick<VideoRecord, 'title' | 'filePath' | 'media' | 'previewPath' | 'youtube' | 'videoDate'>>): VideoRecord | null
    /** Videos added before the Video Date existed (videos.video_date IS NULL); their videoDate reads as createdAt. */
    listMissingVideoDate(): VideoRecord[]
    updateAnalysis(id: string, patch: Partial<AnalysisState>): VideoRecord | null
    /** Oldest queued video (FIFO by the time it was queued), or null. */
    nextQueued(): VideoRecord | null
    listByAnalysisStatus(status: AnalysisState['status']): VideoRecord[]
    /** Deletes the row; transcript, highlights and clips cascade. */
    delete(id: string): void
  }
  transcript: {
    /** Replaces all segments of a video (idx = array order). */
    replace(videoId: string, segments: SegmentDraft[]): void
    list(videoId: string): TranscriptSegment[]
    /** Sets the text; `edited` becomes text !== original ASR text. Null if no such segment. */
    updateText(videoId: string, idx: number, text: string): TranscriptSegment | null
  }
  highlights: {
    insert(highlight: NewHighlight): Highlight
    get(id: string): Highlight | null
    /** Ordered by start time. */
    listByVideo(videoId: string): Highlight[]
    update(id: string, patch: Partial<Pick<Highlight, 'start' | 'end' | 'status' | 'score' | 'reason'>>): Highlight | null
    deleteByVideo(videoId: string, origin?: HighlightOrigin): void
    /** Highlights a new Analysis keeps (isKeptOnReanalysis), ordered by start: the ranges new candidates must avoid. */
    listKept(videoId: string): Highlight[]
    /**
     * One transaction: deletes the analysis candidates that have no clips, re-reads the kept
     * Highlights, drops drafts overlapping a kept range (or an earlier draft), inserts the rest as
     * origin 'analysis' / status 'candidate' and returns them ordered by start.
     */
    replaceAnalysisCandidates(videoId: string, drafts: AnalysisCandidateDraft[]): Highlight[]
    /** Every selected Highlight of the Library with its video: newest Video Date first, then by start. */
    listSelectedWithVideo(): LibraryHighlight[]
  }
  clips: {
    /** New clips start 'queued' with progress 0. */
    insert(clip: { videoId: string, highlightId: string, start: number, end: number, layout: Layout, burnSubtitles: boolean }): ClipRecord
    get(id: string): ClipRecord | null
    /** Newest first. */
    listByVideo(videoId: string): ClipRecord[]
    update(id: string, patch: Partial<Pick<ClipRecord, 'status' | 'progress' | 'error' | 'fileName' | 'srtFileName' | 'finishedAt'>>): ClipRecord | null
    /** Oldest queued clip, or null. */
    nextQueued(): ClipRecord | null
    listByStatus(status: ClipRecord['status']): ClipRecord[]
  }
  compilations: {
    insert(compilation: { name: string }): CompilationRecord
    get(id: string): CompilationRecord | null
    /** Newest first. */
    list(): CompilationRecord[]
    /** Renames it, or switches to 'chronological' / 'manual' (keeping the current order as the manual one). */
    update(id: string, patch: { name?: string, order?: CompilationOrder }): CompilationRecord | null
    /** Deletes the row; its items and compilation clip rows cascade. */
    delete(id: string): void
    /** Its Highlights in compilation order, with their Source Video. */
    listItems(id: string): LibraryHighlight[]
    /** Appends a Highlight (last in 'manual' order); false when it is already in. */
    addItem(id: string, highlightId: string): boolean
    /** False when it was not in. */
    removeItem(id: string, highlightId: string): boolean
    /** Stores this order and switches to 'manual'; false (and no change) unless highlightIds is exactly the current items. */
    reorder(id: string, highlightIds: string[]): boolean
    /** Takes the Highlight out of every Compilation; returns how many it was in. */
    removeHighlightEverywhere(highlightId: string): number
    /** Compilations holding at least one Highlight of this video. */
    countWithVideo(videoId: string): number
  }
  compilationClips: {
    /** New compilation clips start 'queued' with progress 0. */
    insert(clip: NewCompilationClip): CompilationClipRecord
    get(id: string): CompilationClipRecord | null
    /** Newest first. */
    listByCompilation(compilationId: string): CompilationClipRecord[]
    update(id: string, patch: Partial<Pick<CompilationClipRecord, 'status' | 'progress' | 'error' | 'fileName' | 'srtFileName' | 'finishedAt'>>): CompilationClipRecord | null
    /** Oldest queued compilation clip, or null. */
    nextQueued(): CompilationClipRecord | null
    listByStatus(status: CompilationClipRecord['status']): CompilationClipRecord[]
    /** Compilation clips with a segment from this video, oldest first. */
    listWithVideo(videoId: string): CompilationClipRecord[]
  }
  settings: {
    get(): Settings
    save(settings: Settings): Settings
  }
}
