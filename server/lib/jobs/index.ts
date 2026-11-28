// Background work: the Analysis queue and the Export queue. Each runs one job at a time,
// independently of the other; queued work lives in the database.
//   worker.ts    generic serial loop with cancel/stop
//   analysis.ts  'full': probe → extract-audio → transcribe → prepare-preview → signals → candidates;
//                'highlights': extract-audio → signals → candidates (analysis-steps.ts, analysis-highlights.ts);
//                a YouTube video's 'full' run starts with download (analysis-youtube.ts)
//   export.ts    SRT/ASS + clip mp4; the queue also runs compilation clips
//   compilation-export.ts  merged SRT, per-segment ASS + compilation mp4 (ADR-0004)
//   progress.ts  throttled, weighted progress
//   errors.ts    readable failure messages
export type { JobDeps, JobDepsInput, JobQueue } from './types'
export { resolveDeps } from './types'
export { abortKind, JobAbort, SerialWorker, throwIfAborted } from './worker'
export type { StopKind, WorkerOptions } from './worker'
export { createStepProgress, createThrottledProgress } from './progress'
export { CANCELLED_MESSAGE, MISSING_DOWNLOAD_MESSAGE, MISSING_SOURCE_MESSAGE, readableError, stripStackTrace } from './errors'
export {
  ANALYSIS_STEPS, AnalysisQueue, analysisFiles, analysisSteps, checkAudioTrack, runAnalysis, SIGNALS_STEP_SHARES, YOUTUBE_FULL_STEPS,
} from './analysis'
export { clipFiles, COMPILATION_SOURCE_REMOVED_MESSAGE, compilationOwner, ExportQueue, runExport } from './export'
export type { QueuedExport } from './export'
export { compilationClipFiles, missingVideoFileMessage, missingVideoMessage, removeWorkDir, runCompilationExport } from './compilation-export'
export { isFile } from './files'
