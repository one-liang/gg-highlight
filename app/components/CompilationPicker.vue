<script setup lang="ts">
import type { LibraryHighlight } from '~~/shared/types/domain'
import { EMPTY_PICKER_FILTERS, filterPicker, hasActiveFilters, pickerVideoOptions, SCORE_FILTERS } from '~/utils/compilation'
import { formatScore, formatVideoDate } from '~/utils/format'
import { formatSpan, formatTime } from '~/utils/time'

/** Every selected Highlight of the Library, filterable; click a row to preview it, 加入 to add it. */
const props = defineProps<{
  highlights: LibraryHighlight[]
  loaded: boolean
  error: string | null
  /** Ids already in the Compilation. */
  added: ReadonlySet<string>
  playingId: string | null
  addingId: string | null
}>()

const emit = defineEmits<{
  play: [highlight: LibraryHighlight]
  stop: []
  add: [highlight: LibraryHighlight]
  retry: []
}>()

const ALL = 'all'
const videoChoice = ref<string>(ALL)
const scoreChoice = ref<string>(ALL)
const dateFrom = ref('')
const dateTo = ref('')

const videoItems = computed(() => [{ label: '全部影片', value: ALL }, ...pickerVideoOptions(props.highlights)])
const scoreItems = SCORE_FILTERS.map(f => ({ label: f.label, value: f.value === null ? ALL : String(f.value) }))

const filters = computed(() => ({
  videoId: videoChoice.value === ALL ? null : videoChoice.value,
  minScore: scoreChoice.value === ALL ? null : Number(scoreChoice.value),
  dateFrom: dateFrom.value,
  dateTo: dateTo.value,
}))
const shown = computed(() => filterPicker(props.highlights, filters.value))
const filtering = computed(() => hasActiveFilters(filters.value))

// a video that no longer has selected Highlights drops out of the filter
watch(videoItems, (items) => {
  if (!items.some(i => i.value === videoChoice.value)) videoChoice.value = ALL
})

function clearFilters() {
  videoChoice.value = ALL
  scoreChoice.value = ALL
  dateFrom.value = EMPTY_PICKER_FILTERS.dateFrom
  dateTo.value = EMPTY_PICKER_FILTERS.dateTo
}

function togglePlay(h: LibraryHighlight) {
  if (props.playingId === h.id) emit('stop')
  else emit('play', h)
}
</script>

<template>
  <section class="flex min-h-0 flex-col rounded-lg border border-default p-4" data-testid="compilation-picker">
    <div class="mb-3 flex flex-wrap items-baseline justify-between gap-2">
      <h2 class="font-semibold text-highlighted">
        挑選精華片段
      </h2>
      <p class="text-xs text-dimmed">
        只列出影片庫裡「選用」的片段
      </p>
    </div>

    <div class="mb-3 grid grid-cols-2 gap-2">
      <USelect v-model="videoChoice" :items="videoItems" size="sm" class="col-span-2" aria-label="依影片篩選" data-testid="picker-video" />
      <USelect v-model="scoreChoice" :items="scoreItems" size="sm" class="col-span-2 sm:col-span-1" aria-label="依精華分數篩選" />
      <div class="col-span-2 flex items-center gap-1.5 sm:col-span-1">
        <UInput v-model="dateFrom" type="date" size="sm" class="min-w-0 flex-1" aria-label="影片日期從" :max="dateTo || undefined" data-testid="picker-date-from" />
        <span class="text-xs text-dimmed">–</span>
        <UInput v-model="dateTo" type="date" size="sm" class="min-w-0 flex-1" aria-label="影片日期到" :min="dateFrom || undefined" data-testid="picker-date-to" />
      </div>
    </div>

    <div v-if="!loaded" class="space-y-2">
      <USkeleton v-for="i in 4" :key="i" class="h-14 w-full" />
    </div>

    <UAlert
      v-else-if="error && !highlights.length"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      title="無法讀取精華片段"
      :description="error"
      :actions="[{ label: '重試', icon: 'i-lucide-refresh-cw', color: 'error', variant: 'outline', onClick: () => emit('retry') }]"
    />

    <UEmpty
      v-else-if="!highlights.length"
      icon="i-lucide-sparkles"
      title="還沒有選用的精華片段"
      description="到影片頁把想放進合集的精華片段設為「選用」，就會出現在這裡。"
      variant="naked"
      size="sm"
      :actions="[{ label: '前往影片庫', icon: 'i-lucide-library', color: 'neutral', variant: 'outline', to: '/' }]"
    />

    <UEmpty
      v-else-if="!shown.length"
      icon="i-lucide-filter-x"
      title="沒有符合篩選條件的片段"
      variant="naked"
      size="sm"
      :actions="[{ label: '清除篩選', icon: 'i-lucide-x', color: 'neutral', variant: 'outline', onClick: clearFilters }]"
    />

    <template v-else>
      <p class="mb-2 flex items-center gap-2 text-xs text-muted">
        <span>{{ filtering ? `符合 ${shown.length} / ${highlights.length} 段` : `共 ${highlights.length} 段` }}</span>
        <UButton v-if="filtering" label="清除篩選" size="xs" color="neutral" variant="link" class="p-0" @click="clearFilters" />
      </p>
      <ul class="-mx-1 max-h-[70vh] min-h-0 space-y-1 overflow-y-auto px-1 lg:max-h-none lg:flex-1">
        <li
          v-for="h in shown"
          :key="h.id"
          class="flex items-start gap-2 rounded-md border p-2 transition-colors"
          :class="playingId === h.id ? 'border-primary/50 bg-primary/5' : 'border-transparent hover:bg-elevated/50'"
          data-testid="picker-row"
        >
          <button
            type="button"
            class="flex min-w-0 flex-1 items-start gap-2 rounded text-left focus-visible:outline-2 focus-visible:outline-primary"
            :aria-label="`${playingId === h.id ? '停止' : '播放'}「${h.videoTitle}」${formatTime(h.start)} – ${formatTime(h.end)}`"
            @click="togglePlay(h)"
          >
            <UIcon :name="playingId === h.id ? 'i-lucide-square' : 'i-lucide-play'" class="mt-0.5 size-4 shrink-0 text-muted" />
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm font-medium text-highlighted" :title="h.videoTitle">{{ h.videoTitle }}</span>
              <span class="flex flex-wrap items-center gap-x-2 text-xs text-muted">
                <span class="tabular-nums">{{ formatVideoDate(h.videoDate, h.sourceKind) }}</span>
                <span class="font-mono tabular-nums text-toned">{{ formatTime(h.start) }} – {{ formatTime(h.end) }}</span>
                <span class="tabular-nums">{{ formatSpan(h.end - h.start) }}</span>
                <span v-if="h.score !== null" class="inline-flex items-center gap-0.5">
                  <UIcon name="i-lucide-sparkles" class="size-3 text-primary" />{{ formatScore(h.score) }}
                </span>
              </span>
              <span v-if="h.reason" class="mt-0.5 line-clamp-1 block text-xs text-dimmed" :title="h.reason">{{ h.reason }}</span>
            </span>
          </button>
          <UBadge v-if="added.has(h.id)" label="已加入" color="neutral" variant="soft" size="sm" class="mt-0.5 shrink-0" />
          <UButton
            v-else
            label="加入"
            icon="i-lucide-plus"
            size="xs"
            variant="soft"
            class="shrink-0"
            :loading="addingId === h.id"
            :disabled="addingId !== null && addingId !== h.id"
            data-testid="add-to-compilation"
            @click="emit('add', h)"
          />
        </li>
      </ul>
    </template>
  </section>
</template>
