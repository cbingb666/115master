<template>
  <ul v-if="core" class="-mx-2 flex flex-col gap-0.5">
    <li v-for="stream in core.audioStreams" :key="stream.id">
      <Button
        variant="ghost"
        size="sm"
        block
        class="group h-auto min-h-9 justify-between gap-2 rounded-lg border-0 px-2 py-1.5"
        :active="core.audioStreamId === stream.id"
        :aria-pressed="core.audioStreamId === stream.id"
        :disabled="!core.isSupportStream(stream)"
        @click="select(stream.id)"
      >
        <span class="min-w-0 truncate">{{ stream.id }}. {{ stream.metadata.title ?? 'Untitled' }}</span>
        <span class="shrink-0 text-xs opacity-60 group-disabled:opacity-100">{{ stream.metadata.language }}</span>
      </Button>
    </li>
  </ul>
</template>

<script setup lang="ts">
import { Button } from '@115master/ui'
import { computed } from 'vue'
import { PlayerCoreType } from '@/components/XPlayer/hooks/playerCore/types'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'

const ctx = usePlayerContext()
const core = computed(() => ctx.playerCore.value?.type === PlayerCoreType.AvPlayer ? ctx.playerCore.value : undefined)

function select(id: number) {
  const stream = core.value?.audioStreams.find(stream => stream.id === id)
  if (!stream || !core.value?.isSupportStream(stream))
    return
  void core.value.setAudioStream(id)
}
</script>
