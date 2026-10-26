<template>
  <div class="flex min-h-0 min-w-0 flex-col sm:flex-row">
    <div class="@container/player relative min-h-0 min-w-0 flex-1" data-app-player-viewport>
      <slot />
    </div>
    <div
      v-if="subtitles.previewed.value"
      class="h-[65%] min-h-0 w-full shrink-0 cursor-auto sm:h-full sm:w-96 sm:max-w-[45%]"
      @keydown.stop
      @keyup.stop
    >
      <SubtitlePreview
        :items="subtitles.list.value ?? []"
        :preview-id="subtitles.previewed.value.id"
        :current-id="subtitles.current.value?.id"
        :current-time="playerCore?.canplay ? playerCore.currentTime : undefined"
        :can-apply="true"
        :can-seek="true"
        :seek-disabled="seekDisabled"
        :load="subtitles.loadPreview"
        @update:preview-id="selectPreview"
        @close="subtitles.closePreview"
        @apply="subtitles.applyPreview"
        @seek="subtitles.seekPreview"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { SubtitlePreview } from '@/components/SubtitlePreview'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'

const { subtitles, playerCore } = usePlayerContext()
const seekDisabled = computed(() => {
  const core = playerCore.value
  return !core?.canplay || !Number.isFinite(core.duration) || core.duration <= 0 || subtitles.previewSeeking.value
})

function selectPreview(id: string) {
  const item = subtitles.list.value?.find(item => item.id === id)
  if (item)
    subtitles.openPreview(item)
}
</script>
