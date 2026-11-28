<script setup lang="ts">
import type { CompilationOrder, LibraryHighlight } from '~~/shared/types/domain'
import { compilationOrderHints, compilationOrderLabels, type ExportProblems, itemChapterProblems, moveItem, totalDuration } from '~/utils/compilation'
import { formatScore, formatVideoDate } from '~/utils/format'
import { formatDuration, formatSpan, formatTime } from '~/utils/time'

/** The Compilation's segments in order: drag (or ↑↓) to reorder, play, take out. */
const props = defineProps<{
  items: LibraryHighlight[]
  order: CompilationOrder
  playingId: string | null
  /** Segments the last refused Export named. */
  problems: ExportProblems | null
  /** A change is being saved; ordering is locked meanwhile. */
  busy: boolean
  removingId: string | null
}>()

const emit = defineEmits<{
  'play': [index: number]
  'play-all': []
  'stop': []
  'reorder': [highlightIds: string[]]
  'remove': [item: LibraryHighlight]
  'chronological': []
}>()

const dragIndex = ref<number | null>(null)
const overIndex = ref<number | null>(null)

const total = computed(() => totalDuration(props.items))
const chapterHints = computed(() => (props.items.length ? itemChapterProblems(props.items) : []))
const sequencePlaying = computed(() => !!props.playingId && props.items.some(i => i.id === props.playingId))

function problemOf(id: string): string | null {
  if (props.problems?.missingFile.includes(id)) return '找不到影片檔'
  if (props.problems?.transcriptNotReady.includes(id)) return '逐字稿還不能用'
  return null
}

function move(from: number, to: number) {
  if (props.busy || to < 0 || to >= props.items.length || from === to) return
  emit('reorder', moveItem(props.items, from, to).map(i => i.id))
}

function onDragStart(event: DragEvent, i: number) {
  if (props.busy) {
    event.preventDefault()
    return
  }
  dragIndex.value = i
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', props.items[i]!.id)
  }
}

function onDragOver(event: DragEvent, i: number) {
  if (dragIndex.value === null) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  overIndex.value = i
}

function onDrop(event: DragEvent, i: number) {
  if (dragIndex.value === null) return
  event.preventDefault()
  const from = dragIndex.value
  onDragEnd()
  move(from, i)
}

function onDragEnd() {
  dragIndex.value = null
  overIndex.value = null
}

function dropClass(i: number): string {
  if (dragIndex.value === null || overIndex.value !== i || dragIndex.value === i) return ''
  return dragIndex.value < i ? 'border-b-primary border-b-2' : 'border-t-primary border-t-2'
}
</script>

<template>
  <section class="rounded-lg border border-default p-4" data-testid="compilation-items">
    <div class="mb-3 flex flex-wrap items-center gap-2">
      <h2 class="font-semibold text-highlighted">
        合集內容
        <span v-if="items.length" class="ml-1 text-sm font-normal text-muted">{{ items.length }} 段・<span class="tabular-nums">{{ formatDuration(total) }}</span></span>
      </h2>
      <UTooltip :text="compilationOrderHints[order]">
        <UBadge :label="compilationOrderLabels[order]" color="neutral" variant="outline" size="sm" icon="i-lucide-arrow-down-up" data-testid="compilation-order" />
      </UTooltip>
      <div class="ml-auto flex flex-wrap items-center gap-1">
        <UButton
          v-if="order === 'manual' && items.length > 1"
          label="依時間重新排序"
          icon="i-lucide-calendar-arrow-down"
          size="xs"
          color="neutral"
          variant="ghost"
          :disabled="busy"
          @click="emit('chronological')"
        />
        <UButton
          v-if="items.length"
          :label="sequencePlaying ? '停止連播' : '連播'"
          :icon="sequencePlaying ? 'i-lucide-square' : 'i-lucide-list-video'"
          size="xs"
          color="neutral"
          variant="outline"
          data-testid="play-all"
          @click="sequencePlaying ? emit('stop') : emit('play-all')"
        />
      </div>
    </div>

    <UEmpty
      v-if="!items.length"
      icon="i-lucide-list-plus"
      title="合集還是空的"
      description="從「挑選精華片段」加入想要的片段；也可以先用篩選找出某段時間、某支影片或高分的片段。"
      variant="naked"
      size="sm"
    />

    <ol v-else class="space-y-1.5">
      <li
        v-for="(item, i) in items"
        :key="item.id"
        class="flex items-center gap-2 rounded-md border p-2 transition-colors"
        :class="[
          playingId === item.id ? 'border-primary/50 bg-primary/5' : problemOf(item.id) ? 'border-error/50 bg-error/5' : 'border-default',
          dragIndex === i ? 'opacity-50' : '',
          dropClass(i),
        ]"
        :draggable="!busy"
        data-testid="compilation-item"
        @dragstart="onDragStart($event, i)"
        @dragover="onDragOver($event, i)"
        @drop="onDrop($event, i)"
        @dragend="onDragEnd"
      >
        <span class="flex w-9 shrink-0 items-center gap-0.5 text-dimmed" :class="busy ? '' : 'cursor-grab active:cursor-grabbing'" aria-hidden="true">
          <UIcon name="i-lucide-grip-vertical" class="size-4" />
          <span class="text-xs tabular-nums">{{ i + 1 }}</span>
        </span>

        <div class="min-w-0 flex-1">
          <p class="truncate text-sm font-medium text-highlighted" :title="item.videoTitle">
            {{ item.videoTitle }}
          </p>
          <p class="flex flex-wrap items-center gap-x-2 text-xs text-muted">
            <span class="tabular-nums">{{ formatVideoDate(item.videoDate, item.sourceKind) }}</span>
            <span class="font-mono tabular-nums text-toned">{{ formatTime(item.start) }} – {{ formatTime(item.end) }}</span>
            <span class="tabular-nums">{{ formatSpan(item.end - item.start) }}</span>
            <span v-if="item.score !== null" class="inline-flex items-center gap-0.5">
              <UIcon name="i-lucide-sparkles" class="size-3 text-primary" />{{ formatScore(item.score) }}
            </span>
            <span v-if="problemOf(item.id)" class="inline-flex items-center gap-0.5 font-medium text-error" data-testid="compilation-item-problem">
              <UIcon name="i-lucide-circle-alert" class="size-3" />{{ problemOf(item.id) }}
            </span>
          </p>
        </div>

        <div class="flex shrink-0 items-center">
          <UTooltip :text="playingId === item.id ? '停止' : '播放這段'">
            <UButton
              :icon="playingId === item.id ? 'i-lucide-square' : 'i-lucide-play'"
              size="xs"
              color="neutral"
              variant="ghost"
              :aria-label="playingId === item.id ? '停止' : `播放第 ${i + 1} 段`"
              @click="playingId === item.id ? emit('stop') : emit('play', i)"
            />
          </UTooltip>
          <UButton
            icon="i-lucide-chevron-up"
            size="xs"
            color="neutral"
            variant="ghost"
            :aria-label="`把第 ${i + 1} 段往前移`"
            :disabled="busy || i === 0"
            @click="move(i, i - 1)"
          />
          <UButton
            icon="i-lucide-chevron-down"
            size="xs"
            color="neutral"
            variant="ghost"
            :aria-label="`把第 ${i + 1} 段往後移`"
            :disabled="busy || i === items.length - 1"
            @click="move(i, i + 1)"
          />
          <UTooltip text="從合集移除">
            <UButton
              icon="i-lucide-x"
              size="xs"
              color="neutral"
              variant="ghost"
              :aria-label="`從合集移除第 ${i + 1} 段`"
              :loading="removingId === item.id"
              :disabled="busy && removingId !== item.id"
              data-testid="remove-compilation-item"
              @click="emit('remove', item)"
            />
          </UTooltip>
        </div>
      </li>
    </ol>

    <p v-if="chapterHints.length" class="mt-3 flex items-start gap-1.5 text-xs text-muted" data-testid="chapter-hint">
      <UIcon name="i-lucide-list-ordered" class="mt-px size-3.5 shrink-0" />
      <span>輸出時會附上 YouTube 章節時間表，但照現在的內容 YouTube 不會顯示章節：{{ chapterHints.join('；') }}。</span>
    </p>
  </section>
</template>
