<script setup lang="ts">
import type { Language, SourceKind } from '~~/shared/types/domain'
import type { AddBatch } from '~/utils/add-batch'
import { languageLabels } from '~/utils/labels'
import { YOUTUBE_RIGHTS_NOTICE } from '~/utils/youtube'

const props = defineProps<{
  batch: AddBatch
  kind: SourceKind
}>()
const emit = defineEmits<{
  back: []
  submit: []
  close: []
  /** Followed a link away from the dialog (a video already in the Library). */
  navigate: []
}>()

const rows = computed(() => props.batch.rows)
const count = (status: string) => rows.value.filter(r => r.status === status).length
const inLibrary = computed(() => count('in-library'))
const failed = computed(() => count('failed'))
const added = computed(() => count('added'))
const ready = computed(() => props.batch.readyCount)
const canApplyLanguage = computed(() => !props.batch.submitting && rows.value.some(r => ['waiting', 'preparing', 'ready'].includes(r.status)))

const summary = computed(() => {
  const total = rows.value.length
  if (props.batch.preparing) {
    const pending = rows.value.filter(r => r.status === 'waiting' || r.status === 'preparing').length
    return props.kind === 'upload'
      ? `上傳中：已完成 ${total - pending} / ${total} 個檔案`
      : `讀取中：已讀完 ${total - pending} / ${total} 支`
  }
  const parts = props.batch.submitted
    ? [`已加入 ${added.value} 支`]
    : [`共 ${total} 支`, `${ready.value} 支可以加入`]
  if (props.batch.submitted && ready.value) parts.push(`${ready.value} 支可以加入`)
  if (inLibrary.value) parts.push(`${inLibrary.value} 支已在影片庫（略過）`)
  if (failed.value) parts.push(`${failed.value} 支無法加入`)
  return parts.join('・')
})

const showSubmit = computed(() => !props.batch.submitted || ready.value > 0)

function applyLanguage(language: Language) {
  props.batch.applyLanguage(language)
}
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="text-sm tabular-nums text-muted" aria-live="polite" data-testid="add-batch-summary">
        {{ summary }}
      </p>
      <div v-if="canApplyLanguage" class="flex items-center gap-2">
        <span class="text-sm text-muted">語言全部套用</span>
        <UFieldGroup size="sm">
          <UButton
            label="中文"
            color="neutral"
            variant="outline"
            :aria-label="`語言全部套用：${languageLabels.zh}`"
            @click="applyLanguage('zh')"
          />
          <UButton
            label="English"
            color="neutral"
            variant="outline"
            :aria-label="`語言全部套用：${languageLabels.en}`"
            @click="applyLanguage('en')"
          />
        </UFieldGroup>
      </div>
    </div>

    <ul class="max-h-[50vh] divide-y divide-default overflow-y-auto rounded-lg border border-default" data-testid="add-batch-list">
      <AddVideoBatchRow
        v-for="row in rows"
        :key="row.key"
        :row="row"
        :locked="batch.submitting"
        @language="lang => batch.setLanguage(row.key, lang)"
        @audio-track="index => batch.setAudioTrack(row.key, index)"
        @retry="batch.retry(row.key)"
        @remove="batch.remove(row.key)"
        @navigate="emit('navigate')"
      />
    </ul>

    <template v-if="kind === 'youtube'">
      <p class="flex gap-1.5 text-xs text-muted">
        <UIcon name="i-lucide-info" class="mt-0.5 size-3.5 shrink-0" />
        <span>聊天室重播與重播熱度會一起用來找精華片段；沒有的話就只看音量與逐字稿。</span>
      </p>
      <UAlert
        color="neutral"
        variant="subtle"
        icon="i-lucide-shield-alert"
        :description="YOUTUBE_RIGHTS_NOTICE"
        data-testid="youtube-rights-notice"
      />
    </template>
    <p v-else class="flex gap-1.5 text-xs text-muted">
      <UIcon name="i-lucide-info" class="mt-0.5 size-3.5 shrink-0" />
      <span>分析用音軌只用在語音辨識，預覽與輸出的剪輯一律使用音軌 1（完整混音）。OBS 若有把麥克風分軌，選只有麥克風的那一軌辨識會更準。</span>
    </p>

    <div class="flex items-center justify-between gap-2 border-t border-default pt-4">
      <UButton
        v-if="!batch.submitted"
        label="上一步"
        icon="i-lucide-arrow-left"
        color="neutral"
        variant="ghost"
        :disabled="batch.submitting"
        @click="emit('back')"
      />
      <span v-else />
      <div class="flex items-center gap-3">
        <span v-if="batch.preparing && showSubmit" class="text-xs text-dimmed">全部讀完才能加入</span>
        <UButton
          v-if="showSubmit"
          :label="`加入 ${ready} 支`"
          :icon="kind === 'youtube' ? 'i-lucide-download' : 'i-lucide-sparkles'"
          :loading="batch.submitting"
          :disabled="!batch.canSubmit"
          data-testid="add-batch-submit"
          @click="emit('submit')"
        />
        <UButton v-else label="關閉" color="neutral" variant="outline" data-testid="add-batch-close" @click="emit('close')" />
      </div>
    </div>
  </div>
</template>
