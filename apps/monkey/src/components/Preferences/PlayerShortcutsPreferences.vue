<template>
  <div class="relative flex min-h-0 flex-col sm:h-full" data-player-shortcuts-preferences>
    <Teleport :to="headerSearchTarget" :disabled="!headerSearchTarget">
      <div class="min-w-0" :class="!headerSearchTarget && 'shrink-0 pb-5 sm:pt-6 sm:pr-[calc(1.5rem+var(--ui-scrollbar-size,0.5rem))] sm:pl-6'">
        <Input ref="searchInputRef" v-model="searchQuery" size="sm" class="app-field-soft" aria-label="搜索快捷键" placeholder="搜索">
          <template #prefix>
            <Icon :name="I.SEARCH" size="sm" class="ui-text-muted" aria-hidden="true" />
          </template>
          <template v-if="searchQuery" #suffix>
            <Button variant="ghost" size="xs" shape="square" aria-label="清空搜索" title="清空搜索" @click="clearSearch">
              <Icon :name="I.CLOSE" size="xs" aria-hidden="true" />
            </Button>
          </template>
        </Input>
        <p role="status" aria-live="polite" class="sr-only">
          {{ searchFeedback }}
        </p>
      </div>
    </Teleport>

    <div data-player-shortcuts-content class="flex flex-col gap-7 pb-4 sm:mr-2 sm:min-h-0 sm:flex-1 sm:overflow-y-auto sm:pr-4 sm:pb-28 sm:pl-6 sm:[scrollbar-gutter:stable]" :class="headerSearchTarget && 'sm:pt-6'">
      <section v-for="group in groups" :key="group.key">
        <h3 class="ui-text-muted mb-2 px-3 text-xs font-medium">
          {{ group.name }}
        </h3>
        <div class="divide-base-content/6 divide-y rounded-xl bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))] px-3 sm:rounded-lg">
          <ShortcutsItem
            v-for="action in group.actions"
            :key="action.key"
            :action-key="action.key"
            :action="action.config"
            :key-bindings="action.keyBindings"
            :model="shortcuts"
            @update:key-bindings="handleActionChange(action.key, () => shortcuts.updateActionKeyBindings(action.key, $event))"
            @reset="handleActionChange(action.key, () => shortcuts.resetActionKeyBindings(action.key))"
          />
        </div>
      </section>

      <div v-if="!groups.length" class="flex flex-col items-center gap-2 py-10 text-center">
        <p class="text-sm font-medium">
          未找到匹配的快捷键
        </p>
        <p class="ui-text-muted text-xs">
          试试其他操作名或快捷键
        </p>
        <Button variant="ghost" size="sm" aria-label="清空搜索并显示全部" @click="clearSearch">
          清空搜索
        </Button>
      </div>
    </div>

    <div
      data-player-shortcuts-actions
      class="pointer-events-none sticky bottom-0 z-10 -mx-1 mt-auto flex shrink-0 justify-end px-1 pt-12 pb-1 sm:absolute sm:inset-x-0 sm:mx-0 sm:px-6 sm:pb-6"
    >
      <div role="toolbar" aria-label="快捷键配置操作" class="pointer-events-auto flex flex-wrap items-center justify-end gap-2">
        <input ref="fileInputRef" type="file" accept=".json" class="hidden" @change="handleFileChange">
        <Button variant="solid" size="sm" class="sm:rounded-lg" @click="handleImport">
          <Icon :name="I.IMPORT" size="sm" aria-hidden="true" />
          导入
        </Button>
        <Button variant="solid" size="sm" class="sm:rounded-lg" @click="handleExport">
          <Icon :name="I.EXPORT" size="sm" aria-hidden="true" />
          导出
        </Button>
        <Button v-if="shortcuts.hasCustomConfig.value" variant="solid" size="sm" class="sm:rounded-lg" @click="handleResetAll">
          <Icon :name="I.RESET_ALL" size="sm" aria-hidden="true" />
          重置全部
        </Button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { InputHandle } from '@115master/ui'
import type { ActionKey, ShortcutsPreference } from '@/components/XPlayer/components/Shortcuts/shortcuts.types'
import { Button, Input } from '@115master/ui'
import { computed, inject, nextTick, shallowRef, watch } from 'vue'
import { useAppModal } from '@/app/modal'
import ShortcutsItem from '@/components/XPlayer/components/Shortcuts/components/ShortcutsItem.vue'
import { ACTION_GROUPS, EXPORT_FILE_PREFIX } from '@/components/XPlayer/components/Shortcuts/shortcuts.const'
import { useShortcutsModel } from '@/components/XPlayer/components/Shortcuts/shortcuts.hooks'
import { formatKeyDisplay } from '@/components/XPlayer/components/Shortcuts/shortcuts.utils'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { I, Icon } from '@/icons'
import { VIDEO_SHORTCUTS } from '@/preferences/playerShortcuts'
import { PreferencesSearchTargetKey } from './searchTarget'

const preferences = usePlayerPreferences()
const modal = useAppModal()
const preference = computed<ShortcutsPreference>({
  get: () => preferences.value.shortcutsPreference,
  set: value => preferences.value.shortcutsPreference = value,
})
const shortcuts = useShortcutsModel(preference, () => VIDEO_SHORTCUTS)
const headerSearchTarget = inject(PreferencesSearchTargetKey, shallowRef(null))
const fileInputRef = shallowRef<HTMLInputElement>()
const searchInputRef = shallowRef<InputHandle>()
const searchQuery = shallowRef('')
const searchFeedback = shallowRef('')
const searchTerms = computed(() => searchQuery.value.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean))
const actions = computed(() => shortcuts.getActionList())
const groups = computed(() => Object.values(ACTION_GROUPS)
  .map(group => ({
    key: group.key,
    name: group.name,
    actions: actions.value.filter((action) => {
      if (action.config.group?.key !== group.key)
        return false
      const displayedBindings = action.keyBindings.map(formatKeyDisplay)
      const searchable = [action.config.name, group.name, ...action.keyBindings, ...displayedBindings, ...displayedBindings.map(value => value.replace(/\s+/g, ''))]
        .join(' ')
        .toLocaleLowerCase()
      return searchTerms.value.every(term => searchable.includes(term))
    }),
  }))
  .filter(group => group.actions.length > 0))
watch(searchQuery, () => searchFeedback.value = '')

async function handleActionChange(actionKey: ActionKey, change: () => void) {
  const focused = document.activeElement
  const name = shortcuts.mergedActionMap.value[actionKey]?.name ?? '快捷键'
  searchFeedback.value = ''
  change()
  await nextTick()
  const stillVisible = groups.value.some(group => group.actions.some(action => action.key === actionKey))
  if (!searchTerms.value.length || stillVisible || !focused || focused.isConnected)
    return

  searchFeedback.value = `已更新「${name}」`
  searchInputRef.value?.focus({ preventScroll: true })
  searchInputRef.value?.select()
}

function clearSearch() {
  searchQuery.value = ''
  searchInputRef.value?.focus()
}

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

async function handleResetAll() {
  const confirmed = await modal.confirm({
    title: '重置全部快捷键',
    content: '所有自定义快捷键将恢复为默认设置。',
    confirmText: '恢复默认',
    cancelText: '取消',
  })
  if (confirmed)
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
