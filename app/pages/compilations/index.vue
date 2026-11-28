<script setup lang="ts">
import type { Compilation, CompilationSummary } from '~~/shared/types/domain'
import { formatDateTime } from '~/utils/format'
import { formatDuration } from '~/utils/time'

useHead({ title: '合集' })

const notify = useNotify()
const { data, error, loaded, loading, refresh, set } = useApiData<CompilationSummary[]>('/api/compilations', '讀取合集失敗')
const compilations = computed(() => (Array.isArray(data.value) ? data.value : []))

const creating = ref(false)
async function create() {
  if (creating.value) return
  creating.value = true
  try {
    const created = await apiFetch<Compilation>('/api/compilations', { method: 'POST', body: {} })
    await navigateTo(`/compilations/${encodeURIComponent(created.id)}`)
  }
  catch (err) {
    notify.error(err, '無法建立合集')
  }
  finally {
    creating.value = false
  }
}

const target = shallowRef<CompilationSummary | null>(null)
const renameOpen = ref(false)
const deleteOpen = ref(false)

function askRename(c: CompilationSummary) {
  target.value = c
  renameOpen.value = true
}

function askDelete(c: CompilationSummary) {
  target.value = c
  deleteOpen.value = true
}

function onRenamed(updated: Compilation) {
  set(compilations.value.map(c => (c.id === updated.id ? { ...c, name: updated.name, updatedAt: updated.updatedAt } : c)))
}

function onDeleted(id: string) {
  set(compilations.value.filter(c => c.id !== id))
  void refresh()
}
</script>

<template>
  <UContainer class="py-6 sm:py-8">
    <div class="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl font-semibold text-highlighted">
          合集
        </h1>
        <p class="mt-1 text-sm text-muted">
          從不同影片挑出選用的精華片段，排好順序後輸出成一支剪輯。
        </p>
      </div>
      <UButton label="新增合集" icon="i-lucide-plus" :loading="creating" data-testid="create-compilation" @click="create" />
    </div>

    <div v-if="!loaded" class="space-y-3">
      <USkeleton v-for="i in 3" :key="i" class="h-[68px] w-full rounded-lg" />
    </div>

    <UAlert
      v-else-if="error && !compilations.length"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      title="無法讀取合集"
      :description="error.message"
      :actions="[{ label: '重試', icon: 'i-lucide-refresh-cw', color: 'error', variant: 'outline', loading, onClick: refresh }]"
    />

    <UEmpty
      v-else-if="!compilations.length"
      icon="i-lucide-layers"
      title="還沒有合集"
      description="合集可以把多支影片的精華片段串成一支剪輯，例如一週的直播精華。先在影片頁把想要的片段設為「選用」，再到這裡建立合集挑選。"
      variant="subtle"
      size="lg"
      :actions="[{ label: '新增合集', icon: 'i-lucide-plus', loading: creating, onClick: create }]"
      class="py-16"
    />

    <template v-else>
      <UAlert
        v-if="error"
        color="warning"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        :description="`無法更新合集：${error.message}`"
        class="mb-4"
      />
      <ul class="space-y-2.5" data-testid="compilation-list">
        <li
          v-for="c in compilations"
          :key="c.id"
          class="group relative flex items-center gap-3 rounded-lg border border-default bg-default px-4 py-3 transition-colors hover:border-accented hover:bg-elevated/40 focus-within:ring-2 focus-within:ring-primary sm:gap-4"
        >
          <span class="hidden size-10 shrink-0 items-center justify-center rounded-md bg-elevated text-muted sm:flex">
            <UIcon name="i-lucide-layers" class="size-5" />
          </span>
          <div class="min-w-0 flex-1">
            <NuxtLink
              :to="`/compilations/${encodeURIComponent(c.id)}`"
              class="block truncate font-medium text-highlighted after:absolute after:inset-0 after:rounded-lg focus:outline-none"
              :title="c.name"
            >
              {{ c.name }}
            </NuxtLink>
            <p class="mt-0.5 text-sm text-muted">
              <template v-if="c.itemCount">
                {{ c.itemCount }} 段・<span class="tabular-nums">{{ formatDuration(c.durationSec) }}</span>
              </template>
              <template v-else>
                還沒有片段
              </template>
              <template v-if="c.clipCount">
                ・已輸出 {{ c.clipCount }} 支
              </template>
              <span class="text-dimmed">・建立於 {{ formatDateTime(c.createdAt) }}</span>
            </p>
          </div>
          <div class="relative z-10 flex shrink-0 items-center gap-1">
            <UTooltip text="重新命名">
              <UButton icon="i-lucide-pencil" color="neutral" variant="ghost" size="sm" :aria-label="`重新命名「${c.name}」`" @click="askRename(c)" />
            </UTooltip>
            <UTooltip text="刪除合集">
              <UButton icon="i-lucide-trash-2" color="neutral" variant="ghost" size="sm" :aria-label="`刪除「${c.name}」`" @click="askDelete(c)" />
            </UTooltip>
          </div>
        </li>
      </ul>
    </template>

    <CompilationNameModal v-model:open="renameOpen" :compilation="target" @saved="onRenamed" />
    <DeleteCompilationModal v-model:open="deleteOpen" :compilation="target" @deleted="onDeleted" />
  </UContainer>
</template>
