// Video Date (GLOSSARY「影片日期」) values shared by the server (stored with a Source Video) and the UI
// (ordering a batch before it is added). Pure.

const UPLOAD_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
/** Earliest accepted timestamp: anything before is a broken clock or a zero mtime, not a recording. */
const MIN_MS = Date.UTC(1990, 0, 1)
/** Accepted clock skew into the future. */
const FUTURE_SLACK_MS = 24 * 60 * 60 * 1000

/** A YouTube uploadDate (YYYY-MM-DD) as the Video Date: midnight UTC of that day. Null when absent or invalid. */
export function videoDateFromUploadDate(uploadDate: string | null | undefined): string | null {
  const m = UPLOAD_DATE_RE.exec(uploadDate ?? '')
  if (!m) return null
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  const date = new Date(ms)
  // reject 2026-02-31 and the like (Date.UTC rolls them over)
  if (date.getUTCFullYear() !== Number(m[1]) || date.getUTCMonth() !== Number(m[2]) - 1 || date.getUTCDate() !== Number(m[3])) return null
  return ms >= MIN_MS ? date.toISOString() : null
}

/**
 * A file modification time (ms since the epoch, or a Date) as the Video Date. Null when it is not a
 * plausible time: before 1990 or more than a day ahead of `nowMs`.
 */
export function videoDateFromMtime(mtime: number | Date | null | undefined, nowMs: number = Date.now()): string | null {
  if (mtime === null || mtime === undefined) return null
  const ms = typeof mtime === 'number' ? mtime : mtime.getTime()
  if (!Number.isFinite(ms) || ms < MIN_MS || ms > nowMs + FUTURE_SLACK_MS) return null
  return new Date(Math.floor(ms)).toISOString()
}
