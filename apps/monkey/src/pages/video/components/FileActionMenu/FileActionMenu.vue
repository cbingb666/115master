<template>
  <PlayerControlSurface>
    <ul :class="styles.root">
      <li
        v-for="action in actions"
        :key="action.id"
        :class="styles.item"
      >
        <Button
          variant="ghost"
          shape="circle"
          :class="styles.button"
          :aria-label="action.label"
          :title="action.label"
          @click="() => action.onAction(props.ctx)"
        >
          <Icon :name="action.icon" :class="[styles.icon, action.iconColor]" />
        </Button>
      </li>
    </ul>
  </PlayerControlSurface>
</template>

<script setup lang="ts">
import type { FileActionMenuProps } from './FileActionMenu.types'
import { Button } from '@115master/ui'
import PlayerControlSurface from '@/components/XPlayer/components/Controls/PlayerControlSurface'
import { Icon } from '@/icons'
import { clsx } from '@/utils/clsx'

const props = defineProps<FileActionMenuProps>()

const styles = clsx({
  root: 'flex items-center',
  item: 'flex items-center',
  button: 'text-base-content',
  icon: 'size-7',
})
</script>
