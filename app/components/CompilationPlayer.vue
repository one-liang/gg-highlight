<script setup lang="ts">
import type { LibraryHighlight } from '~~/shared/types/domain'
import { videoMediaUrl } from '~/utils/api-urls'
import { nextSequenceIndex } from '~/utils/compilation'
import { formatVideoDate } from '~/utils/format'
import { formatSpan, formatTime } from '~/utils/time'

/**
 * Preview of Highlights from different videos in one <video>: plays one Highlight, or the whole
 * Compilation in order (連播), switching the source video between segments. A video that cannot be
 * played is skipped while playing in order.
 */
const playingId = defineModel<string | null>('playingId', { default: null })

const el = useTemplateRef<HTMLVideoElement>('video')
const queue = shallowRef<LibraryHighlight[]>([])
const index = ref(-1)
const sequence = ref(false)
const srcVideoId = ref<string | null>(null)
const currentTime = ref(0)
const error = ref<string | null>(null)
const skipped = ref<string[]>([])
let pendingStart: number | null = null
let raf = 0

const current = computed(() => queue.value[index.value] ?? null)
const src = computed(() => (srcVideoId.value ? videoMediaUrl(srcVideoId.value) : undefined))
const segmentProgress = computed(() => {
  const item = current.value
  if (!item || item.end <= item.start) return 0
  return Math.min(100, Math.max(0, ((currentTime.value - item.start) / (item.end - item.start)) * 100))
})

function stopLoop() {
  if (raf) cancelAnimationFrame(raf)
  raf = 0
}

function loop() {
  const v = el.value
  const item = current.value
  if (v && item) {
    currentTime.value = v.currentTime
    if (pendingStart === null && playingId.value === item.id && v.currentTime >= item.end - 0.02) {
      advance()
      return
    }
  }
  raf = v && !v.paused ? requestAnimationFrame(loop) : 0
}

function start(i: number) {
  const item = queue.value[i]
  if (!item) return finish()
  index.value = i
  playingId.value = item.id
  error.value = null
  currentTime.value = item.start
  const v = el.value
  if (srcVideoId.value !== item.videoId || !v || v.error) {
    pendingStart = item.start
    if (srcVideoId.value === item.videoId && v) v.load()
    srcVideoId.value = item.videoId
    return
  }
  v.currentTime = item.start
  v.play().catch(() => {})
}

function advance() {
  const next = sequence.value ? nextSequenceIndex(queue.value.length, index.value) : null
  if (next === null) finish()
  else start(next)
}

function finish() {
  el.value?.pause()
  stopLoop()
  playingId.value = null
  pendingStart = null
}

/** Plays one Highlight and stops at its end. */
function playOne(highlight: LibraryHighlight) {
  queue.value = [highlight]
  sequence.value = false
  skipped.value = []
  start(0)
}

/** Plays the list in order from `from` (連播). */
function playAll(list: readonly LibraryHighlight[], from = 0) {
  if (!list.length) return
  queue.value = [...list]
  sequence.value = true
  skipped.value = []
  start(Math.max(0, Math.min(list.length - 1, from)))
}

function stop() {
  finish()
}

function onLoadedmetadata() {
  const v = el.value
  if (!v || pendingStart === null) return
  v.currentTime = pendingStart
  pendingStart = null
  v.play().catch(() => {})
}

function onPlay() {
  stopLoop()
  raf = requestAnimationFrame(loop)
}

function onPause() {
  stopLoop()
  if (el.value) currentTime.value = el.value.currentTime
}

function onError() {
  const item = current.value
  const text = mediaErrorText(el.value?.error?.code ?? 0)
  pendingStart = null
  if (item && sequence.value && playingId.value === item.id) {
    skipped.value = [...skipped.value, item.videoTitle]
    const next = nextSequenceIndex(queue.value.length, index.value)
    if (next !== null) return start(next)
  }
  error.value = item ? `「${item.videoTitle}」${text}` : text
  finish()
}

onBeforeUnmount(stopLoop)

defineExpose({ playOne, playAll, stop })
</script>

<template>
  <div class="overflow-hidden rounded-lg border border-default bg-default">
    <div class="relative aspect-video bg-black">
      <video
        ref="video"
        :src="src"
        controls
        playsinline
        preload="metadata"
        class="size-full object-contain"
        data-testid="compilation-player"
        @loadedmetadata="onLoadedmetadata"
        @play="onPlay"
        @pause="onPause"
        @error="onError"
      />
      <div v-if="!srcVideoId" class="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center text-sm text-white/70">
        <UIcon name="i-lucide-clapperboard" class="size-8" />
        按片段的播放鍵預覽，或用「連播」從頭看一遍合集。
      </div>
    </div>

    <div v-if="current || error || skipped.length" class="space-y-2 p-3">
      <div v-if="current" class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <UBadge
          v-if="sequence"
          :label="`連播 ${index + 1} / ${queue.length}`"
          color="primary"
          variant="subtle"
          size="sm"
        />
        <span class="min-w-0 truncate font-medium text-highlighted" :title="current.videoTitle">{{ current.videoTitle }}</span>
        <span class="tabular-nums text-muted">{{ formatVideoDate(current.videoDate, current.sourceKind) }}</span>
        <span class="font-mono tabular-nums text-toned">{{ formatTime(current.start) }} – {{ formatTime(current.end) }}</span>
        <span class="tabular-nums text-muted">{{ formatSpan(current.end - current.start) }}</span>
        <UButton
          v-if="playingId"
          label="停止"
          icon="i-lucide-square"
          size="xs"
          color="neutral"
          variant="outline"
          class="ml-auto"
          @click="stop"
        />
      </div>
      <UProgress v-if="current && playingId" :model-value="segmentProgress" size="2xs" aria-label="這一段的播放進度" />
      <p v-if="error" class="flex items-center gap-1.5 text-sm text-error">
        <UIcon name="i-lucide-circle-alert" class="size-4 shrink-0" />{{ error }}
      </p>
      <p v-if="skipped.length" class="flex items-start gap-1.5 text-xs text-warning">
        <UIcon name="i-lucide-skip-forward" class="mt-px size-3.5 shrink-0" />
        連播時跳過了無法播放的影片：{{ skipped.map(t => `「${t}」`).join('、') }}
      </p>
    </div>
  </div>
</template>
