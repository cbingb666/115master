<template>
  <PlayerControlSurface>
    <ul :class="styles.root">
      <template v-for="(group, index) in groups" :key="group.map(action => action.id).join(':')">
        <li
          v-if="index > 0"
          role="separator"
          aria-orientation="vertical"
          class="bg-base-content/20 mx-2 h-6 w-px shrink-0"
        />
        <li
          v-for="action in group"
          :key="action.id"
          :class="styles.item"
          :title="action.disabled ? action.disabledReason : undefined"
        >
          <Button
            variant="ghost"
            shape="circle"
            :color="action.tone === 'destructive' ? 'error' : 'default'"
            :aria-label="action.label"
            :title="action.disabled ? action.disabledReason ?? action.label : action.label"
            :disabled="action.disabled"
            @click="() => action.onAction(props.ctx)"
          >
            <Icon :name="action.icon" :class="[styles.icon, !action.disabled && action.iconColor]" />
          </Button>
        </li>
      </template>
    </ul>
  </PlayerControlSurface>
</template>

<script setup lang="ts">
import type { FileActionMenuProps } from './FileActionMenu.types'
import { Button } from '@115master/ui'
import { computed } from 'vue'
import PlayerControlSurface from '@/components/XPlayer/components/Controls/PlayerControlSurface'
import { Icon } from '@/icons'
import { clsx } from '@/utils/clsx'

const props = defineProps<FileActionMenuProps>()

const groups = computed(() => props.groups
  .map(group => group.filter(action => action.id !== 'top'))
  .filter(group => group.length > 0))

const styles = clsx({
  root: 'flex items-center',
  item: 'flex items-center',
  icon: 'size-7',
})
</script>
