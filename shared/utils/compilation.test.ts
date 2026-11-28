import { describe, expect, it } from 'vitest'
import {
  buildChapterList, chapterProblems, compilationCanvas, compilationFps, defaultCompilationLayout, defaultCompilationName, formatChapterTime,
  layoutSegments, MIN_CHAPTER_SECONDS, MIN_CHAPTERS, segmentDuration,
} from './compilation'

describe('compilationCanvas', () => {
  it('is 1080×1920 for the vertical Layouts and 1920×1080 for 原比例', () => {
    expect(compilationCanvas('blurred-background')).toEqual({ width: 1080, height: 1920 })
    expect(compilationCanvas('center-crop')).toEqual({ width: 1080, height: 1920 })
    expect(compilationCanvas('original')).toEqual({ width: 1920, height: 1080 })
  })

  it('returns a copy the caller may change', () => {
    const canvas = compilationCanvas('original')
    canvas.width = 1
    expect(compilationCanvas('original').width).toBe(1920)
  })
})

describe('compilationFps', () => {
  it('is 60 when any source is faster than 30 fps, else 30', () => {
    expect(compilationFps([30, 25, 29.97])).toBe(30)
    expect(compilationFps([30, 59.94])).toBe(60)
    expect(compilationFps([30.01])).toBe(60)
    expect(compilationFps([])).toBe(30)
  })

  it('ignores unknown frame rates', () => {
    expect(compilationFps([Number.NaN, Number.POSITIVE_INFINITY, 24])).toBe(30)
  })
})

describe('segmentDuration', () => {
  it('rounds the Highlight length to whole frames', () => {
    expect(segmentDuration(10, 12, 30)).toBe(2)
    expect(segmentDuration(0, 1.51, 30)).toBeCloseTo(45 / 30, 12)
    expect(segmentDuration(0, 1.52, 30)).toBeCloseTo(46 / 30, 12)
    expect(segmentDuration(5, 5.25, 60)).toBe(0.25)
  })

  it('is at least one frame', () => {
    expect(segmentDuration(3, 3.001, 30)).toBe(1 / 30)
    expect(segmentDuration(3, 3, 60)).toBe(1 / 60)
  })
})

describe('layoutSegments', () => {
  const source = (start: number, end: number, title = 'A') => ({ highlightId: `h${start}`, videoId: 'v1', videoTitle: title, start, end })

  it('places each segment at the frames of the ones before it and sums the clip length', () => {
    const { segments, durationSec } = layoutSegments([source(0, 1.5), source(10, 11.51), source(20, 22)], 30)
    // 1.5 s = 45 frames, 1.51 s rounds to 45 frames, 2 s = 60 frames
    expect(segments.map(s => s.offset)).toEqual([0, 45 / 30, 90 / 30])
    expect(durationSec).toBe(150 / 30)
    expect(segments[0]).toEqual({ ...source(0, 1.5), offset: 0 })
  })

  it('is empty with no sources', () => {
    expect(layoutSegments([], 30)).toEqual({ segments: [], durationSec: 0 })
  })
})

describe('defaultCompilationLayout', () => {
  it('is 模糊背景 up to the 180 s Shorts limit and 原比例 above it', () => {
    expect(defaultCompilationLayout(0)).toBe('blurred-background')
    expect(defaultCompilationLayout(180)).toBe('blurred-background')
    expect(defaultCompilationLayout(180.01)).toBe('original')
    expect(defaultCompilationLayout(3600)).toBe('original')
  })
})

describe('defaultCompilationName', () => {
  it('is 「合集 YYYY-MM-DD」 in local time', () => {
    expect(defaultCompilationName(new Date(2026, 10, 28, 23, 59))).toBe('合集 2026-11-28')
    expect(defaultCompilationName(new Date(2027, 0, 3, 0, 0))).toBe('合集 2027-01-03')
  })
})

describe('formatChapterTime', () => {
  it('is MM:SS below an hour, flooring to whole seconds', () => {
    expect(formatChapterTime(0)).toBe('00:00')
    expect(formatChapterTime(9.99)).toBe('00:09')
    expect(formatChapterTime(75)).toBe('01:15')
    expect(formatChapterTime(3599.5)).toBe('59:59')
  })

  it('is H:MM:SS from an hour on', () => {
    expect(formatChapterTime(3600)).toBe('1:00:00')
    expect(formatChapterTime(3725)).toBe('1:02:05')
    expect(formatChapterTime(36000)).toBe('10:00:00')
  })

  it('keeps a frame-exact whole second (floating error) and clamps negatives', () => {
    expect(formatChapterTime(2.9999999)).toBe('00:03')
    expect(formatChapterTime(-5)).toBe('00:00')
  })
})

describe('buildChapterList', () => {
  it('writes one 「time title」 line per segment, the first at 00:00, with a trailing newline', () => {
    const text = buildChapterList([
      { offset: 0, videoTitle: '週一直播' },
      { offset: 65.5, videoTitle: '週二直播' },
      { offset: 3700, videoTitle: '週一直播' },
    ])
    expect(text).toBe('00:00 週一直播\n01:05 週二直播\n1:01:40 週一直播\n')
  })

  it('always starts at 00:00 and collapses whitespace in titles', () => {
    expect(buildChapterList([{ offset: 0.4, videoTitle: '  多個\t空白\n標題  ' }])).toBe('00:00 多個 空白 標題\n')
    expect(buildChapterList([{ offset: 0, videoTitle: '   ' }])).toBe('00:00 未命名影片\n')
  })

  it('is empty without segments', () => {
    expect(buildChapterList([])).toBe('')
  })
})

describe('chapterProblems', () => {
  it('is empty when YouTube would show the chapters', () => {
    expect(MIN_CHAPTERS).toBe(3)
    expect(MIN_CHAPTER_SECONDS).toBe(10)
    expect(chapterProblems([10, 10, 10])).toEqual([])
    expect(chapterProblems([12, 30, 45, 9.9999999])).toEqual([])
  })

  it('says how many segments there are when fewer than 3', () => {
    expect(chapterProblems([20, 30])).toEqual(['YouTube 章節至少要 3 段，現在只有 2 段'])
    expect(chapterProblems([])).toEqual(['YouTube 章節至少要 3 段，現在只有 0 段'])
  })

  it('counts the segments shorter than 10 s, and gives both messages when both apply', () => {
    expect(chapterProblems([5, 20, 9.5, 30])).toEqual(['有 2 段不到 10 秒，YouTube 章節每段至少要 10 秒'])
    expect(chapterProblems([5, 20])).toEqual([
      'YouTube 章節至少要 3 段，現在只有 2 段',
      '有 1 段不到 10 秒，YouTube 章節每段至少要 10 秒',
    ])
  })
})
