import type { ActionGroup, ActionKey } from '@115master/shared/shortcuts'
import type { InputHandle, ShortcutsModel } from '@115master/ui'
import type { PropType } from 'vue'
import { formatKeyDisplay } from '@115master/shared/shortcuts'
import { Button, FieldGroup, Input, PanelFooter, vScrollFade } from '@115master/ui'
import { computed, defineComponent, nextTick, shallowRef, Teleport, watch } from 'vue'
import { useAppModal } from '@/app/modal'
import { I, Icon } from '@/icons'
import ShortcutsItem from './ShortcutsItem'
import './ShortcutsPreferences.css'

export default defineComponent({
  name: 'ShortcutsPreferences',

  directives: { 'scroll-fade': vScrollFade },

  props: {
    model: { type: Object as PropType<ShortcutsModel>, required: true },
    groupOrder: { type: Array as PropType<readonly ActionGroup[]>, default: () => [] },
    exportFilePrefix: { type: String, required: true },
    headerSearchTarget: { type: Object as PropType<HTMLElement | null>, default: null },
  },

  setup(props) {
    const modal = useAppModal()
    const fileInputRef = shallowRef<HTMLInputElement>()
    const searchInputRef = shallowRef<InputHandle>()
    const searchQuery = shallowRef('')
    const searchFeedback = shallowRef('')
    const searchTerms = computed(() => searchQuery.value.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean))
    const groups = computed(() => {
      type Action = ReturnType<ShortcutsModel['getActionList']>[number]
      const grouped = new Map<string | undefined, { name?: string, actions: Action[] }>()

      for (const group of props.groupOrder)
        grouped.set(group.key, { name: group.name, actions: [] })

      for (const action of props.model.getActionList()) {
        const group = action.config.group
        const section = grouped.get(group?.key) ?? { name: group?.name, actions: [] }
        if (searchTerms.value.length) {
          const displayedBindings = action.keyBindings.map(formatKeyDisplay)
          const searchable = [action.config.name, section.name, ...action.keyBindings, ...displayedBindings, ...displayedBindings.map(value => value.replace(/\s+/g, ''))]
            .join(' ')
            .toLocaleLowerCase()
          if (!searchTerms.value.every(term => searchable.includes(term)))
            continue
        }

        section.actions.push(action)
        grouped.set(group?.key, section)
      }

      return Array.from(grouped, ([key, group]) => ({ key, ...group }))
        .filter(group => group.actions.length > 0)
    })
    watch(searchQuery, () => searchFeedback.value = '')

    async function handleActionChange(actionKey: ActionKey, change: () => void) {
      const focused = document.activeElement
      const name = props.model.mergedActionMap.value[actionKey]?.name ?? '快捷键'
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
      const url = URL.createObjectURL(new Blob([props.model.exportPreference()], { type: 'application/json' }))
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `${props.exportFilePrefix}-${Date.now()}.json`
      anchor.click()
      URL.revokeObjectURL(url)
    }

    async function handleResetAll() {
      const confirmed = await modal.confirm({
        title: '重置全部快捷键',
        keepPreviousVisible: true,
        content: '所有自定义快捷键都会恢复默认。',
        confirmText: '恢复默认',
        cancelText: '取消',
      })
      if (confirmed)
        props.model.resetAllActionKeyBindings()
    }

    function handleFileChange(event: Event) {
      const input = event.target as HTMLInputElement
      const file = input.files?.[0]
      if (!file)
        return

      const reader = new FileReader()
      reader.onload = (event) => {
        if (!props.model.importPreference(String(event.target?.result))) {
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
      <div class="relative flex min-h-0 flex-1 flex-col sm:h-full" data-shortcuts-preferences="">
        <Teleport to={props.headerSearchTarget ?? undefined} disabled={!props.headerSearchTarget}>
          <div class={['min-w-0', !props.headerSearchTarget && 'shrink-0 pb-5 sm:pt-6 sm:pr-6 sm:pl-6']}>
            <Input
              ref={searchInputRef}
              modelValue={searchQuery.value}
              onUpdate:modelValue={value => searchQuery.value = String(value)}
              size="sm"
              class="ui-field-soft"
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
          v-scroll-fade={true}
          data-shortcuts-content=""
          class={[
            'flex flex-col gap-7 pb-4 sm:min-h-0 sm:flex-1 sm:overflow-y-auto sm:overscroll-y-none sm:px-6',
            props.headerSearchTarget && 'sm:pt-6',
          ]}
        >
          {groups.value.map(group => (
            <FieldGroup key={group.key} title={group.name}>
              {group.actions.map(action => (
                <ShortcutsItem
                  key={action.key}
                  actionKey={action.key}
                  action={action.config}
                  keyBindings={action.keyBindings}
                  model={props.model}
                  onUpdate:key-bindings={value => handleActionChange(action.key, () => props.model.updateActionKeyBindings(action.key, value))}
                  onReset={() => handleActionChange(action.key, () => props.model.resetActionKeyBindings(action.key))}
                />
              ))}
            </FieldGroup>
          ))}

          {groups.value.length === 0 && (
            <div class="flex flex-col items-center gap-2 py-10 text-center">
              <p class="text-sm font-medium">没有匹配的快捷键</p>
              <p class="ui-text-muted text-xs">换个操作名或按键试试</p>
              <Button variant="ghost" size="sm" aria-label="清空搜索并显示全部" onClick={clearSearch}>
                清空搜索
              </Button>
            </div>
          )}
        </div>

        <PanelFooter
          density="compact"
          data-shortcuts-actions=""
          class="ui-z-raised pointer-events-none sticky bottom-0 -mx-1 mt-auto px-1 pt-12 pb-[max(0.25rem,env(safe-area-inset-bottom))] sm:static sm:mx-0 sm:px-6 sm:pt-2 sm:pb-6"
        >
          <div role="toolbar" aria-label="快捷键配置操作" class="pointer-events-auto flex flex-wrap items-center justify-end gap-2">
            <input ref={fileInputRef} type="file" accept=".json" class="hidden" onChange={handleFileChange} />
            <Button variant="soft" size="sm" class="sm:rounded-lg" onClick={handleImport}>
              <Icon name={I.IMPORT} size="sm" aria-hidden="true" />
              导入
            </Button>
            <Button variant="soft" size="sm" class="sm:rounded-lg" onClick={handleExport}>
              <Icon name={I.EXPORT} size="sm" aria-hidden="true" />
              导出
            </Button>
            {props.model.hasCustomConfig.value && (
              <Button variant="soft" size="sm" class="sm:rounded-lg" onClick={handleResetAll}>
                <Icon name={I.RESET_ALL} size="sm" aria-hidden="true" />
                重置全部
              </Button>
            )}
          </div>
        </PanelFooter>
      </div>
    )
  },
})
