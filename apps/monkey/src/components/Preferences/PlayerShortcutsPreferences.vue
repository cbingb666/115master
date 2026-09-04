<template>
  <div class="flex min-h-0 flex-col" data-player-shortcuts-preferences>
    <div class="flex flex-col gap-6 pb-4">
      <section v-for="group in groups" :key="group.key">
        <h3 class="text-base-content mb-3 text-sm font-medium">
          {{ group.name }}
        </h3>
        <div class="bg-base-content/5 divide-base-content/10 divide-y rounded-xl px-3">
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

    <div class="bg-base-100 border-base-content/10 sticky bottom-0 -mx-1 mt-auto flex justify-end gap-2 border-t px-1 py-3">
      <input ref="fileInputRef" type="file" accept=".json" class="hidden" @change="handleFileChange">
      <Button variant="ghost" size="sm" @click="handleImport">
        <Icon :name="I.IMPORT" class="size-3.5" />
        导入
      </Button>
      <Button variant="ghost" size="sm" @click="handleExport">
        <Icon :name="I.EXPORT" class="size-3.5" />
        导出
      </Button>
      <Button v-if="shortcuts.hasCustomConfig.value" variant="ghost" size="sm" @click="handleResetAll">
        <Icon :name="I.RESET_ALL" class="size-3.5" />
        重置全部
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { ShortcutsPreference } from '@/components/XPlayer/components/Shortcuts/shortcuts.types'
import { Button } from '@115master/ui'
import { computed, shallowRef } from 'vue'
import ShortcutsItem from '@/components/XPlayer/components/Shortcuts/components/ShortcutsItem.vue'
import { ACTION_GROUPS, EXPORT_FILE_PREFIX } from '@/components/XPlayer/components/Shortcuts/shortcuts.const'
import { useShortcutsModel } from '@/components/XPlayer/components/Shortcuts/shortcuts.hooks'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { I, Icon } from '@/icons'
import { VIDEO_SHORTCUTS } from '@/preferences/playerShortcuts'

const preferences = usePlayerPreferences()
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
    if (shortcuts.importPreference(String(event.target?.result)))
      alert('导入成功')
  }
  reader.readAsText(file)
  input.value = ''
}
</script>
