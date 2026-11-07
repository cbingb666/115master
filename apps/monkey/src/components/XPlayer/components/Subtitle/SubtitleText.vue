<template>
  <span :class="{ 'subtitle-comic': comic }" :style="subtitleTextStyle(appearance)">
    <span v-if="comic" aria-hidden="true" class="subtitle-comic-outer" :data-text="text" />{{ text }}
  </span>
</template>

<script setup lang="ts">
import type { SubtitleAppearance } from '../../types'
import { computed } from 'vue'
import { DEFAULT_SUBTITLE_APPEARANCE, subtitleOutlineEnabled, subtitleOutlineStyle, subtitleTextStyle } from '../../subtitleAppearance'

const props = withDefaults(defineProps<{
  text: string
  appearance?: SubtitleAppearance
}>(), { appearance: () => ({ ...DEFAULT_SUBTITLE_APPEARANCE }) })

const comic = computed(() => subtitleOutlineEnabled(props.appearance) && subtitleOutlineStyle(props.appearance) === 'comic')
</script>

<style scoped>
/* 两处宿主都定位字幕根节点；外层与正文共享字号、换行宽度及内边距。 */
.subtitle-comic {
  isolation: isolate;
}

.subtitle-comic-outer {
  position: absolute;
  inset: 0;
  z-index: -1;
  padding: inherit;
  pointer-events: none;
  color: transparent;
  -webkit-text-stroke: 0.24em #fff;
  paint-order: stroke fill;
  text-shadow: none;
}

.subtitle-comic-outer::before {
  content: attr(data-text);
}
</style>
