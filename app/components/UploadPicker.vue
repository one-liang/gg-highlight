<script setup lang="ts">
const emit = defineEmits<{
  /** The picked files: `videos` will be uploaded, `rejected` are listed as not videos. */
  pick: [videos: File[], rejected: File[]]
}>()

const VIDEO_EXT_RE = /\.(?:mp4|m4v|mkv|mov|webm|flv|ts|mts|m2ts|avi|wmv|mpg|mpeg)$/i
const ACCEPT = 'video/*,.mkv,.flv,.ts,.mts,.m2ts,.mov,.mp4,.m4v,.webm,.avi,.wmv'

const error = ref<string | null>(null)
const dragDepth = ref(0)

function looksLikeVideo(f: File): boolean {
  return f.type.startsWith('video/') || VIDEO_EXT_RE.test(f.name)
}

function pickFiles(list: FileList | null | undefined) {
  if (!list || !list.length) return
  const all = Array.from(list)
  const videos = all.filter(looksLikeVideo)
  if (!videos.length) {
    error.value = all.length === 1 ? `「${all[0]!.name}」看起來不是影片檔。` : '選的檔案看起來都不是影片檔。'
    return
  }
  error.value = null
  emit('pick', videos, all.filter(f => !looksLikeVideo(f)))
}

function onInputChange(e: Event) {
  const el = e.target as HTMLInputElement
  pickFiles(el.files)
  el.value = ''
}

function onDragEnter(e: DragEvent) {
  if (!e.dataTransfer?.types.includes('Files')) return
  dragDepth.value++
}

function onDragLeave() {
  dragDepth.value = Math.max(0, dragDepth.value - 1)
}

function onDrop(e: DragEvent) {
  dragDepth.value = 0
  pickFiles(e.dataTransfer?.files)
}
</script>

<template>
  <div class="space-y-3">
    <label
      class="flex cursor-pointer flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed px-6 py-12 text-center transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary"
      :class="dragDepth > 0 ? 'border-primary bg-primary/5' : 'border-accented hover:border-primary/60 hover:bg-elevated/40'"
      @dragenter.prevent="onDragEnter"
      @dragover.prevent
      @dragleave.prevent="onDragLeave"
      @drop.prevent="onDrop"
    >
      <span class="flex size-12 items-center justify-center rounded-full bg-elevated">
        <UIcon name="i-lucide-upload" class="size-6 text-primary" />
      </span>
      <span>
        <span class="block font-medium text-highlighted">把影片拖到這裡，或點一下選擇檔案</span>
        <span class="mt-1 block text-sm text-muted">可以一次選多個檔案，支援 mp4、mkv、mov、webm 等格式</span>
      </span>
      <input type="file" multiple :accept="ACCEPT" class="sr-only" @change="onInputChange">
    </label>

    <UAlert
      v-if="error"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      :description="error"
      :close="true"
      @update:open="error = null"
    />

    <p class="flex gap-1.5 text-xs text-dimmed">
      <UIcon name="i-lucide-info" class="mt-0.5 size-3.5 shrink-0" />
      <span>檔案會一個接一個上傳，在 gg-highlight 的 data 資料夾存一份複本，佔用同樣的硬碟空間。OBS 錄影建議改用「影片資料夾」，直接引用原檔。</span>
    </p>
  </div>
</template>
