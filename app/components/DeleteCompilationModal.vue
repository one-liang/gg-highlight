<script setup lang="ts">
import type { CompilationSummary } from '~~/shared/types/domain'

/** Deletes a Compilation with its compilation clips; the Highlights and videos stay. */
const props = defineProps<{
  compilation: CompilationSummary | null
  /** Compilation clips queued or being exported (only known on the compilation page). */
  activeClips?: number
}>()
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ deleted: [id: string] }>()

const notify = useNotify()
const deleting = ref(false)

async function confirmDelete() {
  const compilation = props.compilation
  if (!compilation) return
  deleting.value = true
  try {
    await apiFetch(`/api/compilations/${encodeURIComponent(compilation.id)}`, { method: 'DELETE' })
    notify.success('已刪除合集', compilation.name)
    emit('deleted', compilation.id)
    open.value = false
  }
  catch (err) {
    notify.error(err, '刪除合集失敗')
  }
  finally {
    deleting.value = false
  }
}
</script>

<template>
  <UModal v-model:open="open" title="刪除合集？" :dismissible="!deleting" :ui="{ footer: 'justify-end' }">
    <template #body>
      <div v-if="compilation" class="space-y-4 text-sm">
        <p>
          確定要刪除「<span class="font-medium break-all text-highlighted">{{ compilation.name }}</span>」嗎？這個動作無法復原。
        </p>
        <ul class="space-y-2.5">
          <li v-if="compilation.clipCount" class="flex gap-2">
            <UIcon name="i-lucide-trash-2" class="mt-0.5 size-4 shrink-0 text-error" />
            <span>會一起刪掉這個合集輸出的 {{ compilation.clipCount }} 支剪輯（影片、字幕檔與章節時間表）。</span>
          </li>
          <li v-if="compilation.clipCount && (activeClips === undefined || activeClips > 0)" class="flex gap-2">
            <UIcon name="i-lucide-circle-pause" class="mt-0.5 size-4 shrink-0 text-muted" />
            <span>{{ activeClips ? `有 ${activeClips} 支剪輯正在排隊或輸出，會先取消。` : '還在排隊或輸出中的剪輯會先取消。' }}</span>
          </li>
          <li class="flex gap-2">
            <UIcon name="i-lucide-shield-check" class="mt-0.5 size-4 shrink-0 text-success" />
            <span>影片庫裡的影片和精華片段<strong class="text-highlighted">不會被刪除</strong>。</span>
          </li>
        </ul>
      </div>
    </template>
    <template #footer="{ close }">
      <UButton label="取消" color="neutral" variant="ghost" :disabled="deleting" @click="close" />
      <UButton label="刪除" color="error" icon="i-lucide-trash-2" :loading="deleting" data-testid="confirm-delete-compilation" @click="confirmDelete" />
    </template>
  </UModal>
</template>
