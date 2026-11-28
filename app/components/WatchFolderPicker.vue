<script setup lang="ts">
import type { Settings, WatchFolderFile } from '~~/shared/types/domain'
import { formatBytes, formatDateTime } from '~/utils/format'
import { filterWatchFolderFiles } from '~/utils/watch-folder'

const emit = defineEmits<{
  next: [files: WatchFolderFile[]]
  navigate: []
}>()
/** Paths of the checked files; kept by the dialog so 「上一步」 shows them checked again. */
const selected = defineModel<string[]>('selected', { default: () => [] })

const files = useApiData<WatchFolderFile[]>('/api/watch-folders/files', '讀取影片資料夾失敗')
const settings = useApiData<Settings>('/api/settings', '讀取設定失敗')
const query = ref('')

const allFiles = computed(() => files.data.value ?? [])
const shown = computed(() => filterWatchFolderFiles(allFiles.value, query.value))
const folders = computed(() => settings.data.value?.watchFolders ?? [])
const noFolders = computed(() => settings.loaded.value && !settings.error.value && folders.value.length === 0)
const firstLoad = computed(() => !files.loaded.value || (!settings.loaded.value && allFiles.value.length === 0))

const selectedSet = computed(() => new Set(selected.value))
/** Checked files that can still be added (a file can enter the Library, or vanish, after a refresh). */
const chosen = computed(() => allFiles.value.filter(f => !f.inLibrary && selectedSet.value.has(f.path)))
const shownSelectable = computed(() => shown.value.filter(f => !f.inLibrary))
const allShownState = computed<boolean | 'indeterminate'>(() => {
  const checked = shownSelectable.value.filter(f => selectedSet.value.has(f.path)).length
  if (checked === 0) return false
  return checked === shownSelectable.value.length ? true : 'indeterminate'
})

function reload() {
  void files.refresh()
  void settings.refresh()
}

function toggle(file: WatchFolderFile, checked: boolean) {
  if (file.inLibrary) return
  const rest = selected.value.filter(p => p !== file.path)
  selected.value = checked ? [...rest, file.path] : rest
}

/** 「全選」 checks or clears the files shown by the search. */
function toggleAllShown(checked: boolean) {
  const paths = new Set(shownSelectable.value.map(f => f.path))
  const rest = selected.value.filter(p => !paths.has(p))
  selected.value = checked ? [...rest, ...paths] : rest
}

function next() {
  if (chosen.value.length) emit('next', chosen.value)
}
</script>

<template>
  <div>
    <div v-if="firstLoad" class="space-y-2">
      <USkeleton class="h-9 w-full" />
      <USkeleton v-for="i in 4" :key="i" class="h-14 w-full" />
    </div>

    <UAlert
      v-else-if="files.error.value && !allFiles.length"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      title="無法列出影片資料夾裡的檔案"
      :description="files.error.value.message"
      :actions="[{ label: '重試', icon: 'i-lucide-refresh-cw', color: 'error', variant: 'outline', onClick: reload }]"
    />

    <UEmpty
      v-else-if="noFolders"
      icon="i-lucide-folder-plus"
      title="還沒有設定影片資料夾"
      description="在設定頁加入 OBS 的錄影資料夾，就能直接從這裡挑選錄影檔，不必另外複製一份。"
      variant="naked"
      :actions="[{ label: '前往設定', icon: 'i-lucide-settings', to: '/settings', onClick: () => emit('navigate') }]"
    />

    <UEmpty
      v-else-if="!allFiles.length"
      icon="i-lucide-file-video"
      title="影片資料夾裡沒有影片檔"
      description="只會列出資料夾第一層的影片檔（mp4、mkv、mov 等）。錄好新影片後按重新整理。"
      variant="naked"
      :actions="[{ label: '重新整理', icon: 'i-lucide-refresh-cw', color: 'neutral', variant: 'outline', loading: files.loading.value, onClick: reload }]"
    >
      <template v-if="folders.length" #footer>
        <ul class="space-y-1 text-xs text-muted">
          <li v-for="f in folders" :key="f" class="flex items-center justify-center gap-1.5">
            <UIcon name="i-lucide-folder" class="size-3.5 shrink-0" />
            <span class="break-all font-mono">{{ f }}</span>
          </li>
        </ul>
      </template>
    </UEmpty>

    <div v-else class="space-y-3">
      <div class="flex items-center gap-2">
        <UInput
          v-model="query"
          icon="i-lucide-search"
          placeholder="搜尋檔名或資料夾"
          class="flex-1"
          autofocus
        />
        <UTooltip text="重新整理">
          <UButton
            icon="i-lucide-refresh-cw"
            color="neutral"
            variant="outline"
            aria-label="重新整理"
            :loading="files.loading.value"
            @click="reload"
          />
        </UTooltip>
      </div>

      <p v-if="!shown.length" class="py-8 text-center text-sm text-muted">
        沒有符合「{{ query.trim() }}」的影片
      </p>

      <div v-else class="overflow-hidden rounded-lg border border-default">
        <div class="flex items-center gap-3 border-b border-default bg-elevated/40 px-3 py-2 text-sm">
          <UCheckbox
            :model-value="allShownState"
            :disabled="!shownSelectable.length"
            label="全選"
            @update:model-value="v => toggleAllShown(v === true)"
          />
        </div>
        <ul class="max-h-[50vh] divide-y divide-default overflow-y-auto">
          <li v-for="file in shown" :key="file.path">
            <label
              class="flex w-full items-center gap-3 px-3 py-2.5 transition-colors"
              :class="file.inLibrary ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-elevated/60'"
              :title="file.path"
            >
              <UCheckbox
                :model-value="!file.inLibrary && selectedSet.has(file.path)"
                :disabled="file.inLibrary"
                @update:model-value="v => toggle(file, v === true)"
              />
              <span class="min-w-0 flex-1">
                <span class="block truncate font-medium text-highlighted">{{ file.name }}</span>
                <span class="block truncate font-mono text-xs text-dimmed">{{ file.folder }}</span>
              </span>
              <span class="hidden shrink-0 text-right text-xs tabular-nums text-muted sm:block">
                <span class="block">{{ formatBytes(file.sizeBytes) }}</span>
                <span class="block">{{ formatDateTime(file.modifiedAt) }}</span>
              </span>
              <UBadge v-if="file.inLibrary" label="已在影片庫" color="neutral" variant="soft" size="sm" class="shrink-0" />
            </label>
          </li>
        </ul>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="text-xs text-dimmed">
          共 {{ allFiles.length }} 個影片檔，新的在前。加入時直接引用原檔，不會複製。
        </p>
        <div class="flex items-center gap-3">
          <span class="text-sm tabular-nums text-muted" data-testid="folder-selected-count">已選 {{ chosen.length }} 支</span>
          <UButton label="下一步" trailing-icon="i-lucide-arrow-right" :disabled="!chosen.length" @click="next" />
        </div>
      </div>
    </div>
  </div>
</template>
