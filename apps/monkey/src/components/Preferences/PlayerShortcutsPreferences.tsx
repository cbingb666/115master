import type { InputHandle } from '@115master/ui'
import type { ActionKey, ShortcutsPreference } from '@/components/XPlayer/components/Shortcuts/shortcuts.types'
import { Button, Input } from '@115master/ui'
import { computed, defineComponent, inject, nextTick, shallowRef, Teleport, watch } from 'vue'
import { useAppModal } from '@/app/modal'
import ShortcutsItem from '@/components/XPlayer/components/Shortcuts/components/ShortcutsItem'
import { ACTION_GROUPS, EXPORT_FILE_PREFIX } from '@/components/XPlayer/components/Shortcuts/shortcuts.const'
import { useShortcutsModel } from '@/components/XPlayer/components/Shortcuts/shortcuts.hooks'
import { formatKeyDisplay } from '@/components/XPlayer/components/Shortcuts/shortcuts.utils'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { I, Icon } from '@/icons'
import { VIDEO_SHORTCUTS } from '@/preferences/playerShortcuts'
import { PreferencesSearchTargetKey } from './searchTarget'
import './PlayerShortcutsPreferences.css'

export default defineComponent({
  name: 'PlayerShortcutsPreferences',

  setup() {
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
        keepPreviousVisible: true,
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
            keepPreviousVisible: true,
            content: '配置文件不是有效的 JSON。',
          })
          return
        }
        void modal.alert({
          title: '快捷键已导入',
          keepPreviousVisible: true,
        })
      }
      reader.readAsText(file)
      input.value = ''
    }

    return () => (
      <div class="relative flex min-h-0 flex-col sm:h-full" data-player-shortcuts-preferences="">
        <Teleport to={headerSearchTarget.value ?? undefined} disabled={!headerSearchTarget.value}>
          <div class={['min-w-0', !headerSearchTarget.value && 'shrink-0 pb-5 sm:pt-6 sm:pr-[calc(1.5rem+var(--ui-scrollbar-size,0.5rem))] sm:pl-6']}>
            <Input
              ref={searchInputRef}
              modelValue={searchQuery.value}
              onUpdate:modelValue={value => searchQuery.value = String(value)}
              size="sm"
              class="app-field-soft"
              aria-label="搜索快捷键"
              placeholder="搜索"
              v-slots={{
                prefix: () => <Icon name={I.SEARCH} size="sm" class="ui-text-muted" aria-hidden="true" />,
                ...(searchQuery.value && {
                  suffix: () => (
                    <Button
                      variant="ghost"
                      size="xs"
                      shape="square"
                      aria-label="清空搜索"
                      title="清空搜索"
                      onClick={clearSearch}
                    >
                      <Icon name={I.CLOSE} size="xs" aria-hidden="true" />
                    </Button>
                  ),
                }),
              }}
            />
            <p role="status" aria-live="polite" class="sr-only">{searchFeedback.value}</p>
          </div>
        </Teleport>

        <div
          data-player-shortcuts-content=""
          class={[
            'flex flex-col gap-7 pb-4 sm:mr-2 sm:min-h-0 sm:flex-1 sm:overflow-y-auto sm:pr-4 sm:pb-28 sm:pl-6 sm:[scrollbar-gutter:stable]',
            headerSearchTarget.value && 'sm:pt-6',
          ]}
        >
          {groups.value.map(group => (
            <section key={group.key}>
              <h3 class="ui-text-muted mb-2 px-3 text-xs font-medium">{group.name}</h3>
              <div class="divide-base-content/6 divide-y rounded-xl bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))] px-3 sm:rounded-lg">
                {group.actions.map(action => (
                  <ShortcutsItem
                    key={action.key}
                    actionKey={action.key}
                    action={action.config}
                    keyBindings={action.keyBindings}
                    model={shortcuts}
                    onUpdate:key-bindings={value => handleActionChange(action.key, () => shortcuts.updateActionKeyBindings(action.key, value))}
                    onReset={() => handleActionChange(action.key, () => shortcuts.resetActionKeyBindings(action.key))}
                  />
                ))}
              </div>
            </section>
          ))}

          {groups.value.length === 0 && (
            <div class="flex flex-col items-center gap-2 py-10 text-center">
              <p class="text-sm font-medium">未找到匹配的快捷键</p>
              <p class="ui-text-muted text-xs">试试其他操作名或快捷键</p>
              <Button variant="ghost" size="sm" aria-label="清空搜索并显示全部" onClick={clearSearch}>
                清空搜索
              </Button>
            </div>
          )}
        </div>

        <div
          data-player-shortcuts-actions=""
          class="pointer-events-none sticky bottom-0 z-10 -mx-1 mt-auto flex shrink-0 justify-end px-1 pt-12 pb-1 sm:absolute sm:inset-x-0 sm:mx-0 sm:px-6 sm:pb-6"
        >
          <div role="toolbar" aria-label="快捷键配置操作" class="pointer-events-auto flex flex-wrap items-center justify-end gap-2">
            <input ref={fileInputRef} type="file" accept=".json" class="hidden" onChange={handleFileChange} />
            <Button variant="solid" size="sm" class="sm:rounded-lg" onClick={handleImport}>
              <Icon name={I.IMPORT} size="sm" aria-hidden="true" />
              导入
            </Button>
            <Button variant="solid" size="sm" class="sm:rounded-lg" onClick={handleExport}>
              <Icon name={I.EXPORT} size="sm" aria-hidden="true" />
              导出
            </Button>
            {shortcuts.hasCustomConfig.value && (
              <Button variant="solid" size="sm" class="sm:rounded-lg" onClick={handleResetAll}>
                <Icon name={I.RESET_ALL} size="sm" aria-hidden="true" />
                重置全部
              </Button>
            )}
          </div>
        </div>
      </div>
    )
  },
})
