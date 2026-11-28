<script setup lang="ts">
import type { CompilationClip } from '~~/shared/types/domain'
import { formatChapterTime } from '~~/shared/utils/compilation'
import { compilationClipChaptersUrl, compilationClipFileUrl, compilationClipSrtUrl } from '~/utils/api-urls'
import { clipChapterProblems } from '~/utils/compilation'
import { formatDateTime, formatPercent, formatResolution, progressPercent } from '~/utils/format'
import { clipStatusColors, clipStatusLabels, layoutLabels } from '~/utils/labels'
import { formatDuration, formatSpan, formatTime } from '~/utils/time'

const props = defineProps<{ clip: CompilationClip }>()

const portrait = computed(() => props.clip.height > props.clip.width)
const ready = computed(() => props.clip.status === 'done' && props.clip.hasFile)
const chapterHints = computed(() => clipChapterProblems(props.clip))
const videoCount = computed(() => new Set(props.clip.segments.map(s => s.videoId)).size)
</script>

<template>
  <li class="flex gap-3 rounded-lg border border-default p-3" :class="ready ? 'flex-col sm:flex-row' : 'flex-row'" data-testid="compilation-clip">
    <div v-if="ready" class="shrink-0" :class="portrait ? 'w-32' : 'w-full sm:w-64'">
      <video
        :src="compilationClipFileUrl(clip.id)"
        controls
        preload="metadata"
        playsinline
        class="w-full rounded-md bg-black object-contain"
        :style="{ aspectRatio: `${clip.width} / ${clip.height}` }"
      />
    </div>
    <div v-else class="flex size-12 shrink-0 items-center justify-center rounded-md bg-elevated text-dimmed">
      <UIcon v-if="clip.status === 'failed'" name="i-lucide-video-off" class="size-5 text-error" />
      <UIcon v-else-if="clip.status === 'running'" name="i-lucide-loader-circle" class="size-5 animate-spin text-primary" />
      <UIcon v-else-if="clip.status === 'queued'" name="i-lucide-hourglass" class="size-5" />
      <UIcon v-else name="i-lucide-file-x" class="size-5" />
    </div>

    <div class="min-w-0 flex-1 space-y-2">
      <div class="flex flex-wrap items-center gap-2">
        <UBadge :label="layoutLabels[clip.layout]" color="neutral" variant="subtle" size="sm" />
        <span class="text-sm tabular-nums text-highlighted">{{ formatDuration(clip.durationSec) }}</span>
        <span class="text-sm tabular-nums text-muted">{{ formatResolution(clip.width, clip.height) }}・{{ clip.fps }} fps</span>
        <UBadge
          :label="clipStatusLabels[clip.status]"
          :color="clipStatusColors[clip.status]"
          variant="subtle"
          size="sm"
          class="ml-auto"
        />
      </div>

      <p class="text-xs text-muted">
        {{ clip.segments.length }} 段（{{ videoCount }} 支影片）・{{ clip.burnSubtitles ? '已燒錄字幕' : '未燒錄字幕' }}・輸出於 {{ formatDateTime(clip.createdAt) }}
      </p>

      <div v-if="clip.status === 'running'" class="max-w-sm">
        <div class="mb-1 flex justify-between text-xs">
          <span class="text-toned">輸出中</span>
          <span class="tabular-nums text-muted">{{ formatPercent(clip.progress) }}</span>
        </div>
        <UProgress :model-value="progressPercent(clip.progress)" size="xs" />
      </div>
      <p v-else-if="clip.status === 'queued'" class="text-xs text-dimmed">
        等待前面的剪輯輸出完成（一次輸出一支）
      </p>
      <p v-else-if="clip.status === 'failed'" class="text-sm text-error">
        {{ clip.error || '輸出失敗' }}
      </p>

      <div v-if="clip.status === 'done'" class="flex flex-wrap gap-2 pt-1">
        <UButton
          :to="clip.hasFile ? compilationClipFileUrl(clip.id, true) : undefined"
          external
          download
          label="下載影片"
          icon="i-lucide-download"
          size="xs"
          :disabled="!clip.hasFile"
        />
        <UButton
          :to="clip.hasSrt ? compilationClipSrtUrl(clip.id) : undefined"
          external
          download
          label="下載字幕"
          icon="i-lucide-captions"
          size="xs"
          color="neutral"
          variant="outline"
          :disabled="!clip.hasSrt"
        />
        <UButton
          :to="compilationClipChaptersUrl(clip.id)"
          external
          download
          label="章節時間表"
          icon="i-lucide-list-ordered"
          size="xs"
          color="neutral"
          variant="outline"
        />
      </div>
      <p v-if="clip.status === 'done' && !clip.hasFile" class="text-xs text-warning">
        找不到剪輯檔案，可能已被刪除。
      </p>
      <p v-if="clip.status === 'done' && chapterHints.length" class="flex items-start gap-1.5 text-xs text-muted">
        <UIcon name="i-lucide-info" class="mt-px size-3.5 shrink-0" />
        <span>YouTube 不會顯示這支的章節：{{ chapterHints.join('；') }}。</span>
      </p>

      <details class="group text-xs">
        <summary class="inline-flex cursor-pointer items-center gap-1 text-muted select-none hover:text-toned">
          <UIcon name="i-lucide-chevron-right" class="size-3.5 transition-transform group-open:rotate-90" />組成片段
        </summary>
        <ol class="mt-1.5 space-y-0.5 pl-5">
          <li v-for="(s, i) in clip.segments" :key="`${s.highlightId}-${i}`" class="flex gap-2">
            <span class="w-12 shrink-0 font-mono tabular-nums text-dimmed">{{ formatChapterTime(s.offset) }}</span>
            <span class="min-w-0 truncate text-toned" :title="s.videoTitle">{{ s.videoTitle }}</span>
            <span class="shrink-0 font-mono tabular-nums text-muted">{{ formatTime(s.start) }} – {{ formatTime(s.end) }}</span>
            <span class="shrink-0 tabular-nums text-dimmed">{{ formatSpan(s.end - s.start) }}</span>
          </li>
        </ol>
      </details>
    </div>
  </li>
</template>
