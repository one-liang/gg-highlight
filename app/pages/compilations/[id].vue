<script setup lang="ts">
import type { AddCompilationItemBody, Compilation, CompilationClip, LibraryHighlight, ReorderCompilationBody, UpdateCompilationBody } from '~~/shared/types/domain'
import type { ExportProblems } from '~/utils/compilation'
import { compilationOrderLabels, totalDuration } from '~/utils/compilation'
import { isClipActive } from '~/utils/labels'
import { formatDuration } from '~/utils/time'

const route = useRoute()
const notify = useNotify()

const id = computed(() => String(route.params.id ?? ''))
const base = computed(() => (id.value ? `/api/compilations/${encodeURIComponent(id.value)}` : null))

const { data: compilation, error, loaded, loading, refresh, set } = useApiData<Compilation>(base, '讀取合集失敗')
const library = useApiData<LibraryHighlight[]>('/api/highlights?status=selected', '讀取精華片段失敗')
const clipsData = useApiData<CompilationClip[]>(() => (base.value ? `${base.value}/clips` : null), '讀取合集剪輯失敗')

useHead({ title: () => compilation.value?.name ?? '合集' })

const items = computed(() => compilation.value?.items ?? [])
const added = computed(() => new Set(items.value.map(i => i.id)))
const highlights = computed(() => (Array.isArray(library.data.value) ? library.data.value : []))
const clips = computed(() => (Array.isArray(clipsData.data.value) ? clipsData.data.value : []))
const activeClips = computed(() => clips.value.filter(isClipActive).length)

usePolling(clipsData.refresh, () => activeClips.value > 0)

// tell the user when a clip they are watching finishes
const lastStatus = new Map<string, CompilationClip['status']>()
watch(clips, (list) => {
  for (const clip of list) {
    const before = lastStatus.get(clip.id)
    if ((before === 'queued' || before === 'running') && clip.status === 'done') notify.success('合集剪輯輸出完成', '可以在「輸出的剪輯」預覽與下載。')
    else if ((before === 'queued' || before === 'running') && clip.status === 'failed') notify.message('合集剪輯輸出失敗', clip.error ?? undefined)
    lastStatus.set(clip.id, clip.status)
  }
})

const player = useTemplateRef<{ playOne: (h: LibraryHighlight) => void, playAll: (list: readonly LibraryHighlight[], from?: number) => void, stop: () => void }>('player')
const playingId = ref<string | null>(null)

/** Saving an add / remove / reorder; one at a time so the order the server keeps is the one shown. */
const busy = ref(false)
const addingId = ref<string | null>(null)
const removingId = ref<string | null>(null)
const problems = ref<ExportProblems | null>(null)

// marks from a refused Export are about the items as they were
watch(() => items.value.map(i => i.id).join(), () => {
  problems.value = null
})

async function mutate(run: () => Promise<Compilation>, failure: string): Promise<boolean> {
  if (busy.value) return false
  busy.value = true
  try {
    set(await run())
    return true
  }
  catch (err) {
    notify.error(err, failure)
    void refresh()
    return false
  }
  finally {
    busy.value = false
  }
}

async function add(h: LibraryHighlight) {
  const body: AddCompilationItemBody = { highlightId: h.id }
  addingId.value = h.id
  const ok = await mutate(() => apiFetch<Compilation>(`${base.value}/items`, { method: 'POST', body }), '無法加入合集')
  addingId.value = null
  if (!ok) void library.refresh()
}

async function remove(item: LibraryHighlight) {
  if (playingId.value === item.id) player.value?.stop()
  removingId.value = item.id
  await mutate(() => apiFetch<Compilation>(`${base.value}/items/${encodeURIComponent(item.id)}`, { method: 'DELETE' }), '無法從合集移除')
  removingId.value = null
}

async function reorder(highlightIds: string[]) {
  const current = compilation.value
  if (!current || busy.value) return
  const byId = new Map(current.items.map(i => [i.id, i]))
  // show the new order right away; the answer (or a reload on failure) replaces it
  set({ ...current, order: 'manual', items: highlightIds.map(hid => byId.get(hid)!).filter(Boolean) })
  const body: ReorderCompilationBody = { highlightIds }
  await mutate(() => apiFetch<Compilation>(`${base.value}/order`, { method: 'PUT', body }), '無法調整順序')
}

async function sortChronologically() {
  const body: UpdateCompilationBody = { order: 'chronological' }
  const ok = await mutate(() => apiFetch<Compilation>(base.value!, { method: 'PATCH', body }), '無法重新排序')
  if (ok) notify.success('已依時間重新排序', '之後加入的片段也會自動插到該在的位置。')
}

function playItem(index: number) {
  player.value?.playAll(items.value, index)
}

function playAll() {
  player.value?.playAll(items.value, 0)
}

const renameOpen = ref(false)
const deleteOpen = ref(false)
const exportOpen = ref(false)

function onRenamed(updated: Compilation) {
  set(updated)
}

function onDeleted() {
  void navigateTo('/compilations')
}

function onClipCreated(clip: CompilationClip) {
  clipsData.set([clip, ...clips.value.filter(c => c.id !== clip.id)])
  lastStatus.set(clip.id, clip.status)
  void clipsData.refresh()
  if (compilation.value) set({ ...compilation.value, clipCount: compilation.value.clipCount + 1 })
}
</script>

<template>
  <div class="mx-auto w-full max-w-[1600px] px-4 py-4 sm:px-6 sm:py-5">
    <UButton to="/compilations" label="合集" icon="i-lucide-arrow-left" color="neutral" variant="link" size="sm" class="-ml-2.5 mb-2" />

    <div v-if="!loaded" class="space-y-4">
      <USkeleton class="h-8 w-1/2 max-w-md" />
      <USkeleton class="aspect-video w-full max-w-3xl rounded-lg" />
    </div>

    <UEmpty
      v-else-if="!compilation && error?.status === 404"
      icon="i-lucide-file-question"
      title="找不到這個合集"
      description="它可能已經被刪除了。"
      variant="subtle"
      class="py-16"
      :actions="[{ label: '回到合集', icon: 'i-lucide-layers', to: '/compilations' }]"
    />

    <UAlert
      v-else-if="!compilation"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      title="無法讀取這個合集"
      :description="error?.message ?? '發生未知錯誤'"
      :actions="[{ label: '重試', icon: 'i-lucide-refresh-cw', color: 'error', variant: 'outline', loading, onClick: refresh }]"
    />

    <template v-else>
      <header class="mb-5 flex flex-wrap items-start gap-3">
        <div class="min-w-0 flex-1">
          <div class="flex min-w-0 items-center gap-1">
            <h1 class="truncate text-2xl font-semibold text-highlighted" :title="compilation.name" data-testid="compilation-name">
              {{ compilation.name }}
            </h1>
            <UTooltip text="重新命名">
              <UButton icon="i-lucide-pencil" color="neutral" variant="ghost" size="sm" aria-label="重新命名合集" @click="renameOpen = true" />
            </UTooltip>
          </div>
          <p class="mt-1 text-sm text-muted">
            <template v-if="items.length">
              {{ items.length }} 段・<span class="tabular-nums">{{ formatDuration(totalDuration(items)) }}</span>・{{ compilationOrderLabels[compilation.order] }}
            </template>
            <template v-else>
              從右邊挑選精華片段加入合集。
            </template>
          </p>
        </div>
        <div class="flex items-center gap-2">
          <UButton label="刪除" icon="i-lucide-trash-2" color="neutral" variant="ghost" @click="deleteOpen = true" />
          <UTooltip :text="items.length ? '把合集輸出成一支剪輯' : '合集裡至少要有一段才能輸出'">
            <UButton label="輸出合集" icon="i-lucide-scissors" :disabled="!items.length" data-testid="export-compilation" @click="exportOpen = true" />
          </UTooltip>
        </div>
      </header>

      <UAlert
        v-if="error"
        color="warning"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        :description="`無法更新合集：${error.message}`"
        class="mb-4"
      />

      <div class="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(340px,440px)]">
        <div class="min-w-0 space-y-5">
          <CompilationPlayer ref="player" v-model:playing-id="playingId" />

          <CompilationItemList
            :items="items"
            :order="compilation.order"
            :playing-id="playingId"
            :problems="problems"
            :busy="busy"
            :removing-id="removingId"
            @play="playItem"
            @play-all="playAll"
            @stop="player?.stop()"
            @reorder="reorder"
            @remove="remove"
            @chronological="sortChronologically"
          />

          <section class="rounded-lg border border-default p-4">
            <div class="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 class="font-semibold text-highlighted">
                輸出的剪輯
                <span v-if="clips.length" class="ml-1 text-sm font-normal text-muted">{{ clips.length }}</span>
              </h2>
              <p class="text-xs text-dimmed">
                每次輸出都是一支新剪輯，新的在前
              </p>
            </div>
            <div v-if="!clipsData.loaded.value" class="space-y-2">
              <USkeleton class="h-24 w-full" />
            </div>
            <UAlert
              v-else-if="clipsData.error.value && !clips.length"
              color="error"
              variant="subtle"
              icon="i-lucide-circle-alert"
              title="無法讀取合集剪輯"
              :description="clipsData.error.value.message"
              :actions="[{ label: '重試', icon: 'i-lucide-refresh-cw', color: 'error', variant: 'outline', onClick: clipsData.refresh }]"
            />
            <UEmpty
              v-else-if="!clips.length"
              icon="i-lucide-clapperboard"
              title="還沒有輸出的剪輯"
              description="排好片段後按「輸出合集」，選好版型就會開始製作。"
              variant="naked"
              size="sm"
            />
            <ul v-else class="space-y-2">
              <CompilationClipItem v-for="clip in clips" :key="clip.id" :clip="clip" />
            </ul>
          </section>
        </div>

        <div class="min-w-0 lg:sticky lg:top-20 lg:flex lg:h-[calc(100dvh-6.5rem)] lg:flex-col lg:self-start">
          <CompilationPicker
            :highlights="highlights"
            :loaded="library.loaded.value"
            :error="library.error.value?.message ?? null"
            :added="added"
            :playing-id="playingId"
            :adding-id="addingId"
            class="lg:flex-1"
            @play="h => player?.playOne(h)"
            @stop="player?.stop()"
            @add="add"
            @retry="library.refresh"
          />
        </div>
      </div>

      <CompilationNameModal v-model:open="renameOpen" :compilation="compilation" @saved="onRenamed" />
      <DeleteCompilationModal v-model:open="deleteOpen" :compilation="compilation" :active-clips="activeClips" @deleted="onDeleted" />
      <CompilationExportModal v-model:open="exportOpen" :compilation="compilation" @created="onClipCreated" @problems="p => (problems = p)" />
    </template>
  </div>
</template>
