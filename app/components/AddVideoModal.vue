<script setup lang="ts">
import type { MediaInfo, SourceKind, SourceVideo, UploadResult, WatchFolderFile, YoutubeInfo } from '~~/shared/types/domain'
import { type BatchSource, createAddBatch, type YoutubeLine } from '~/utils/add-batch'
import { uploadFile } from '~/utils/upload'

const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ added: [video: SourceVideo] }>()
const notify = useNotify()

const batch = createAddBatch({
  probeFile: filePath => apiFetch<MediaInfo>('/api/probe', { method: 'POST', body: { filePath } }),
  probeYoutube: url => apiFetch<YoutubeInfo>('/api/youtube/probe', { method: 'POST', body: { url } }),
  upload: (file, onProgress) => uploadFile<UploadResult>(file, { onProgress }),
  deleteUpload: uploadId => apiFetch(`/api/uploads/${encodeURIComponent(uploadId)}`, { method: 'DELETE' }),
  addVideo: body => apiFetch<SourceVideo>('/api/videos', { method: 'POST', body }),
})

const tab = ref<string | number>('folder')
/** The source of the batch in the list; null while picking. */
const batchKind = ref<SourceKind | null>(null)
/** Kept while the list is shown so 「上一步」 shows the picks again. */
const folderSelected = ref<string[]>([])
const youtubeText = ref('')
/** Asking before throwing uploads away: on close, or on 上一步. */
const confirmFor = ref<'close' | 'back' | null>(null)
/** What the question says, fixed when it opens so it does not change while it fades out. */
const confirmText = ref<{ action: 'close' | 'back', uploading: boolean }>({ action: 'close', uploading: false })

const tabs = [
  { label: '影片資料夾', value: 'folder', icon: 'i-lucide-folder-open', testid: 'folder-tab' },
  { label: '上傳檔案', value: 'upload', icon: 'i-lucide-upload', testid: 'upload-tab' },
  { label: 'YouTube', value: 'youtube', icon: 'i-lucide-youtube', testid: 'youtube-tab' },
]

const description = computed(() => {
  if (!batchKind.value) return '從影片資料夾勾選錄影檔、上傳影片檔，或貼上 YouTube 連結；一次可以加入多支。'
  if (batch.submitted && batch.rows.some(r => r.status === 'failed')) return '標紅的影片無法加入，原因寫在那一列；其他的已加入影片庫。'
  return batchKind.value === 'youtube'
    ? '確認影片資訊並選好語言；按「加入」後依影片日期從舊到新排隊下載與分析。'
    : '確認影片資訊並選好語言與音軌；按「加入」後依影片日期從舊到新排隊分析。'
})

/** Esc, clicking outside and the close button all ask first while uploads would be lost. */
const dismissible = computed(() => !batch.needsDiscardConfirm && !batch.submitting)

const confirmOpen = computed({
  get: () => confirmFor.value !== null,
  set: (value) => {
    if (!value) confirmFor.value = null
  },
})
const confirmTitle = computed(() => (confirmText.value.uploading ? '要取消上傳嗎？' : '要放棄已上傳的檔案嗎？'))
const confirmDescription = computed(() => (confirmText.value.uploading
  ? '還沒上傳完的檔案會中止，已上傳但還沒加入影片庫的暫存檔會刪除。'
  : '這些檔案還沒加入影片庫，暫存檔會刪除；要加入的話得重新上傳。'))

function askDiscard(action: 'close' | 'back') {
  confirmText.value = { action, uploading: batch.uploading }
  confirmFor.value = action
}

watch(open, (isOpen) => {
  if (isOpen) return
  void batch.discard()
  batchKind.value = null
  tab.value = 'folder'
  folderSelected.value = []
  youtubeText.value = ''
  confirmFor.value = null
})

// leaving the page with the dialog open: cancel running uploads and delete the copies not added
onBeforeUnmount(() => {
  void batch.discard()
})

// every row removed from the list: back to picking
watch(() => batch.rows.length, (n) => {
  if (n === 0 && batchKind.value && !batch.submitting) batchKind.value = null
})

function startBatch(kind: SourceKind, sources: BatchSource[]) {
  batchKind.value = kind
  void batch.start(sources)
}

function pickFolderFiles(files: WatchFolderFile[]) {
  startBatch('watch-folder', files.map(file => ({ kind: 'watch-folder', file })))
}

function pickUploads(videos: File[], rejected: File[]) {
  startBatch('upload', [
    ...videos.map(file => ({ kind: 'upload' as const, file })),
    ...rejected.map(file => ({ kind: 'upload' as const, file, error: `「${file.name}」看起來不是影片檔` })),
  ])
}

function pickYoutube(lines: YoutubeLine[]) {
  startBatch('youtube', lines.map(line => ({ kind: 'youtube', line })))
}

function requestClose() {
  if (batch.submitting) return
  if (batch.needsDiscardConfirm) askDiscard('close')
  else open.value = false
}

function back() {
  if (batch.submitting) return
  if (batch.needsDiscardConfirm) {
    askDiscard('back')
    return
  }
  void batch.discard()
  batchKind.value = null
}

function confirmDiscard() {
  const action = confirmFor.value
  confirmFor.value = null
  if (action === 'close') {
    open.value = false
  }
  else if (action === 'back') {
    void batch.discard()
    batchKind.value = null
  }
}

async function submit() {
  const result = await batch.submit()
  // oldest first: the library (newest added on top) ends with the newest Video Date on top
  for (const video of result.added) emit('added', video)
  const n = result.added.length
  const skipped = batch.rows.filter(r => r.status === 'in-library').length
  if (n > 0) {
    const notes = [n === 1 ? `「${result.added[0]!.title}」開始排隊分析。` : '依影片日期從舊到新排隊分析。']
    if (skipped) notes.push(`${skipped} 支已在影片庫，已略過。`)
    notify.success(n === 1 ? '已加入影片庫' : `已加入 ${n} 支影片`, notes.join(''))
  }
  if (!batch.rows.some(r => r.status === 'failed')) open.value = false
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="加入影片"
    :description="description"
    :dismissible="dismissible"
    :close="false"
    :ui="{ content: 'sm:max-w-3xl' }"
    @close:prevent="requestClose"
  >
    <template #actions>
      <UButton
        icon="i-lucide-x"
        color="neutral"
        variant="ghost"
        aria-label="關閉"
        class="absolute end-4 top-4"
        :disabled="batch.submitting"
        @click="requestClose"
      />
    </template>

    <template #body>
      <AddVideoBatch
        v-if="batchKind"
        :batch="batch"
        :kind="batchKind"
        @back="back"
        @submit="submit"
        @close="requestClose"
        @navigate="open = false"
      />
      <div v-else class="space-y-4">
        <UTabs v-model="tab" :items="tabs" :content="false" variant="link" class="w-full">
          <template #default="{ item }">
            <span :data-testid="item.testid">{{ item.label }}</span>
          </template>
        </UTabs>
        <WatchFolderPicker v-if="tab === 'folder'" v-model:selected="folderSelected" @next="pickFolderFiles" @navigate="open = false" />
        <UploadPicker v-else-if="tab === 'upload'" @pick="pickUploads" />
        <YoutubePicker v-else-if="tab === 'youtube'" v-model:text="youtubeText" @next="pickYoutube" />
      </div>

      <UModal
        v-model:open="confirmOpen"
        :title="confirmTitle"
        :description="confirmDescription"
        :ui="{ footer: 'justify-end' }"
      >
        <template #footer>
          <UButton label="繼續" color="neutral" variant="outline" @click="confirmFor = null" />
          <UButton
            :label="confirmText.action === 'back' ? '取消並重新選擇' : '取消並關閉'"
            color="error"
            data-testid="add-discard-confirm"
            @click="confirmDiscard"
          />
        </template>
      </UModal>
    </template>
  </UModal>
</template>
