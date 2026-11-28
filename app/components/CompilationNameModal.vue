<script setup lang="ts">
import type { Compilation, CompilationSummary, UpdateCompilationBody } from '~~/shared/types/domain'

/** Renames a Compilation. */
const props = defineProps<{ compilation: CompilationSummary | null }>()
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ saved: [compilation: Compilation] }>()

/** Same limit as MAX_COMPILATION_NAME_CHARS on the server. */
const MAX_NAME = 100

const notify = useNotify()
const name = ref('')
const saving = ref(false)

watch(open, (isOpen) => {
  if (isOpen) name.value = props.compilation?.name ?? ''
})

const trimmed = computed(() => name.value.replace(/\s+/gu, ' ').trim())
const problem = computed(() => {
  if (!trimmed.value) return '請輸入合集名稱'
  if ([...trimmed.value].length > MAX_NAME) return `名稱最多 ${MAX_NAME} 個字`
  return null
})

async function save() {
  const compilation = props.compilation
  if (!compilation || problem.value || saving.value) return
  if (trimmed.value === compilation.name) {
    open.value = false
    return
  }
  saving.value = true
  try {
    const body: UpdateCompilationBody = { name: trimmed.value }
    const updated = await apiFetch<Compilation>(`/api/compilations/${encodeURIComponent(compilation.id)}`, { method: 'PATCH', body })
    emit('saved', updated)
    open.value = false
  }
  catch (err) {
    notify.error(err, '無法重新命名合集')
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <UModal v-model:open="open" title="重新命名合集" :dismissible="!saving" :ui="{ footer: 'justify-end' }">
    <template #body>
      <form id="compilation-name-form" @submit.prevent="save">
        <UFormField label="合集名稱" :error="name ? (problem ?? undefined) : undefined">
          <UInput v-model="name" autofocus class="w-full" :maxlength="MAX_NAME + 20" data-testid="compilation-name-input" />
        </UFormField>
      </form>
    </template>
    <template #footer="{ close }">
      <UButton label="取消" color="neutral" variant="ghost" :disabled="saving" @click="close" />
      <UButton type="submit" form="compilation-name-form" label="儲存" icon="i-lucide-check" :loading="saving" :disabled="!!problem" />
    </template>
  </UModal>
</template>
