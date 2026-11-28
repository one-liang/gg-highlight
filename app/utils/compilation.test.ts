import { describe, expect, it } from 'vitest'
import type { LibraryHighlight } from '../../shared/types/domain'
import {
  clipChapterDurations,
  clipChapterProblems,
  EMPTY_PICKER_FILTERS,
  exportProblemIds,
  filterPicker,
  hasActiveFilters,
  itemChapterProblems,
  moveItem,
  nextSequenceIndex,
  pickerVideoOptions,
  totalDuration,
  videoDateKey,
} from './compilation'

function lh(over: Partial<LibraryHighlight> & Pick<LibraryHighlight, 'id'>): LibraryHighlight {
  return {
    videoId: 'v1',
    videoTitle: '直播一',
    videoDate: '2026-10-19T12:00:00.000Z',
    sourceKind: 'upload',
    start: 0,
    end: 10,
    origin: 'analysis',
    score: 0.5,
    reason: null,
    ...over,
  }
}

describe('totalDuration', () => {
  it('sums the Highlight lengths', () => {
    expect(totalDuration([{ start: 1, end: 4.5 }, { start: 10, end: 20 }])).toBeCloseTo(13.5)
    expect(totalDuration([])).toBe(0)
  })
})

describe('videoDateKey', () => {
  it('reads a YouTube date in UTC', () => {
    expect(videoDateKey('2026-10-19T00:00:00.000Z', 'youtube')).toBe('2026-10-19')
  })

  it('reads a file date in local time', () => {
    const local = new Date(2026, 9, 19, 23, 30)
    expect(videoDateKey(local.toISOString(), 'upload')).toBe('2026-10-19')
    expect(videoDateKey(local.toISOString(), 'watch-folder')).toBe('2026-10-19')
  })

  it('is empty for a date it cannot read', () => {
    expect(videoDateKey('not a date', 'upload')).toBe('')
  })
})

describe('filterPicker', () => {
  const list = [
    lh({ id: 'a', videoId: 'v1', score: 0.9, videoDate: '2026-10-01T00:00:00.000Z', sourceKind: 'youtube' }),
    lh({ id: 'b', videoId: 'v2', score: 0.62, videoDate: '2026-10-15T00:00:00.000Z', sourceKind: 'youtube' }),
    lh({ id: 'c', videoId: 'v2', score: null, origin: 'manual', videoDate: '2026-10-15T00:00:00.000Z', sourceKind: 'youtube' }),
    lh({ id: 'd', videoId: 'v3', score: 0.3, videoDate: '2026-10-31T00:00:00.000Z', sourceKind: 'youtube' }),
  ]
  const ids = (filters: Partial<typeof EMPTY_PICKER_FILTERS>) => filterPicker(list, { ...EMPTY_PICKER_FILTERS, ...filters }).map(h => h.id)

  it('keeps everything without filters', () => {
    expect(ids({})).toEqual(['a', 'b', 'c', 'd'])
  })

  it('filters by video', () => {
    expect(ids({ videoId: 'v2' })).toEqual(['b', 'c'])
  })

  it('filters by minimum score and drops scoreless (manual) Highlights', () => {
    expect(ids({ minScore: 0.6 })).toEqual(['a', 'b'])
    expect(ids({ minScore: 0.62 })).toEqual(['a', 'b'])
  })

  it('filters by inclusive Video Date bounds', () => {
    expect(ids({ dateFrom: '2026-10-15' })).toEqual(['b', 'c', 'd'])
    expect(ids({ dateTo: '2026-10-15' })).toEqual(['a', 'b', 'c'])
    expect(ids({ dateFrom: '2026-10-02', dateTo: '2026-10-30' })).toEqual(['b', 'c'])
  })

  it('combines filters', () => {
    expect(ids({ videoId: 'v2', minScore: 0.4, dateTo: '2026-10-20' })).toEqual(['b'])
  })
})

describe('hasActiveFilters', () => {
  it('is false only for the empty filters', () => {
    expect(hasActiveFilters(EMPTY_PICKER_FILTERS)).toBe(false)
    expect(hasActiveFilters({ ...EMPTY_PICKER_FILTERS, minScore: 0.4 })).toBe(true)
    expect(hasActiveFilters({ ...EMPTY_PICKER_FILTERS, dateTo: '2026-10-01' })).toBe(true)
    expect(hasActiveFilters({ ...EMPTY_PICKER_FILTERS, videoId: 'v1' })).toBe(true)
  })
})

describe('pickerVideoOptions', () => {
  it('lists each video once, in list order', () => {
    expect(pickerVideoOptions([
      lh({ id: 'a', videoId: 'v2', videoTitle: '二' }),
      lh({ id: 'b', videoId: 'v1', videoTitle: '一' }),
      lh({ id: 'c', videoId: 'v2', videoTitle: '二' }),
    ])).toEqual([{ label: '二', value: 'v2' }, { label: '一', value: 'v1' }])
  })
})

describe('moveItem', () => {
  it('moves an item forwards and backwards', () => {
    expect(moveItem(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd'])
    expect(moveItem(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['a', 'd', 'b', 'c'])
  })

  it('clamps the target and leaves the list alone for a bad source', () => {
    expect(moveItem(['a', 'b', 'c'], 0, 9)).toEqual(['b', 'c', 'a'])
    expect(moveItem(['a', 'b', 'c'], 2, -4)).toEqual(['c', 'a', 'b'])
    expect(moveItem(['a', 'b'], 5, 0)).toEqual(['a', 'b'])
  })

  it('returns a copy', () => {
    const list = ['a', 'b']
    const moved = moveItem(list, 1, 1)
    expect(moved).toEqual(list)
    expect(moved).not.toBe(list)
  })
})

describe('chapter hints', () => {
  const segment = (offset: number) => ({ highlightId: `h${offset}`, videoId: 'v', videoTitle: 't', start: 0, end: 1, offset })

  it('measures each chapter up to the next one, the last up to the end', () => {
    expect(clipChapterDurations({ segments: [segment(0), segment(12), segment(30)], durationSec: 45 })).toEqual([12, 18, 15])
  })

  it('reports why YouTube would not show the chapters', () => {
    expect(clipChapterProblems({ segments: [segment(0), segment(12), segment(30)], durationSec: 45 })).toEqual([])
    expect(clipChapterProblems({ segments: [segment(0), segment(5)], durationSec: 20 })).toEqual([
      'YouTube 章節至少要 3 段，現在只有 2 段',
      '有 1 段不到 10 秒，YouTube 章節每段至少要 10 秒',
    ])
  })

  it('checks items before an Export by their lengths', () => {
    expect(itemChapterProblems([{ start: 0, end: 10 }, { start: 0, end: 12 }, { start: 5, end: 30 }])).toEqual([])
    expect(itemChapterProblems([{ start: 0, end: 9.9 }, { start: 0, end: 12 }, { start: 5, end: 30 }])).toEqual([
      '有 1 段不到 10 秒，YouTube 章節每段至少要 10 秒',
    ])
  })
})

describe('exportProblemIds', () => {
  it('reads the ids from a refused Export', () => {
    const err = { statusCode: 422, data: { statusMessage: '有 1 段找不到影片檔：', data: { missingFile: ['h1'], transcriptNotReady: ['h2', 3] } } }
    expect(exportProblemIds(err)).toEqual({ missingFile: ['h1'], transcriptNotReady: ['h2'] })
  })

  it('is null for other errors', () => {
    expect(exportProblemIds(null)).toBeNull()
    expect(exportProblemIds(new Error('x'))).toBeNull()
    expect(exportProblemIds({ data: { statusMessage: '合集裡至少要有一段才能輸出' } })).toBeNull()
    expect(exportProblemIds({ data: { data: { missingFile: [], transcriptNotReady: [] } } })).toBeNull()
  })
})

describe('nextSequenceIndex', () => {
  it('goes to the next item and stops after the last', () => {
    expect(nextSequenceIndex(3, 0)).toBe(1)
    expect(nextSequenceIndex(3, 2)).toBeNull()
    expect(nextSequenceIndex(0, -1)).toBeNull()
  })
})
