import { describe, expect, it } from 'vitest'
import type { MediaInfo } from '../../../shared/types/domain'
import {
  AUDIO_FADE_SECONDS, buildConcatArgs, buildSegmentArgs, buildSegmentFilterGraph, type CompilationSegmentInput, concatListText, segmentFileName,
} from './compilation'

const STEREO = { index: 0, codec: 'aac', channels: 2, language: null, title: null }

function media(width: number, height: number, withAudio = true): MediaInfo {
  return { durationSec: 60, width, height, fps: 30, videoCodec: 'h264', container: 'matroska,webm', audioTracks: withAudio ? [STEREO] : [] }
}

function segment(over: Partial<CompilationSegmentInput> = {}): CompilationSegmentInput {
  return { input: '/videos/a.mkv', media: media(1920, 1080), start: 12.5, duration: 4, assPath: null, ...over }
}

const OPTS = { layout: 'blurred-background' as const, fps: 30 as const, fontsDir: '/app/fonts' }

describe('buildSegmentFilterGraph', () => {
  it('resets pts and sets the frame rate first, then the vertical Layout chain on [src], setsar and [v]', () => {
    const graph = buildSegmentFilterGraph(segment(), OPTS)
    expect(graph.startsWith('[0:v:0]setpts=PTS-STARTPTS,fps=30[src];[src]split=2[bgsrc][fgsrc];')).toBe(true)
    expect(graph).toContain('[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1[v];')
    expect(buildSegmentFilterGraph(segment(), { ...OPTS, layout: 'center-crop', fps: 60 }))
      .toMatch(/^\[0:v:0\]setpts=PTS-STARTPTS,fps=60\[src\];\[src\]crop=w=.*,scale=1080:1920,setsar=1\[v\];/)
  })

  it('scales 原比例 into 1920×1080 with black bars whatever the source aspect ratio', () => {
    const chain = '[src]scale=1920:1080:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1[v];'
    expect(buildSegmentFilterGraph(segment({ media: media(1080, 1920) }), { ...OPTS, layout: 'original' })).toContain(chain)
    expect(buildSegmentFilterGraph(segment({ media: media(3840, 1600) }), { ...OPTS, layout: 'original' })).toContain(chain)
  })

  it('takes audio track 0 resampled to 48 kHz stereo, padded and trimmed to the segment, with fades at both ends', () => {
    const graph = buildSegmentFilterGraph(segment({ duration: 4 }), OPTS)
    expect(AUDIO_FADE_SECONDS).toBe(0.03)
    expect(graph.endsWith('[0:a:0]asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,'
      + 'apad=whole_dur=4,atrim=0:4,afade=t=in:st=0:d=0.03,afade=t=out:st=3.97:d=0.03[a]')).toBe(true)
  })

  it('uses the silence input (1) for a source without audio', () => {
    const graph = buildSegmentFilterGraph(segment({ media: media(1280, 720, false), duration: 1.5 }), OPTS)
    expect(graph.endsWith('[1:a]atrim=0:1.5[a]')).toBe(true)
    expect(graph).not.toContain('[0:a:0]')
  })

  it('burns the ASS file only when there is one, with escaped paths', () => {
    expect(buildSegmentFilterGraph(segment(), OPTS)).not.toContain('subtitles=')
    const graph = buildSegmentFilterGraph(segment({ assPath: 'C:\\data\\seg 1.ass' }), { ...OPTS, fontsDir: 'C:\\gg\\fonts' })
    expect(graph).toContain(',setsar=1,subtitles=filename=C\\\\:/data/seg 1.ass:fontsdir=C\\\\:/gg/fonts[v];')
  })
})

describe('buildSegmentArgs', () => {
  const output = '/work/seg-000.mov'

  it('seeks on the input, cuts the segment length, maps [v] and [a] and writes h264 + PCM in a .mov', () => {
    const args = buildSegmentArgs(segment(), { ...OPTS, encoder: 'libx264', output })
    expect(args.slice(0, 6)).toEqual(['-ss', '12.5', '-i', '/videos/a.mkv', '-t', '4'])
    expect(args[6]).toBe('-filter_complex')
    expect(args[7]).toBe(buildSegmentFilterGraph(segment(), OPTS))
    const text = args.join(' ')
    expect(text).toContain('-map [v] -map [a] -c:v libx264 -preset veryfast -crf 20 -profile:v high -level:v 4.2 -pix_fmt yuv420p -r 30')
    expect(text).toContain('-colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv')
    expect(text).toContain('-c:a pcm_s16le -ar 48000 -ac 2 -video_track_timescale 90000 -sn -dn -f mov')
    expect(args.at(-1)).toBe(output)
    expect(text).not.toContain('anullsrc')
  })

  it('adds a stereo 48 kHz silence input of the segment length for a source without audio', () => {
    const args = buildSegmentArgs(segment({ media: media(1280, 720, false), duration: 2.5 }), { ...OPTS, encoder: 'libx264', output })
    expect(args.slice(0, 12)).toEqual([
      '-ss', '12.5', '-i', '/videos/a.mkv',
      '-f', 'lavfi', '-t', '2.5', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000',
      '-t', '2.5',
    ])
  })

  it('uses the clip frame rate and NVENC when asked', () => {
    const text = buildSegmentArgs(segment(), { ...OPTS, fps: 60, encoder: 'h264_nvenc', output }).join(' ')
    expect(text).toContain('-c:v h264_nvenc -preset p5 -tune hq -rc vbr -cq 21 -b:v 0 -profile:v high -level:v 4.2 -pix_fmt yuv420p -r 60')
    expect(text).not.toContain('libx264')
  })

  it('rejects a bad start or length', () => {
    const opts = { ...OPTS, encoder: 'libx264' as const, output }
    expect(() => buildSegmentArgs(segment({ duration: 0 }), opts)).toThrow('片段的起訖時間不正確')
    expect(() => buildSegmentArgs(segment({ start: -1 }), opts)).toThrow('片段的起訖時間不正確')
    expect(() => buildSegmentArgs(segment({ duration: Number.NaN }), opts)).toThrow('片段的起訖時間不正確')
  })
})

describe('concatListText', () => {
  it('lists one quoted file per line, escaping single quotes the concat way', () => {
    expect(concatListText(['seg-000.mov', 'seg-001.mov'])).toBe("file 'seg-000.mov'\nfile 'seg-001.mov'\n")
    expect(concatListText(["it's.mov"])).toBe("file 'it'\\''s.mov'\n")
    expect(concatListText([])).toBe('')
  })
})

describe('buildConcatArgs', () => {
  it('joins with the concat demuxer, copies the video and encodes the audio once to AAC', () => {
    expect(buildConcatArgs('/work/segments.txt', '/out/c.mp4')).toEqual([
      '-f', 'concat', '-safe', '0',
      '-i', '/work/segments.txt',
      '-map', '0:v:0',
      '-map', '0:a:0',
      '-c:v', 'copy',
      '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2',
      '-movflags', '+faststart',
      '-sn', '-dn',
      '-f', 'mp4',
      '/out/c.mp4',
    ])
  })
})

describe('segmentFileName', () => {
  it('numbers the segments with three digits', () => {
    expect(segmentFileName(0)).toBe('seg-000.mov')
    expect(segmentFileName(42)).toBe('seg-042.mov')
    expect(segmentFileName(1234)).toBe('seg-1234.mov')
  })
})
