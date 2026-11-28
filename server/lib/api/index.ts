// Helpers shared by the server/api routes: validation, errors and API business rules.
// Explicit imports only, so Vitest can test them without Nitro.
export { asHttpError, badRequest, conflict, forbidden, httpError, isHttpError, notFound, unprocessable, unreadableVideo } from './errors'
export {
  addCompilationItemSchema, addVideoSchema, createClipSchema, createCompilationSchema, createHighlightSchema, MAX_COMPILATION_NAME_CHARS,
  MAX_SEGMENT_TEXT_CHARS, parseIndexParam, parseWith, probeSchema, reanalyzeSchema, reorderCompilationSchema, requireParam, settingsSchema,
  updateCompilationSchema, updateHighlightSchema, updateSegmentSchema, YOUTUBE_AUDIO_TRACK_MESSAGE, YOUTUBE_URL_REQUIRED_MESSAGE,
  youtubeProbeSchema,
} from './validation'
export {
  chaptersDownloadName, checkHighlightRange, clipDownloadName, clock, compilationDownloadName, END_SLACK_SECONDS, fileNameClock,
  LAYOUT_LABELS, MIN_HIGHLIGHT_SECONDS, MISSING_FILE_MESSAGES, missingFileMessage, normalizeWatchFolders, safeFileNamePart,
  titleFromFileName,
} from './rules'
export {
  getClipOr404, getCompilationClipOr404, getCompilationOr404, getHighlightOr404, getVideoOr404, readJsonBody,
} from './lookup'
export {
  ALREADY_IN_COMPILATION_MESSAGE, activeCompilationClipsWithVideo, COMPILATION_EMPTY_MESSAGE, compilationExportError, compilationSnapshot,
  compilationWithItems, exportChecks, isActive, NOT_SELECTED_MESSAGE, REORDER_STALE_MESSAGE,
} from './compilations'
export type { ExportCheck } from './compilations'
export { allowedMethods, type MatchedRoute } from './fallback'
export {
  canTranscribe, checkReanalyze, NOT_READY_MESSAGES, REANALYZE_BUSY_MESSAGE, REANALYZE_CLIPS_BUSY_MESSAGE,
  REANALYZE_COMPILATION_CLIPS_BUSY_MESSAGE, REANALYZE_MISSING_SOURCE_MESSAGE, REANALYZE_NO_TRANSCRIPT_MESSAGE, requireTranscriptReady,
  transcriptReady,
} from './analysis'
export type { ReanalyzeContext } from './analysis'
export { ollamaInfo, SYSTEM_OLLAMA_TIMEOUT_MS } from './system'
export {
  addYoutubeVideo, parseYoutubeLink, probeYoutube, readYoutubeMetadata, toYoutubeInfo, toYoutubeMeta,
  YOUTUBE_DUPLICATE_MESSAGE, YOUTUBE_METADATA_FAILED_MESSAGE, youtubeHttpError,
} from './youtube'
export type { AddYoutubeVideoInput, YoutubeApiDeps, YoutubeLink } from './youtube'
