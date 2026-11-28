<script setup lang="ts">
import { parseYoutubeLines, type YoutubeLine } from '~/utils/add-batch'
import { YOUTUBE_LINES_PLACEHOLDER } from '~/utils/youtube'

const emit = defineEmits<{ next: [lines: YoutubeLine[]] }>()
/** The typed links, one per line; kept by the dialog so 「上一步」 shows them again. */
const text = defineModel<string>('text', { default: '' })

const parsed = computed(() => parseYoutubeLines(text.value))
const invalid = computed(() => parsed.value.lines.filter((l): l is Extract<YoutubeLine, { ok: false }> => !l.ok))

function next() {
  if (parsed.value.valid > 0) emit('next', parsed.value.lines)
}
</script>

<template>
  <form class="space-y-4" novalidate @submit.prevent="next">
    <UFormField
      label="YouTube 連結"
      name="youtube-urls"
      help="一行貼一個影片的連結（一般影片或直播重播），不支援播放清單或頻道。同一支影片貼兩次只算一支。"
    >
      <UTextarea
        v-model="text"
        :rows="4"
        autoresize
        :maxrows="12"
        autocomplete="off"
        spellcheck="false"
        :placeholder="YOUTUBE_LINES_PLACEHOLDER"
        class="mt-1 w-full"
        :ui="{ base: 'font-mono text-sm' }"
        autofocus
        data-testid="youtube-url-input"
        @keydown.ctrl.enter.prevent="next"
        @keydown.meta.enter.prevent="next"
      />
    </UFormField>

    <div v-if="parsed.lines.length || parsed.duplicates" class="space-y-2 text-sm" aria-live="polite">
      <p class="text-muted" data-testid="youtube-lines-summary">
        {{ parsed.valid }} 支影片<template v-if="parsed.duplicates">・重複的 {{ parsed.duplicates }} 個連結已合併</template><template v-if="invalid.length">・{{ invalid.length }} 行不能加入</template>
      </p>
      <ul v-if="invalid.length" class="space-y-1">
        <li v-for="(line, i) in invalid" :key="i" class="flex gap-1.5 text-error">
          <UIcon name="i-lucide-circle-alert" class="mt-0.5 size-4 shrink-0" />
          <span class="min-w-0"><span class="break-all font-mono text-xs">{{ line.input }}</span><br>{{ line.message }}</span>
        </li>
      </ul>
    </div>

    <div class="flex items-center justify-end">
      <UButton
        type="submit"
        label="讀取影片資訊"
        icon="i-lucide-search"
        :disabled="parsed.valid === 0"
        data-testid="youtube-probe-button"
      />
    </div>

    <p class="flex gap-1.5 text-xs text-dimmed">
      <UIcon name="i-lucide-info" class="mt-0.5 size-3.5 shrink-0" />
      <span>每支影片約 5–20 秒讀完，一次讀幾支。影片檔在分析的第一步才下載（最高 1080p）。不支援私人影片、會員限定影片與需要登入才能看的影片；不公開的影片可以。</span>
    </p>
  </form>
</template>
