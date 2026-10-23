<template>
  <div class="relative flex min-h-0 flex-col sm:h-full" data-player-shortcuts-preferences>
    <div data-player-shortcuts-content class="flex flex-col gap-6 pb-4 sm:mr-2 sm:min-h-0 sm:flex-1 sm:overflow-y-auto sm:pt-19 sm:pr-3 sm:pb-32 sm:pl-7 sm:[scrollbar-gutter:stable]">
      <section v-for="group in groups" :key="group.key">
        <h3 class="text-base-content mb-3 text-sm font-medium">
          {{ group.name }}
        </h3>
        <div class="divide-base-content/10 divide-y rounded-xl bg-(--ui-field-surface) px-3 sm:rounded-lg">
          <ShortcutsItem
            v-for="action in group.actions"
            :key="action.key"
            :action-key="action.key"
            :action="action.config"
            :key-bindings="action.keyBindings"
            :model="shortcuts"
            @update:key-bindings="shortcuts.updateActionKeyBindings(action.key, $event)"
            @reset="shortcuts.resetActionKeyBindings(action.key)"
          />
        </div>
      </section>
    </div>

    <div
      data-player-shortcuts-actions
      class="pointer-events-none sticky bottom-0 z-10 -mx-1 mt-auto flex shrink-0 justify-center px-3 pt-12 pb-3 sm:absolute sm:inset-x-0 sm:mx-0 sm:justify-end"
    >
      <FloatingDock :content-key="shortcuts.hasCustomConfig.value ? 'custom' : 'default'">
        <div role="toolbar" aria-label="快捷键配置操作" class="flex items-center gap-1 p-1">
          <input ref="fileInputRef" type="file" accept=".json" class="hidden" @change="handleFileChange">
          <Button variant="ghost" size="sm" class="sm:rounded-lg" @click="handleImport">
            <Icon :name="I.IMPORT" class="size-3.5" />
            导入
          </Button>
          <Button variant="ghost" size="sm" class="sm:rounded-lg" @click="handleExport">
            <Icon :name="I.EXPORT" class="size-3.5" />
            导出
          </Button>
          <Button v-if="shortcuts.hasCustomConfig.value" variant="ghost" size="sm" class="sm:rounded-lg" @click="handleResetAll">
            <Icon :name="I.RESET_ALL" class="size-3.5" />
            重置全部
          </Button>
        </div>
      </FloatingDock>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { ShortcutsPreference } from '@/components/XPlayer/components/Shortcuts/shortcuts.types'
import { Button, FloatingDock } from '@115master/ui'
import { computed, shallowRef } from 'vue'
import { useAppModal } from '@/app/modal'
import ShortcutsItem from '@/components/XPlayer/components/Shortcuts/components/ShortcutsItem.vue'
import { ACTION_GROUPS, EXPORT_FILE_PREFIX } from '@/components/XPlayer/components/Shortcuts/shortcuts.const'
import { useShortcutsModel } from '@/components/XPlayer/components/Shortcuts/shortcuts.hooks'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { I, Icon } from '@/icons'
import { VIDEO_SHORTCUTS } from '@/preferences/playerShortcuts'

const preferences = usePlayerPreferences()
const modal = useAppModal()
const preference = computed<ShortcutsPreference>({
  get: () => preferences.value.shortcutsPreference,
  set: value => preferences.value.shortcutsPreference = value,
})
const shortcuts = useShortcutsModel(preference, () => VIDEO_SHORTCUTS)
const fileInputRef = shallowRef<HTMLInputElement>()
const actions = computed(() => shortcuts.getActionList())
const groups = computed(() => Object.values(ACTION_GROUPS)
  .map(group => ({
    key: group.key,
    name: group.name,
    actions: actions.value.filter(action => action.config.group?.key === group.key),
  }))
  .filter(group => group.actions.length > 0))

function handleImport() {
  fileInputRef.value?.click()
}

function handleExport() {
  const url = URL.createObjectURL(new Blob([shortcuts.exportPreference()], { type: 'application/json' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `${EXPORT_FILE_PREFIX}-${Date.now()}.json`
  anchor.click()
  URL.revokeObjectURL(url)
}

function handleResetAll() {
  if (confirm('确定重置所有快捷键？'))
    shortcuts.resetAllActionKeyBindings()
}

function handleFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file)
    return

  const reader = new FileReader()
  reader.onload = (event) => {
    if (!shortcuts.importPreference(String(event.target?.result))) {
      void modal.alert({
        title: '快捷键导入失败',
        content: '配置文件不是有效的 JSON。',
      })
      return
    }
    void modal.alert({
      title: '快捷键导入成功',
      content: '已导入快捷键配置。',
    })
  }
  reader.readAsText(file)
  input.value = ''
}
</script>

<style>
[data-player-shortcuts-actions] {
  background: linear-gradient(
    to top,
    color-mix(in oklab, var(--ui-surface-bg, var(--color-base-100)) 96%, transparent) 0%,
    color-mix(in oklab, var(--ui-surface-bg, var(--color-base-100)) 84%, transparent) 55%,
    transparent 100%
  );
}
</style>
