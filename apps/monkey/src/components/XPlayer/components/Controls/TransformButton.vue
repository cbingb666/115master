<template>
  <Button
    ref="buttonRef"
    variant="ghost"
    shape="circle"
    title="画面变换"
    @click="toggleMenu"
  >
    <Icon
      :class="styles.btn.icon"
      :name="I.TRANSFORM"
    />
  </Button>
  <Popup
    v-model:open="menuVisible"
    :anchor="buttonRef"
    placement="top"
    :class="[styles.popup]"
    aria-label="画面变换"
  >
    <TransformSettings />
  </Popup>
</template>

<script setup lang="ts">
import { Button, Popup } from '@115master/ui'
import { shallowRef } from 'vue'
import { controlStyles } from '@/components/XPlayer/styles/common'
import { I, Icon } from '@/icons'
import { clsx } from '@/utils/clsx'
import TransformSettings from './TransformSettings.vue'

const styles = clsx({
  ...controlStyles,
  popup: [
    'p-2',
    'select-none',
  ],
})

const buttonRef = shallowRef<HTMLElement>()
const menuVisible = shallowRef(false)
function toggleMenu() {
  menuVisible.value = !menuVisible.value
}
</script>
