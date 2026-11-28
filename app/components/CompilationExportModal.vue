<script setup lang="ts">
import { type Compilation, type CompilationClip, type CreateClipBody, type Layout, MAX_SHORTS_SECONDS } from '~~/shared/types/domain'
import { defaultCompilationLayout } from '~~/shared/utils/compilation'
import { apiErrorMessage } from '~/utils/api-error'
import { compilationLayoutDescriptions, type ExportProblems, exportProblemIds, totalDuration } from '~/utils/compilation'
import { SHORTS_WARNING } from '~/utils/highlights'
import { layoutLabels, LAYOUTS } from '~/utils/labels'
import { formatDuration } from '~/utils/time'

/** Export of a Compilation: Layout and 燒錄字幕, then one compilation clip joins every segment. */
const props = defineProps<{ compilation: Compilation | null }>()
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{
  created: [clip: CompilationClip]
  /** Segments the server refused (no video file / no usable Transcript); null clears the marks. */
  problems: [problems: ExportProblems | null]
}>()

const notify = useNotify()
const layout = ref<Layout>('blurred-background')
const burnSubtitles = ref(true)
const submitting = ref(false)
const refusal = ref<string | null>(null)

const items = computed(() => props.compilation?.items ?? [])
const total = computed(() => totalDuration(items.value))
const suggested = computed(() => defaultCompilationLayout(total.value))
const overShorts = computed(() => layout.value !== 'original' && total.value > MAX_SHORTS_SECONDS)
const videoCount = computed(() => new Set(items.value.map(i => i.videoId)).size)

watch(open, (isOpen) => {
  if (!isOpen) return
  layout.value = suggested.value
  burnSubtitles.value = true
  refusal.value = null
})

async function submit() {
  const compilation = props.compilation
  if (!compilation || !items.value.length || submitting.value) return
  const body: CreateClipBody = { layout: layout.value, burnSubtitles: burnSubtitles.value }
  submitting.value = true
  refusal.value = null
  try {
    const clip = await apiFetch<CompilationClip>(`/api/compilations/${encodeURIComponent(compilation.id)}/clips`, { method: 'POST', body })
    emit('problems', null)
    emit('created', clip)
    notify.success('已加入輸出佇列', '完成後可以在「輸出的剪輯」預覽與下載。')
    open.value = false
  }
  catch (err) {
    const problems = exportProblemIds(err)
    emit('problems', problems)
    if (problems) refusal.value = apiErrorMessage(err, '無法開始輸出')
    else notify.error(err, '無法開始輸出')
  }
  finally {
    submitting.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="輸出合集"
    :description="compilation ? `${items.length} 段（來自 ${videoCount} 支影片）・約 ${formatDuration(total)}` : undefined"
    :dismissible="!submitting"
    :ui="{ content: 'sm:max-w-2xl', footer: 'justify-end' }"
  >
    <template #body>
      <div class="space-y-6">
        <UAlert
          v-if="refusal"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          title="有片段不能輸出"
          :description="refusal"
          :ui="{ description: 'whitespace-pre-line' }"
          data-testid="compilation-export-refusal"
        />

        <fieldset>
          <legend class="mb-2 text-sm font-medium text-highlighted">
            版型
          </legend>
          <div class="grid gap-3 sm:grid-cols-3">
            <label
              v-for="l in LAYOUTS"
              :key="l"
              class="relative flex cursor-pointer flex-col gap-2 rounded-lg border p-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary"
              :class="layout === l ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-default hover:bg-elevated/50'"
            >
              <input v-model="layout" type="radio" name="compilation-layout" :value="l" class="sr-only">
              <span class="flex h-20 items-center justify-center rounded-md bg-elevated/70 text-toned">
                <LayoutSchematic :layout="l" class="h-16 w-auto" />
              </span>
              <span class="flex items-center gap-1.5">
                <span class="font-medium text-highlighted">{{ layoutLabels[l] }}</span>
                <UBadge v-if="l === suggested" label="建議" size="sm" color="neutral" variant="soft" />
                <UIcon v-if="layout === l" name="i-lucide-circle-check" class="ml-auto size-4 text-primary" />
              </span>
              <span class="text-xs leading-relaxed text-muted">{{ compilationLayoutDescriptions[l] }}</span>
            </label>
          </div>
        </fieldset>

        <USwitch
          v-model="burnSubtitles"
          label="燒錄字幕"
          description="把每段的逐字稿字幕直接燒進畫面。不論是否燒錄，都會另外產生一個時間從頭算起的 .srt 字幕檔。"
        />

        <ul class="space-y-1.5 text-xs text-muted">
          <li v-if="overShorts" class="flex gap-1.5 text-warning">
            <UIcon name="i-lucide-triangle-alert" class="mt-px size-3.5 shrink-0" />{{ SHORTS_WARNING }}
          </li>
          <li class="flex gap-1.5">
            <UIcon name="i-lucide-ratio" class="mt-px size-3.5 shrink-0" />不同解析度、幀率的影片會統一成同一規格（任一支超過 30 fps 就用 60 fps，否則 30 fps），段與段之間直接接上。
          </li>
          <li class="flex gap-1.5">
            <UIcon name="i-lucide-list-ordered" class="mt-px size-3.5 shrink-0" />會一起產生 YouTube 章節時間表（每段一行影片標題），可以貼進影片說明。
          </li>
          <li class="flex gap-1.5">
            <UIcon name="i-lucide-captions" class="mt-px size-3.5 shrink-0" />使用現在的片段與逐字稿；之後再修改合集、起訖點或逐字稿，都不會影響這支剪輯。
          </li>
          <li class="flex gap-1.5">
            <UIcon name="i-lucide-list-video" class="mt-px size-3.5 shrink-0" />和一般剪輯一起排隊輸出，一次一支；可以關掉頁面，稍後再回來下載。
          </li>
        </ul>
      </div>
    </template>

    <template #footer="{ close }">
      <UButton label="取消" color="neutral" variant="ghost" :disabled="submitting" @click="close" />
      <UButton
        label="開始輸出"
        icon="i-lucide-scissors"
        :loading="submitting"
        :disabled="!items.length"
        data-testid="start-compilation-export"
        @click="submit"
      />
    </template>
  </UModal>
</template>
