<template>
  <div class="flex flex-col gap-2">
    <div class="grid grid-cols-2 gap-x-3 gap-y-3">
      <fieldset
        v-for="(value, key) in enhance.enhanceParams.values"
        :key="key"
        class="m-0 min-w-0 p-0"
      >
        <legend class="mb-1.5 flex w-full items-center justify-between p-0 text-xs font-medium">
          {{ enhance.ENHANCE_PARAMS_CONFIG[key].name }}
          <span class="text-base-content/60 text-xs tabular-nums">{{ value.value }}</span>
        </legend>
        <input
          type="range"
          class="range range-xs range-primary block w-full"
          :aria-label="enhance.ENHANCE_PARAMS_CONFIG[key].name"
          :value="value.value"
          :min="enhance.ENHANCE_PARAMS_CONFIG[key].min"
          :max="enhance.ENHANCE_PARAMS_CONFIG[key].max"
          :step="enhance.ENHANCE_PARAMS_CONFIG[key].step"
          @input="value.value = ($event.target as HTMLInputElement).valueAsNumber"
        >
      </fieldset>
    </div>
    <div role="group" aria-label="HDR设置" class="flex items-center justify-between gap-2 py-1 text-sm">
      <span>禁用HDR</span>
      <input
        v-model="enhance.disabledHDR.value"
        type="checkbox"
        aria-label="禁用HDR"
        class="toggle toggle-primary toggle-sm"
      >
    </div>
    <Button
      variant="solid"
      size="sm"
      block
      class="x-player-settings-reset h-8 rounded-lg border-0"
      aria-label="重置色彩"
      :disabled="!enhance.enhanceParams.isEnabled.value && !enhance.disabledHDR.value"
      @click="enhance.reset"
    >
      <Icon :name="I.RESTART" size="sm" aria-hidden="true" />
      重置
    </Button>
  </div>
</template>

<script setup lang="ts">
import { Button } from '@115master/ui'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { I, Icon } from '@/icons'

const enhance = usePlayerContext().videoEnhance
</script>
