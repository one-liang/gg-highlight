import { describe, expect, it } from 'vitest'
import { videoDateFromMtime, videoDateFromUploadDate } from './video-date'

describe('videoDateFromUploadDate', () => {
  it('is midnight UTC of a YouTube upload date', () => {
    expect(videoDateFromUploadDate('2026-11-20')).toBe('2026-11-20T00:00:00.000Z')
  })

  it('is null when absent or not a real date', () => {
    expect(videoDateFromUploadDate(null)).toBeNull()
    expect(videoDateFromUploadDate(undefined)).toBeNull()
    expect(videoDateFromUploadDate('')).toBeNull()
    expect(videoDateFromUploadDate('20261120')).toBeNull()
    expect(videoDateFromUploadDate('2026-02-31')).toBeNull()
    expect(videoDateFromUploadDate('1970-01-01')).toBeNull()
  })
})

describe('videoDateFromMtime', () => {
  const now = Date.UTC(2026, 10, 28, 12)

  it('accepts ms since the epoch and Dates', () => {
    expect(videoDateFromMtime(Date.UTC(2026, 10, 20, 13, 5, 7, 250), now)).toBe('2026-11-20T13:05:07.250Z')
    expect(videoDateFromMtime(new Date('2025-01-02T03:04:05.000Z'), now)).toBe('2025-01-02T03:04:05.000Z')
    // fractional mtimeMs from fs.stat
    expect(videoDateFromMtime(Date.UTC(2026, 0, 1) + 0.75, now)).toBe('2026-01-01T00:00:00.000Z')
  })

  it('rejects missing, zero and future times', () => {
    expect(videoDateFromMtime(null, now)).toBeNull()
    expect(videoDateFromMtime(undefined, now)).toBeNull()
    expect(videoDateFromMtime(0, now)).toBeNull()
    expect(videoDateFromMtime(Number.NaN, now)).toBeNull()
    expect(videoDateFromMtime(now + 2 * 24 * 60 * 60 * 1000, now)).toBeNull()
    // a little ahead (clock skew) is fine
    expect(videoDateFromMtime(now + 60_000, now)).toBe(new Date(now + 60_000).toISOString())
  })
})
