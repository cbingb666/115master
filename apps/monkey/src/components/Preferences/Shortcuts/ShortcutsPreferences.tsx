import type { KeyBindings } from '@115master/shared/shortcuts'
import type { InputHandle, ShortcutsModel } from '@115master/ui'
import type { PropType } from 'vue'
import type { ShortcutEdit } from './ShortcutEditor'
import type { ShortcutScope } from '@/preferences/driveShortcuts'
import { formatKeyDisplay, isSameKeyBinding, isSameKeyBindings } from '@115master/shared/shortcuts'
import { Button, Dialog, Input, Switch, vScrollFade } from '@115master/ui'
import { computed, defineComponent, nextTick, shallowRef, Teleport, watch } from 'vue'
import { useRouter } from 'vue-router'
import { requestDriveListFocus } from '@/app/driveListFocus'
import { useAppModal } from '@/app/modal'
import { useShortcutPreferences } from '@/hooks/useShortcutPreferences'
import { I, Icon } from '@/icons'
import { isDriveShortcutKey, LEGACY_SEARCH_KEYS, SHORTCUT_SCOPES } from '@/preferences/driveShortcuts'
import { closePreferencesDialog } from '../dialog'
import ShortcutEditor from './ShortcutEditor'
import ShortcutsItem from './ShortcutsItem'
import './ShortcutsPreferences.css'

type EditableScope = Exclude<ShortcutScope, 'preview'>
type Row = ReturnType<ShortcutsModel['getActionList']>[number] & { scope: ShortcutScope, modified: boolean }
type EditState = ShortcutEdit & { id: string, model: ShortcutsModel, bindings: (key: string) => KeyBindings }

const scopes: ShortcutScope[] = ['drive', 'preview', 'player']

function compactKey(value: string) {
  return value.toLowerCase().replace(/\s/g, '').replace(/ctrl/g, 'control').replace(/⌘|command|cmd/g, 'meta').replace(/⇧/g, 'shift')
}

function matchSearch(terms: string[], name: string, keys: KeyBindings) {
  const labels = keys.flatMap(key => [compactKey(key), compactKey(formatKeyDisplay(key))])
  const text = compactKey(name)
  return terms.every(term => /^[a-z0-9]$/.test(term) || term.includes('+')
    ? labels.some(key => key === term || key.split('+').includes(term))
    : text.includes(term) || labels.some(key => key.includes(term)))
}

function supportedKey(scope: EditableScope, key: string) {
  return isDriveShortcutKey(key)
    || (scope === 'player' && /^(?:Shift\+)?(?:Space|Arrow(?:Up|Down|Left|Right)|[-=[\]\\,.`])$/i.test(key))
}

export default defineComponent({
  name: 'ShortcutsPreferences',
  directives: { 'scroll-fade': vScrollFade },
  props: {
    initialScope: { type: String as PropType<ShortcutScope>, default: 'drive' },
    headerSearchTarget: { type: Object as PropType<HTMLElement | null>, default: null },
  },
  setup(props) {
    const router = useRouter()
    const modal = useAppModal()
    const { models, legacy, formatExport } = useShortcutPreferences()
    const scope = shallowRef<ShortcutScope>(props.initialScope)
    const editing = shallowRef<EditState>()
    const transfer = shallowRef<{ scope: EditableScope, direction: 'import' | 'export' }>()
    const json = shallowRef('')
    const transferError = shallowRef('')
    const feedback = shallowRef('')
    const query = shallowRef('')
    const modified = shallowRef(false)
    const searchInput = shallowRef<InputHandle>()
    const fileInput = shallowRef<HTMLInputElement>()
    const list = shallowRef<HTMLElement>()
    let opener: HTMLElement | undefined

    const terms = computed(() => query.value.trim().replace(/\s*\+\s*/g, '+').split(/\s+/).filter(Boolean).map(compactKey))
    const allRows = computed<Row[]>(() => scopes.flatMap(scope => models[scope].getActionList().map(row => ({
      ...row,
      scope,
      modified: !row.config.fixed && !isSameKeyBindings(row.keyBindings, models[scope].mergedDefaultActionKeyBindings.value[row.key] ?? []),
    }))))
    const rows = computed(() => allRows.value.filter(row => (!modified.value || row.modified) && (
      terms.value.length
        ? matchSearch(terms.value, [SHORTCUT_SCOPES[row.scope], row.config.group?.name, row.config.name, row.config.tip, row.config.fixed ? '固定' : '', row.keyBindings.some(Boolean) ? '' : '未设置'].join(' '), row.keyBindings)
        : row.scope === scope.value
    )))
    const groups = computed(() => {
      const groups = new Map<string, Row[]>()
      for (const row of rows.value) {
        const section = row.config.group?.name ?? '其他'
        const name = terms.value.length ? `${SHORTCUT_SCOPES[row.scope]} · ${section}` : section
        const group = groups.get(name)
        if (group)
          group.push(row)
        else
          groups.set(name, [row])
      }
      return groups
    })
    const legacyKeys = [LEGACY_SEARCH_KEYS.all[0]!, LEGACY_SEARCH_KEYS.current[0]!]
    const showLegacy = computed(() => (!modified.value || legacy.value) && (terms.value.length
      ? matchSearch(terms.value, '网盘 旧版兼容 保留原来的搜索键', legacyKeys)
      : scope.value === 'drive'
    ))

    watch(() => props.initialScope, selectScope)
    watch(() => props.headerSearchTarget, (target) => {
      if (target)
        void nextTick(() => searchInput.value?.focus({ preventScroll: true }))
    }, { immediate: true })
    watch([query, modified, scope], () => {
      feedback.value = ''
      if (list.value)
        list.value.scrollTop = 0
    })

    function selectScope(next: ShortcutScope) {
      scope.value = next
      query.value = ''
      modified.value = false
    }

    function rowError(row: Row) {
      return row.config.fixed ? '' : models[row.scope].validateActionKeyBindings(row.key, row.keyBindings)
    }

    function edit(row: Row, index: number) {
      if (row.scope === 'preview')
        return
      const rowScope = row.scope
      const model = models[rowScope]
      const slot = row.config.bindingSlots?.[index]
      const previous = row.keyBindings[index] || ''
      const bindings = (key: string) => {
        const values = model.mergedActionKeyBindings.value[row.key] ?? []
        const next = row.config.bindingSlots ? row.config.bindingSlots.map((_, index) => values[index] || '') : [...values]
        if (key || slot)
          next[index] = key
        else
          next.splice(index, 1)
        return next
      }
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
      editing.value = {
        scope: rowScope,
        id: row.key,
        action: row.config,
        previous,
        slot,
        model,
        bindings,
        validate: (key) => {
          const error = model.validateActionKeyBindings(row.key, bindings(key))
          return error || (supportedKey(rowScope, key) ? '' : '此键保留给导航、输入或系统。请换一个键。')
        },
        reuse: (key) => {
          const other = allRows.value.find(candidate => candidate.scope !== rowScope && !candidate.config.fixed
            && candidate.keyBindings.some(binding => isSameKeyBinding(binding, key)))
          return other ? `${SHORTCUT_SCOPES[other.scope]}中的「${other.config.name}」` : undefined
        },
      }
    }

    function restoreFocus(id: string, rowScope: ShortcutScope, preferOpener: boolean) {
      void nextTick(() => {
        const target = preferOpener && opener?.isConnected
          ? opener
          : Array.from(list.value?.querySelectorAll<HTMLElement>('[data-shortcut-row]') ?? [])
              .find(element => element.dataset.shortcutRow === `${rowScope}:${id}`)
              ?.querySelector('button')
        if (target)
          target.focus({ preventScroll: true })
        else
          searchInput.value?.focus({ preventScroll: true })
      })
    }

    function closeEditor() {
      const current = editing.value
      if (!current)
        return
      editing.value = undefined
      restoreFocus(current.id, current.scope, true)
    }

    function save(key: string) {
      const current = editing.value
      if (!current)
        return
      const error = (key && current.validate(key)) || current.model.updateActionKeyBindings(current.id, current.bindings(key))
      if (error) {
        feedback.value = error
        return
      }
      feedback.value = key ? `「${current.action.name}」已设为 ${formatKeyDisplay(key)}` : '已移除按键'
      editing.value = undefined
      restoreFocus(current.id, current.scope, false)
    }

    function reset(row: Row) {
      const error = models[row.scope].resetActionKeyBindings(row.key)
      feedback.value = error || `「${row.config.name}」已恢复默认`
      restoreFocus(row.key, row.scope, false)
    }

    async function resetScope(scope: EditableScope) {
      const confirmed = await modal.confirm({
        title: `重置${SHORTCUT_SCOPES[scope]}快捷键`,
        keepPreviousVisible: true,
        content: '此分区的自定义按键将恢复默认。',
        confirmText: '恢复默认',
      })
      if (!confirmed)
        return
      models[scope].resetAllActionKeyBindings()
      if (scope === 'drive')
        legacy.value = false
      feedback.value = `${SHORTCUT_SCOPES[scope]}快捷键已恢复默认`
    }

    function openTransfer(scope: EditableScope, direction: 'import' | 'export') {
      transfer.value = { scope, direction }
      json.value = direction === 'export' ? formatExport(scope) : ''
      transferError.value = ''
    }

    function importConfig() {
      const current = transfer.value
      if (!current)
        return
      if (!models[current.scope].importPreference(json.value)) {
        transferError.value = '配置格式不正确，或快捷键有冲突。请检查当前分区的配置。'
        return
      }
      feedback.value = `已导入${SHORTCUT_SCOPES[current.scope]}快捷键`
      transfer.value = undefined
    }

    async function readConfig(event: Event) {
      const input = event.target as HTMLInputElement
      const file = input.files?.[0]
      if (!file)
        return
      const session = transfer.value
      input.value = ''
      try {
        const content = await file.text()
        if (transfer.value === session)
          json.value = content
      }
      catch {
        if (transfer.value === session)
          transferError.value = '读取配置文件失败'
      }
    }

    function download(scope: EditableScope) {
      const url = URL.createObjectURL(new Blob([json.value], { type: 'application/json' }))
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `${scope === 'player' ? 'xplayer-shortcuts-config' : '115master-drive-shortcuts'}.json`
      anchor.click()
      setTimeout(() => URL.revokeObjectURL(url), 0)
    }

    async function tryShortcuts() {
      const current = router.currentRoute.value
      if (scope.value === 'player' && current.name === 'video') {
        closePreferencesDialog()
        return
      }
      if ((current.name !== 'drive' || current.params.area === 'recent')
        && await router.push({ name: 'drive', params: { cid: '0' } })) {
        return
      }
      closePreferencesDialog()
      requestDriveListFocus(router.currentRoute.value.fullPath)
    }

    function renderTransfer() {
      const current = transfer.value
      if (!current)
        return
      const importing = current.direction === 'import'
      return (
        <Dialog
          open
          size="sm"
          keepPreviousVisible
          title={`${importing ? '导入' : '导出'}${SHORTCUT_SCOPES[current.scope]}快捷键`}
          description={importing ? '导入会替换本分区的自定义键位。' : '配置只包含本分区的自定义键位。'}
          initialFocus="textarea"
          onUpdate:open={open => !open && (transfer.value = undefined)}
        >
          {{
            default: () => (
              <div class="grid gap-3">
                <textarea
                  class="textarea w-full font-mono text-sm"
                  rows={8}
                  aria-label="快捷键配置"
                  value={json.value}
                  readonly={!importing}
                  placeholder={importing ? '粘贴 JSON' : undefined}
                  spellcheck={false}
                  onInput={event => json.value = (event.target as HTMLTextAreaElement).value}
                />
                {importing && <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={readConfig} />}
                {transferError.value && <p class="text-error text-sm" role="alert">{transferError.value}</p>}
              </div>
            ),
            actions: () => (
              <div class="flex flex-wrap justify-end gap-2">
                {importing && <Button variant="ghost" class="mr-auto" onClick={() => fileInput.value?.click()}>打开文件</Button>}
                <Button variant="ghost" onClick={() => transfer.value = undefined}>{importing ? '取消' : '关闭'}</Button>
                <Button color="primary" onClick={importing ? importConfig : () => download(current.scope)}>{importing ? '导入' : '下载配置'}</Button>
              </div>
            ),
          }}
        </Dialog>
      )
    }

    return () => (
      <div class="shortcuts-preferences" data-shortcuts-preferences="">
        <Teleport to={props.headerSearchTarget ?? undefined} disabled={!props.headerSearchTarget}>
          <div class="shortcuts-search">
            {props.headerSearchTarget && <h2 class="mr-1 shrink-0 text-base font-semibold">快捷键</h2>}
            <Input
              ref={searchInput}
              modelValue={query.value}
              onUpdate:modelValue={value => query.value = String(value)}
              size="sm"
              class="ui-field-soft min-w-0 flex-1"
              aria-label="搜索快捷键"
              placeholder="搜索操作或按键"
              v-slots={{
                prefix: () => <Icon name={I.SEARCH} size="sm" class="ui-text-muted" aria-hidden="true" />,
                suffix: () => query.value && (
                  <Button
                    variant="ghost"
                    size="xs"
                    shape="circle"
                    aria-label="清空搜索"
                    onClick={() => {
                      query.value = ''
                      searchInput.value?.focus()
                    }}
                  >
                    <Icon name={I.CLOSE} size="xs" aria-hidden="true" />
                  </Button>
                ),
              }}
            />
          </div>
        </Teleport>
        <div class="shortcuts-controls">
          {terms.value.length
            ? (
                <span class="ui-text-muted text-sm">
                  全部场景 ·
                  {rows.value.length + Number(showLegacy.value)}
                  {' '}
                  项
                </span>
              )
            : (
                <div role="group" aria-label="生效场景" class="shortcuts-scopes">
                  {scopes.map(value => (
                    <Button
                      key={value}
                      size="sm"
                      variant="ghost"
                      class="shortcuts-scope"
                      aria-pressed={scope.value === value}
                      onClick={() => selectScope(value)}
                    >
                      {SHORTCUT_SCOPES[value]}
                    </Button>
                  ))}
                </div>
              )}
          <label class="ui-text-muted ml-auto flex shrink-0 cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" class="checkbox checkbox-sm" checked={modified.value} onChange={event => modified.value = (event.target as HTMLInputElement).checked} />
            只看已修改
          </label>
        </div>
        <div ref={list} v-scroll-fade="compact" class="shortcuts-list">
          {Array.from(groups.value, ([group, rows]) => (
            <section key={group} class="shortcuts-group">
              <h3>
                {group}
                {rows.every(row => row.config.fixed) && <small class="ui-text-muted">固定</small>}
                {rows[0]?.config.group?.key === 'find' && <small class="ui-text-muted">仅列表聚焦时生效</small>}
              </h3>
              <div class="shortcuts-rows">
                {rows.map(row => (
                  <div key={row.key} data-shortcut-row={`${row.scope}:${row.key}`}>
                    <ShortcutsItem
                      action={row.config}
                      keyBindings={row.keyBindings}
                      modified={row.modified}
                      error={rowError(row)}
                      onEdit={index => edit(row, index)}
                      onReset={() => reset(row)}
                    />
                  </div>
                ))}
              </div>
            </section>
          ))}
          {showLegacy.value && (
            <section class="shortcuts-group">
              <h3>{terms.value.length ? '网盘 · 旧版兼容' : '旧版兼容'}</h3>
              <div class="shortcuts-rows">
                <div class="shortcuts-row">
                  <div>
                    <div class="text-sm font-medium">保留原来的搜索键</div>
                    <p class="ui-text-muted mt-0.5 text-xs">
                      {formatKeyDisplay(legacyKeys[0]!)}
                      {' '}
                      搜全部，
                      {formatKeyDisplay(legacyKeys[1]!)}
                      {' '}
                      搜当前目录。浏览器可能先响应。
                    </p>
                  </div>
                  <Switch aria-label="保留原来的搜索键" size="sm" modelValue={legacy.value} onUpdate:modelValue={value => legacy.value = value} />
                </div>
              </div>
            </section>
          )}
          {!rows.value.length && !showLegacy.value && (
            <div class="ui-text-muted grid justify-items-center gap-3 py-12 text-sm">
              <Icon name={I.SEARCH} aria-hidden="true" />
              {modified.value ? '没有符合条件的修改' : '没有匹配的快捷键'}
              <Button variant="ghost" color="primary" size="sm" onClick={() => selectScope(scope.value)}>显示全部</Button>
            </div>
          )}
        </div>
        <div class="shortcuts-footer" data-shortcuts-actions="">
          <Button color="primary" size="sm" class="shortcuts-key" onClick={tryShortcuts}>
            <Icon name={I.PLAY} size="xs" aria-hidden="true" />
            试用快捷键
          </Button>
          {terms.value.length
            ? <small class="ui-text-muted">搜索所有场景</small>
            : scope.value === 'preview'
              ? <small class="ui-text-muted">随预览窗口启用</small>
              : (
                  <div class="flex flex-wrap gap-1">
                    {(models[scope.value].hasCustomConfig.value || (scope.value === 'drive' && legacy.value)) && (
                      <Button variant="ghost" size="sm" onClick={() => scope.value !== 'preview' && resetScope(scope.value)}>
                        重置
                        {SHORTCUT_SCOPES[scope.value]}
                      </Button>
                    )}
                    <Button variant="soft" size="sm" onClick={() => scope.value !== 'preview' && openTransfer(scope.value, 'import')}>导入</Button>
                    <Button variant="soft" size="sm" onClick={() => scope.value !== 'preview' && openTransfer(scope.value, 'export')}>导出</Button>
                  </div>
                )}
        </div>
        <p class={feedback.value ? 'shortcuts-feedback' : 'sr-only'} role="status">{feedback.value}</p>
        {editing.value && <ShortcutEditor edit={editing.value} recordState={editing.value.model.recordState} onClose={closeEditor} onSave={save} />}
        {renderTransfer()}
      </div>
    )
  },
})
