<script setup lang="ts">
import type { Language } from '~~/shared/types/domain'
import type { BatchRow } from '~/utils/add-batch'
import { formatBytes, formatPercent, formatResolution, formatVideoDate } from '~/utils/format'
import { audioTrackLabel, languageLabels } from '~/utils/labels'
import { formatDuration } from '~/utils/time'
import { chatAvailabilityText, heatmapAvailabilityText, youtubeKindLabel } from '~/utils/youtube'

const props = defineProps<{
  row: BatchRow
  /** The batch is being added: nothing can change. */
  locked: boolean
}>()
const emit = defineEmits<{
  language: [language: Language]
  audioTrack: [index: number]
  retry: []
  remove: []
  /** Followed the link to the video already in the Library. */
  navigate: []
}>()

const languageItems = [
  { label: languageLabels.zh, value: 'zh' },
  { label: languageLabels.en, value: 'en' },
]

const status = computed(() => props.row.status)
const editable = computed(() => !props.locked && ['waiting', 'preparing', 'ready'].includes(status.value))
const showLanguage = computed(() => ['waiting', 'preparing', 'ready', 'adding', 'added'].includes(status.value))
const tracks = computed(() => props.row.media?.audioTracks ?? [])
/** Only a local file with more than one audio track has a choice (a YouTube download has one). */
const showTracks = computed(() => props.row.kind !== 'youtube' && tracks.value.length > 1 && showLanguage.value)
const trackItems = computed(() => tracks.value.map(t => ({ label: audioTrackLabel(t), value: t.index })))
const removable = computed(() => !props.locked && status.value !== 'adding' && status.value !== 'added')

const uploadingNow = computed(() => props.row.kind === 'upload' && status.value === 'preparing')
const uploadProgress = computed(() => (props.row.total > 0 ? props.row.loaded / props.row.total : 0))
const uploadProcessing = computed(() => uploadingNow.value && props.row.total > 0 && props.row.loaded >= props.row.total)

const duration = computed(() => props.row.media?.durationSec ?? props.row.youtube?.durationSec ?? null)
const videoDate = computed(() => formatVideoDate(props.row.videoDate, props.row.kind))
const duplicateTo = computed(() => (props.row.videoId && status.value === 'in-library' ? `/videos/${encodeURIComponent(props.row.videoId)}` : null))

const icon = computed(() => {
  switch (status.value) {
    case 'waiting': return { name: 'i-lucide-clock', class: 'text-dimmed' }
    case 'preparing':
      return uploadingNow.value && !uploadProcessing.value
        ? { name: 'i-lucide-cloud-upload', class: 'text-primary' }
        : { name: 'i-lucide-loader-circle', class: 'animate-spin text-primary' }
    case 'adding': return { name: 'i-lucide-loader-circle', class: 'animate-spin text-primary' }
    case 'added': return { name: 'i-lucide-circle-check', class: 'text-success' }
    case 'in-library': return { name: 'i-lucide-copy-check', class: 'text-muted' }
    case 'failed': return { name: 'i-lucide-circle-alert', class: 'text-error' }
    default: return { name: props.row.kind === 'youtube' ? 'i-lucide-youtube' : 'i-lucide-file-video', class: 'text-primary' }
  }
})

const waitingText = computed(() => {
  if (status.value === 'waiting') return props.row.kind === 'upload' ? '等前面的檔案上傳完' : '等待讀取影片資訊'
  if (status.value === 'preparing' && !uploadingNow.value) return props.row.kind === 'youtube' ? '正在向 YouTube 讀取影片資訊…' : '正在讀取影片資訊…'
  if (status.value === 'adding') return '加入中…'
  return null
})
</script>

<template>
  <li
    class="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:gap-3"
    :class="{ 'bg-error/5': status === 'failed', 'opacity-70': status === 'in-library' }"
    data-testid="add-batch-row"
    :data-status="status"
  >
    <div class="flex min-w-0 flex-1 items-start gap-3">
      <UIcon :name="icon.name" class="mt-0.5 size-5 shrink-0" :class="icon.class" />
      <div class="min-w-0 flex-1">
        <p class="truncate font-medium text-highlighted" :title="row.name" data-testid="add-batch-row-name">
          {{ row.name }}
        </p>

        <p v-if="row.youtube" class="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted">
          <span v-if="row.youtube.channel" class="max-w-full truncate">{{ row.youtube.channel }}</span>
          <span v-if="duration" class="tabular-nums">{{ formatDuration(duration) }}</span>
          <span data-testid="youtube-kind">{{ youtubeKindLabel(row.youtube.liveStatus) }}</span>
          <span data-testid="youtube-chat">聊天室重播：{{ chatAvailabilityText(row.youtube.chatAvailable) }}</span>
          <span data-testid="youtube-heatmap">重播熱度：{{ heatmapAvailabilityText(row.youtube.heatmapAvailable) }}</span>
          <span v-if="videoDate" class="tabular-nums">上傳於 {{ videoDate }}</span>
        </p>
        <p v-else-if="row.kind !== 'youtube'" class="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-xs tabular-nums text-muted">
          <span v-if="duration">{{ formatDuration(duration) }}</span>
          <span v-if="row.media">{{ formatResolution(row.media.width, row.media.height) }}</span>
          <span v-if="row.sizeBytes !== null">{{ formatBytes(row.sizeBytes) }}</span>
          <span v-if="videoDate">影片日期 {{ videoDate }}</span>
        </p>

        <div v-if="uploadingNow" class="mt-1.5 max-w-md">
          <UProgress :model-value="uploadProcessing ? null : Math.floor(uploadProgress * 100)" size="xs" />
          <p class="mt-1 text-xs tabular-nums text-muted">
            <template v-if="uploadProcessing">
              上傳完成，正在讀取影片資訊…
            </template>
            <template v-else>
              已上傳 {{ formatBytes(row.loaded) }} / {{ formatBytes(row.total) }}（{{ formatPercent(uploadProgress) }}）
            </template>
          </p>
        </div>
        <p v-else-if="waitingText" class="mt-0.5 text-xs text-dimmed">
          {{ waitingText }}
        </p>

        <p v-if="row.error" class="mt-1 break-words text-sm" :class="status === 'failed' ? 'text-error' : 'text-muted'" data-testid="add-batch-row-error">
          {{ row.error }}
        </p>
      </div>
    </div>

    <div class="flex shrink-0 flex-wrap items-center gap-2 pl-8 sm:pl-0">
      <USelect
        v-if="showLanguage"
        :model-value="row.language"
        :items="languageItems"
        :disabled="!editable"
        size="sm"
        class="w-44"
        :aria-label="`「${row.name}」的語言`"
        @update:model-value="v => emit('language', v as Language)"
      />
      <USelect
        v-if="showTracks"
        :model-value="row.audioTrack"
        :items="trackItems"
        :disabled="!editable"
        size="sm"
        class="w-48"
        :aria-label="`「${row.name}」的分析用音軌`"
        @update:model-value="v => emit('audioTrack', Number(v))"
      />
      <UBadge v-if="status === 'added'" label="已加入" color="success" variant="soft" />
      <template v-else-if="status === 'in-library'">
        <UBadge label="已在影片庫" color="neutral" variant="soft" />
        <UButton
          v-if="duplicateTo"
          :to="duplicateTo"
          label="前往影片頁"
          trailing-icon="i-lucide-arrow-right"
          color="neutral"
          variant="link"
          size="sm"
          @click="emit('navigate')"
        />
      </template>
      <UButton
        v-if="status === 'failed' && row.retryable && !locked"
        label="重試"
        icon="i-lucide-refresh-cw"
        color="error"
        variant="outline"
        size="sm"
        @click="emit('retry')"
      />
      <UTooltip v-if="removable" text="從清單移除">
        <UButton
          icon="i-lucide-x"
          color="neutral"
          variant="ghost"
          size="sm"
          :aria-label="`從清單移除「${row.name}」`"
          @click="emit('remove')"
        />
      </UTooltip>
    </div>
  </li>
</template>
