import type { InputHandle, PanelScrollAreaHandle } from '@115master/ui'
import type { PropType, Ref } from 'vue'
import type { createSearch } from '@/hooks/useGlobalSearch'
import type { IconValue } from '@/icons'
import { isEditableElement, isUnresolvedShortcut, matchAction } from '@115master/shared/shortcuts'
import { Button, Dialog, Empty, errorFeedback, FileName, Input, Loading, PanelFooter, PanelScrollArea, StatusFeedback, useModalMonitor } from '@115master/ui'
import { onClickOutside, useEventListener, useMediaQuery, useResizeObserver } from '@vueuse/core'
import { computed, defineComponent, inject, nextTick, ref, shallowRef, Transition, useId, watch } from 'vue'
import { routerKey } from 'vue-router'
import { drivePreviewOpen } from '@/app/drivePreview'
import { router as applicationRouter } from '@/app/router'
import { FAVORITE_ONLY_LABEL, FILTER_OPTIONS, RECENT_FILTER_OPTIONS } from '@/components/FileSortSelector/config'
import { ALL_FILES_LABEL } from '@/constants'
import { usePathNav } from '@/hooks/useDriveNav'
import { useDriveShortcutPreference } from '@/hooks/useShortcutPreferences'
import { I, Icon } from '@/icons'
import { LEGACY_SEARCH_ACTIONS, LEGACY_SEARCH_KEYS } from '@/preferences/driveShortcuts'
import { useTagStore } from '@/store/tagList'
import { searchDate, searchFilters, searchSuffix } from '@/utils/searchFilters'
import './SearchPalette.css'

type Filter = 'type' | 'cid' | 'tags' | 'date' | 'suffix' | 'star'
type Mode = 'search' | 'commands' | 'tags'
interface Option {
  id: string
  label: string
  detail?: string
  icon?: IconValue
  checked?: boolean
  history?: string
  value?: string
  completion?: string
  run: () => void
}

const labels: Record<Filter, string> = { type: '类型', cid: '范围', tags: '标签', date: '创建日期', suffix: '扩展名', star: '收藏筛选' }
const commands: { key: Exclude<Filter, 'star'>, names: string[], hint: string }[] = [
  { key: 'type', names: ['type'], hint: '文件类型' },
  { key: 'tags', names: ['tags'], hint: '标签' },
  { key: 'date', names: ['date'], hint: '创建日期' },
  { key: 'suffix', names: ['ext', 'suffix'], hint: '扩展名' },
  { key: 'cid', names: ['scope', 'cid'], hint: '搜索范围' },
]
const types: Record<string, string> = { '': 'all', '4': 'video', '3': 'audio', '2': 'image', '1': 'document', '6': 'software', '5': 'archive', '99': 'other' }

const SearchPalette = defineComponent({
  name: 'SearchPalette',
  props: {
    search: { type: Object as PropType<ReturnType<typeof createSearch>>, required: true },
    recentScope: Object as PropType<Ref<boolean>>,
    inline: { type: Boolean, default: false },
    active: { type: Boolean, default: true },
  },
  setup(props) {
    const root = shallowRef<HTMLElement>()
    const header = shallowRef<HTMLElement>()
    const available = ref(480)
    const input = shallowRef<InputHandle>()
    const list = shallowRef<PanelScrollAreaHandle>()
    const id = useId()
    const composing = ref(false)
    const focused = ref(false)
    let editorRevision = 0
    const touch = useMediaQuery('(pointer: coarse), (width < 40rem)')
    const router = inject(routerKey, applicationRouter)
    const search = props.search
    const modal = useModalMonitor()
    const driveShortcuts = useDriveShortcutPreference()
    const tags = useTagStore()
    const nav = usePathNav(router)
    const mode = ref<Mode>('search')
    const entry = ref('')
    const selected = ref(-1)
    const draft = ref<string[]>([])
    const error = ref('')
    const today = ref('')
    const recent = computed(() => props.recentScope?.value)
    const filterOptions = computed(() => recent.value ? RECENT_FILTER_OPTIONS : FILTER_OPTIONS)
    const availableCommands = computed(() => recent.value
      ? commands.filter(item => ['type', 'tags', 'cid'].includes(item.key))
      : commands)
    const command = computed(() => availableCommands.value.find(item => item.names.includes(entry.value.split(':')[0].trim().toLowerCase())))
    const tagging = computed(() => mode.value === 'tags' || (mode.value === 'commands' && command.value?.key === 'tags' && entry.value.includes(':')))
    const value = computed(() => mode.value === 'search' ? search.word.value : `${mode.value === 'commands' ? '@' : '#'}${entry.value}`)
    const populated = computed(() => !!search.word.value.trim() || search.filtered.value)
    const scope = computed(() => recent.value ? '最近播放' : search.filters.value.cid === '0' ? ALL_FILES_LABEL : router.currentRoute.value.name === 'drive' && search.filters.value.cid === nav.cid.value ? '当前目录' : `目录 ${search.filters.value.cid}`)
    const chips = computed(() => {
      const filters = search.filters.value
      const type = filterOptions.value.find(item => item.value === filters.type)
      return ([
        { key: 'type', text: type?.name ?? filters.type, icon: type?.icon ?? I.ALL_FILE, active: !!filters.type },
        { key: 'tags', text: filters.tags.map(id => tags.tags.find(tag => tag.id === id)?.name ?? id).join('、'), icon: I.TAG, active: filters.tags.length > 0 },
        { key: 'date', text: filters.date, icon: I.SORT_CREATED, active: !!filters.date },
        { key: 'suffix', text: `.${filters.suffix}`, icon: I.DOCUMENT, active: !!filters.suffix },
        { key: 'star', text: FAVORITE_ONLY_LABEL, icon: I.BOOKMARK_FILL, active: filters.star },
      ] as const).filter(item => item.active).map(item => ({ ...item, label: `${labels[item.key]}：${item.text}` }))
    })

    function focus() {
      void nextTick(() => input.value?.focus())
    }

    function enter(next: Mode) {
      mode.value = next
      entry.value = ''
      error.value = ''
      search.error.value = ''
      selected.value = next === 'search' && !populated.value ? -1 : 0
      if (next === 'tags')
        draft.value = [...search.filters.value.tags]
      focus()
    }

    function back() {
      if (mode.value === 'search') {
        search.close()
        return
      }
      enter('search')
    }

    function apply(key: Exclude<Filter, 'tags' | 'star'>, value: string) {
      search.filters.value[key] = value
      enter('search')
    }

    function toggle(id: string) {
      draft.value = draft.value.includes(id) ? draft.value.filter(value => value !== id) : [...draft.value, id]
    }

    function applyTags() {
      search.filters.value.tags = [...draft.value]
      enter('search')
    }

    function remove(key: Filter) {
      const defaults = searchFilters()
      search.filters.value = { ...search.filters.value, [key]: defaults[key] }
      if (key === 'tags')
        draft.value = []
      error.value = ''
      search.error.value = ''
      if (mode.value === 'search' && !populated.value)
        selected.value = -1
      focus()
    }

    function custom(key: 'date' | 'suffix', value: string) {
      const result = key === 'date' ? searchDate(value) : searchSuffix(value)
      if (!result) {
        error.value = key === 'date' ? '日期格式如 2026、2026-10、2026-10-22' : '只填扩展名，例如 mp4'
        return
      }
      apply(key, result)
    }

    function choices(key: Exclude<Filter, 'star'>): Option[] {
      if (key === 'type') {
        return filterOptions.value.map(item => ({
          id: item.value || 'all',
          label: item.name,
          value: recent.value ? item.value || 'all' : types[item.value],
          icon: item.icon,
          checked: search.filters.value.type === item.value,
          run: () => apply('type', item.value),
        }))
      }
      if (key === 'cid') {
        if (props.recentScope) {
          return [false, true].map(local => ({
            id: local ? 'recent' : 'all',
            value: local ? 'recent' : 'all',
            label: local ? '最近播放' : ALL_FILES_LABEL,
            icon: local ? I.HISTORY : I.ALL_FILE,
            checked: recent.value === local,
            run: () => {
              if (props.recentScope && recent.value !== local) {
                props.recentScope.value = local
                search.filters.value = searchFilters()
              }
              enter('search')
            },
          }))
        }
        return [
          { id: 'all', value: 'all', label: ALL_FILES_LABEL, icon: I.ALL_FILE, checked: search.filters.value.cid === '0', run: () => apply('cid', '0') },
          ...(router.currentRoute.value.name === 'drive' && nav.cid.value !== '0'
            ? [{
                id: 'current',
                value: 'current',
                label: '当前目录',
                detail: `目录 ${nav.cid.value} 包含子目录`,
                icon: I.FILE_FOLDER,
                checked: search.filters.value.cid === nav.cid.value,
                run: () => apply('cid', nav.cid.value),
              }]
            : []),
        ]
      }
      if (key === 'tags')
        return tags.tags.map(tag => ({ id: tag.id, value: tag.name, label: tag.name, icon: I.TAG, checked: (mode.value === 'commands' ? search.filters.value.tags : draft.value).includes(tag.id), run: () => toggle(tag.id) }))
      if (key === 'date') {
        return [
          { label: '不限日期', value: '', command: 'all' },
          { label: '今天', value: today.value, command: 'today' },
          { label: '本月', value: today.value.slice(0, 7), command: 'month' },
          { label: '今年', value: today.value.slice(0, 4), command: 'year' },
        ].map(item => ({ id: item.label, value: item.command, label: item.label, detail: item.value, checked: search.filters.value.date === item.value, icon: I.SORT_CREATED, run: () => apply('date', item.value) }))
      }
      return ['', 'mp4', 'mkv', 'pdf', 'jpg', 'zip'].map(value => ({
        id: value || 'all',
        value: value || 'all',
        label: value ? `.${value}` : '不限扩展名',
        icon: I.DOCUMENT,
        checked: search.filters.value.suffix === value,
        run: () => apply('suffix', value),
      }))
    }

    function complete(value: string) {
      entry.value = value
      error.value = ''
      selected.value = 0
      focus()
    }

    function suggestions(command: typeof commands[number], query: string): Option[] {
      return choices(command.key).filter(item => `${item.label} ${item.value}`.toLowerCase().includes(query.toLowerCase())).map(item => ({
        ...item,
        id: `${command.key}:${item.id}`,
        detail: `@${command.names[0]}:${item.value}`,
        completion: `${command.names[0]}:${item.value}`,
        run: command.key === 'tags'
          ? () => {
              search.filters.value.tags = [...new Set([...search.filters.value.tags, item.id])]
              enter('search')
            }
          : item.run,
      }))
    }

    const options = computed<Option[]>(() => {
      const query = entry.value.trim().toLowerCase()
      if (mode.value === 'search') {
        const keyword = search.word.value.trim()
        const history = recent.value ? [] : search.history.value.filter(item => item.toLowerCase().includes(keyword.toLowerCase()) && item !== keyword)
        if (!history.length)
          return []
        return [
          ...(populated.value
            ? [{
                id: 'search',
                label: keyword ? `搜索「${keyword}」` : '搜索符合条件的文件',
                detail: search.filters.value.cid === '0' ? ALL_FILES_LABEL : `目录 ${search.filters.value.cid} 含子目录`,
                icon: I.SEARCH,
                run: () => { void search.submit() },
              }]
            : []),
          ...history.map(item => ({
            id: `history-${item}`,
            label: item,
            icon: I.HISTORY,
            history: item,
            run: () => { void search.submit(item) },
          })),
        ]
      }
      if (mode.value === 'commands') {
        if (!query.includes(':')) {
          return [
            ...availableCommands.value.filter(item => `${item.names.join(' ')} ${labels[item.key]}`.includes(query)).map(item => ({
              id: item.key,
              label: recent.value && item.key === 'type' ? '播放状态' : item.hint,
              detail: `@${item.names[0]}:`,
              completion: `${item.names[0]}:`,
              icon: ({ type: I.ALL_FILE, tags: I.TAG, date: I.SORT_CREATED, suffix: I.DOCUMENT, cid: I.FILE_FOLDER })[item.key],
              run: () => complete(`${item.names[0]}:`),
            })),
            ...(query ? availableCommands.value.filter(item => item.key !== 'tags').flatMap(item => suggestions(item, query)) : []),
            ...(search.filtered.value && 'clear 清除所有筛选'.includes(query)
              ? [{
                  id: 'clear',
                  label: '清除所有筛选',
                  detail: '@clear',
                  completion: 'clear',
                  icon: I.RESET,
                  run: () => {
                    search.filters.value = searchFilters()
                    enter('search')
                  },
                }]
              : []),
          ]
        }
        if (!command.value)
          return []
        const key = command.value.key
        const argument = entry.value.slice(entry.value.indexOf(':') + 1).trim()
        const matches = suggestions(command.value, argument)
        if ((key === 'date' || key === 'suffix') && argument && !matches.length) {
          const value = key === 'date' ? searchDate(argument) : searchSuffix(argument)
          return [{
            id: key,
            label: `使用${labels[key]}「${argument}」`,
            completion: value ? `${command.value.names[0]}:${value}` : undefined,
            icon: key === 'date' ? I.SORT_CREATED : I.DOCUMENT,
            run: () => custom(key, argument),
          }]
        }
        return matches
      }
      return choices('tags').filter(item => item.label.toLowerCase().includes(query))
    })

    const compact = computed(() => mode.value === 'search' && !options.value.length)
    const hasPanelContent = computed(() => !compact.value || chips.value.length > 0 || !!error.value || !!search.error.value)
    const showFooterHint = computed(() => !touch.value && mode.value !== 'search')

    function change(value: string) {
      error.value = ''
      const shortcut = value.match(/(?:^|\s)([#@])/)
      if (shortcut) {
        const end = shortcut.index! + shortcut[0].length
        if (mode.value === 'search' && end > 1)
          search.change(value.slice(0, end - 1).trim())
        const next = shortcut[1] === '@' ? 'commands' : 'tags'
        if (mode.value !== next)
          enter(next)
        entry.value = value.slice(end)
      }
      else if (mode.value === 'search') {
        search.change(value)
      }
      else {
        entry.value = value
      }
      selected.value = mode.value === 'search' && !populated.value ? -1 : 0
    }

    function activate() {
      if (mode.value === 'tags') {
        applyTags()
        return
      }
      if (compact.value) {
        void search.submit()
        return
      }
      const option = options.value[selected.value]
      if (!option)
        return
      option.run()
    }

    function onKeydown(event: KeyboardEvent) {
      if (event.isComposing || composing.value || event.keyCode === 229)
        return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        back()
        return
      }
      if (event.target !== input.value?.element)
        return
      if (props.inline && !search.show.value && ['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) {
        event.preventDefault()
        if (event.key === 'Enter') {
          void search.submit()
          return
        }
        expand()
        selected.value = event.key === 'ArrowUp' ? options.value.length - 1 : options.value.length ? 0 : -1
        return
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const total = options.value.length
        if (total)
          selected.value = (selected.value + (event.key === 'ArrowDown' ? 1 : selected.value < 0 ? 0 : -1) + total) % total
      }
      if (event.key === 'Enter') {
        event.preventDefault()
        activate()
      }
      if (event.key === 'Tab' && !event.shiftKey && mode.value === 'commands' && options.value[selected.value]?.completion) {
        event.preventDefault()
        complete(options.value[selected.value].completion!)
      }
      if (event.key === ' ' && mode.value === 'tags' && options.value[selected.value]) {
        event.preventDefault()
        options.value[selected.value].run()
      }
      if (event.key === 'Backspace' && !entry.value && mode.value !== 'search') {
        event.preventDefault()
        back()
      }
      if (event.key === 'Delete' && event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && mode.value === 'search' && options.value[selected.value]?.history) {
        event.preventDefault()
        search.removeHistory(options.value[selected.value].history!)
      }
    }

    watch([selected, () => options.value.map(item => item.id).join('\0')], () => {
      if (selected.value >= options.value.length)
        selected.value = options.value.length - 1
      if (mode.value !== 'search' && selected.value < 0 && options.value.length)
        selected.value = 0
      void nextTick(() => list.value?.element?.querySelector<HTMLElement>(`[id="${id}-option-${selected.value}"]`)?.scrollIntoView({ block: 'nearest' }))
    })
    watch(tagging, (active) => {
      if (active && tags.tags.length === 0 && !tags.loading)
        void tags.load()
    })
    function measure() {
      if (!props.inline || !search.show.value || !root.value)
        return
      const viewport = window.visualViewport
      available.value = Math.max(0, (viewport ? viewport.height + viewport.offsetTop : window.innerHeight) - (header.value ?? root.value).getBoundingClientRect().bottom - 16)
    }

    function expand() {
      if (!props.inline || search.show.value)
        return
      search.command.value = undefined
      search.show.value = true
    }

    watch([search.show, search.command], ([open]) => {
      editorRevision++
      if (!open) {
        mode.value = 'search'
        entry.value = ''
        selected.value = -1
        return
      }
      const date = new Date()
      today.value = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
      enter('search')
      if (search.command.value !== undefined)
        change(search.command.value)
      composing.value = false
      void nextTick(() => {
        measure()
        if (!props.inline)
          input.value?.select()
      })
    }, { flush: 'sync', immediate: true })
    // The active result field consumes the shortcut before the global dialog's bubbling listener.
    useEventListener(window, 'keydown', (event) => {
      if (event.defaultPrevented || event.repeat || !props.active || !driveShortcuts.value.legacy
        || composing.value || isUnresolvedShortcut(event) || drivePreviewOpen.value || router.currentRoute.value.name === 'video') {
        return
      }
      const match = matchAction(event, LEGACY_SEARCH_KEYS, LEGACY_SEARCH_ACTIONS)
      const target = event.composedPath()[0]
      if (!match || (isEditableElement(target) && target !== input.value?.element)
        || (modal.active.value && (props.inline || !search.show.value || !(target instanceof Node) || !modal.element.value?.contains(target)))) {
        return
      }
      const current = match.actionKey === 'current'
      event.preventDefault()
      if (props.inline) {
        expand()
        search.filters.value.cid = current ? nav.cid.value : '0'
        void nextTick(() => {
          input.value?.focus()
          input.value?.select()
        })
        return
      }
      if (search.show.value) {
        search.close()
        return
      }
      search.open()
      search.filters.value.cid = current && router.currentRoute.value.name === 'drive' ? nav.cid.value : '0'
    }, { capture: props.inline || !!props.recentScope })
    onClickOutside(root, () => props.inline && search.close())
    useResizeObserver(root, measure)
    useResizeObserver(header, measure)
    useEventListener(window, 'resize', measure)
    useEventListener(window, 'scroll', measure, { capture: true, passive: true })
    useEventListener(window.visualViewport, 'resize', measure)
    useEventListener(window.visualViewport, 'scroll', measure)

    function renderInput() {
      const description = [showFooterHint.value && `${id}-hint`, (error.value || search.error.value) && `${id}-error`].filter(Boolean).join(' ')
      return (
        <Input
          ref={input}
          size={props.inline && !(search.show.value && touch.value) ? 'md' : 'lg'}
          variant="plain"
          class={['search-palette-field min-w-0 flex-1 gap-0', props.inline && !search.show.value && 'search-palette-field-collapsed']}
          role="combobox"
          aria-label="搜索文件"
          aria-expanded={search.show.value && !compact.value}
          aria-autocomplete="list"
          aria-controls={search.show.value ? `${id}-options` : undefined}
          aria-activedescendant={search.show.value && options.value[selected.value] ? `${id}-option-${selected.value}` : undefined}
          aria-describedby={search.show.value && description ? description : undefined}
          aria-invalid={!!(error.value || search.error.value)}
          autocomplete="off"
          spellcheck={false}
          placeholder={mode.value === 'search' ? `搜索文件${focused.value ? '，@ 筛选，# 标签' : ''}` : mode.value === 'commands' ? '输入筛选命令…' : '搜索标签'}
          value={value.value}
          onFocus={() => {
            focused.value = true
            expand()
          }}
          onBlur={() => focused.value = false}
          onClick={expand}
          onInput={(event) => {
            expand()
            change((event.target as HTMLInputElement).value)
          }}
          onCompositionstart={() => composing.value = true}
          onCompositionend={() => composing.value = false}
        >
          {{
            prefix: () => (
              <span aria-hidden="true" class={['ui-text-muted flex shrink-0 items-center overflow-hidden transition-[width,opacity] duration-150 ease-out motion-reduce:transition-none', value.value ? 'w-0 opacity-0' : 'w-7 opacity-100']}>
                <Icon class="shrink-0" name={I.SEARCH} size="sm" />
              </span>
            ),
            suffix: () => (mode.value === 'search' ? search.word.value : entry.value) && (
              <Button
                aria-label="清除输入"
                variant="ghost"
                size="xs"
                shape="square"
                class={['focus-visible:outline-primary ml-1 size-8 rounded-lg focus-visible:outline-2 focus-visible:-outline-offset-2', !touch.value && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100', touch.value && 'size-11']}
                onClick={() => {
                  change('')
                  focus()
                }}
              >
                <Icon name={I.CLOSE} size="xs" />
              </Button>
            ),
          }}
        </Input>
      )
    }

    function renderSearchButton() {
      return mode.value === 'search' && (!props.inline || search.show.value) && (
        <div class="ml-2 flex shrink-0 items-center gap-2">
          {search.word.value && <span aria-hidden="true" class={['bg-base-content/10 h-4 w-px', !touch.value && 'opacity-0 group-hover:opacity-100 group-has-[button:focus-visible]:opacity-100']} />}
          <Button
            variant="ghost"
            size="sm"
            class={[
              'bg-base-content/8 hover:bg-base-content/12 border-0 px-0 font-normal shadow-none',
              touch.value ? 'mr-1.5 h-11 w-12 rounded-[0.5rem/0.875rem] bg-clip-content py-1.5' : 'w-[3.75rem] rounded-xl',
            ]}
            onClick={() => { void search.submit() }}
          >
            搜索
          </Button>
        </div>
      )
    }

    function renderSuggestions() {
      return (
        <>
          {chips.value.length > 0 && (
            <div aria-label="已选筛选" class="flex max-h-24 shrink-0 flex-wrap gap-1.5 overflow-y-auto px-5 pb-2">
              {chips.value.map(chip => (
                <button key={chip.key} type="button" aria-label={`移除${chip.label}`} title={chip.label} class={['bg-base-content/5 hover:bg-base-content/10 focus-visible:outline-primary flex max-w-full items-center gap-1 rounded-md px-2 py-1 text-xs focus-visible:outline-2 focus-visible:-outline-offset-2', touch.value && 'min-h-11 min-w-11']} onClick={() => remove(chip.key)}>
                  <Icon aria-hidden="true" name={chip.icon} size="xs" class={['shrink-0', chip.key === 'star' && 'text-primary']} />
                  <span class="truncate">{chip.text}</span>
                  <Icon aria-hidden="true" name={I.CLOSE} size="xs" class="shrink-0" />
                </button>
              ))}
            </div>
          )}
          {mode.value === 'search' && !populated.value && !recent.value && search.history.value.length > 0 && (
            <div class="search-palette-history ui-text-muted flex items-center justify-between pb-2 pl-5 text-xs">
              <span>最近搜索</span>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                class={['h-7 w-[3.75rem] px-0 text-center text-xs font-normal', touch.value && 'min-h-11']}
                onClick={() => {
                  search.clearHistory()
                  focus()
                }}
              >
                清空
              </Button>
            </div>
          )}
          {mode.value === 'tags' && (
            <p class="ui-text-muted px-5 pb-2 text-xs">
              已选
              {draft.value.length}
              {' '}
              个，同时包含
            </p>
          )}
          <PanelScrollArea ref={list} density="compact" inset="none" scrollable={!props.inline} class={['pb-2', props.inline ? 'shrink-0' : 'flex-1', compact.value && 'hidden']}>
            <div id={`${id}-options`} role="listbox" aria-label="搜索候选项" aria-multiselectable={mode.value === 'tags' || undefined} aria-busy={tagging.value && tags.loading}>
              {options.value.map((option, index) => (
                <div
                  id={`${id}-option-${index}`}
                  key={option.id}
                  role="option"
                  aria-selected={mode.value === 'tags' ? option.checked : selected.value === index}
                  aria-label={option.label}
                  aria-description={mode.value === 'commands' && option.checked ? '已应用' : undefined}
                  class={['group flex cursor-pointer items-center gap-3 px-5 text-sm', touch.value ? 'min-h-11 py-0' : 'min-h-10 py-2', option.history && 'search-palette-history-option', selected.value === index ? 'bg-base-content/8' : 'hover:bg-base-content/5']}
                  onMousemove={() => selected.value = index}
                  onMousedown={event => event.preventDefault()}
                  onClick={() => {
                    option.run()
                    focus()
                  }}
                >
                  <Icon aria-hidden="true" name={option.icon ?? I.FILTER} size="sm" class="ui-text-muted shrink-0" />
                  <span dir="auto" title={option.label} class="min-w-0 flex-1 truncate">{option.label}</span>
                  {option.detail && <span dir="auto" title={option.detail} class="ui-text-muted max-w-[45%] truncate text-xs">{option.detail}</span>}
                  {option.history && (
                    <Button
                      variant="ghost"
                      size="xs"
                      shape="square"
                      tabindex={-1}
                      aria-label={`删除搜索记录：${option.history}`}
                      aria-keyshortcuts="Shift+Delete"
                      title="删除记录（⇧⌦）"
                      class={['ui-text-muted shrink-0 group-focus-within:opacity-100 group-hover:opacity-100', touch.value && 'size-11', touch.value || selected.value === index ? 'opacity-100' : 'opacity-0']}
                      onClick={(event: MouseEvent) => {
                        event.stopPropagation()
                        search.removeHistory(option.history!)
                        focus()
                      }}
                    >
                      <Icon aria-hidden="true" name={I.DELETE} size="xs" />
                    </Button>
                  )}
                  {option.checked && <Icon aria-hidden="true" name={I.CHECK} size="sm" class="text-primary shrink-0" />}
                </div>
              ))}
            </div>
            {tagging.value && tags.error && (
              <StatusFeedback status="error" layout="panel" {...errorFeedback(tags.error)} retryLabel="重试加载标签" onRetry={() => tags.load()} />
            )}
            {tagging.value && tags.loading && (
              <div class="p-6 text-center">
                <Loading variant="text" size="sm" label="正在加载标签…" />
              </div>
            )}
            {!compact.value && !options.value.length && !(tagging.value && (tags.loading || tags.error)) && (
              <Empty
                layout="compact"
                title={tagging.value && !tags.tags.length ? '暂无标签' : '没有匹配项'}
                description={tagging.value && !tags.tags.length ? undefined : '试试其他关键词'}
                {...{ role: 'status' }}
              />
            )}
          </PanelScrollArea>
          {(error.value || search.error.value) && <p id={`${id}-error`} role="alert" class="text-error px-5 pb-3 text-sm">{error.value || search.error.value}</p>}
          <PanelFooter class={['border-base-content/10 min-h-10', touch.value ? 'gap-2' : 'gap-4', (props.inline ? !compact.value : hasPanelContent.value) && 'border-t']}>
            <Button
              aria-label={`搜索范围：${scope.value}`}
              title={search.filters.value.cid === '0' ? '更改搜索范围' : `目录 ${search.filters.value.cid}（含子目录） 更改搜索范围`}
              variant="ghost"
              size="xs"
              class={['mr-auto -ml-2 max-w-40 min-w-0 gap-0 text-xs font-normal', touch.value && 'min-h-11 min-w-11']}
              onClick={() => {
                enter('commands')
                complete('scope:')
              }}
            >
              <span class="ui-text-muted shrink-0">范围：</span>
              <FileName name={scope.value} directory truncate="end" title={false} />
            </Button>
            {showFooterHint.value && (
              <span id={`${id}-hint`} class="ui-text-muted flex items-center gap-5 text-xs">
                {[
                  mode.value === 'commands' ? ['Tab', '补全'] : ['Space', '多选'],
                  ['Enter', mode.value === 'commands' ? '添加' : '确认'],
                  ['Escape', '返回'],
                ].map(([key, label]) => (
                  <span key={key} class="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <kbd aria-label={key} title={key} class="inline-flex h-4 shrink-0 items-center justify-center font-sans text-xs leading-4">
                      {key === 'Enter'
                        ? <Icon aria-hidden="true" name={I.KEY_ENTER} size="xs" />
                        : key === 'Escape'
                          ? <Icon aria-hidden="true" name={I.KEY_ESCAPE} size="xs" />
                          : key}
                    </kbd>
                    <span>{label}</span>
                  </span>
                ))}
              </span>
            )}
            {touch.value && mode.value !== 'search' && <Button class="min-h-11 min-w-11 text-xs" variant="ghost" size="xs" onClick={back}>返回搜索</Button>}
            {mode.value === 'tags' && <Button class={['text-xs', touch.value && 'min-h-11 min-w-11']} color="primary" size="xs" onClick={applyTags}>应用标签</Button>}
          </PanelFooter>
        </>
      )
    }

    return () => props.inline
      ? (
          <div
            ref={root}
            class="search-palette relative h-10 w-full min-w-0"
            onKeydown={onKeydown}
            onFocusout={(event: FocusEvent) => {
              if (event.relatedTarget instanceof Node && root.value?.contains(event.relatedTarget))
                return
              const revision = editorRevision
              void nextTick(() => {
                // A filter control can reopen the editor before the previous blur settles.
                if (revision === editorRevision && !root.value?.contains(document.activeElement))
                  search.close()
              })
            }}
          >
            <div class={['search-palette-surface ui-z-menu text-base-content absolute inset-x-0 top-0 flex flex-col overflow-hidden', search.show.value ? 'ui-surface-floating rounded-2xl' : 'search-palette-surface-collapsed rounded-[1.25rem] bg-(--ui-field-surface)']}>
              <div ref={header} class={[search.show.value && 'search-palette-dialog-row', 'search-palette-header group flex shrink-0 items-center pl-5', search.show.value ? ['pr-2', touch.value ? 'h-14' : 'h-12'] : 'h-[calc(2.5rem-2*var(--border))] pr-3']}>
                {renderInput()}
                {renderSearchButton()}
              </div>
              <Transition
                name="search-palette-expand"
                onBeforeEnter={(element) => { (element as HTMLElement).inert = false }}
                onBeforeLeave={(element) => { (element as HTMLElement).inert = true }}
              >
                {search.show.value && (
                  <div class="search-palette-expansion">
                    <PanelScrollArea
                      role="region"
                      aria-label="搜索建议"
                      density="compact"
                      inset="none"
                      style={{ maxHeight: `${available.value}px` }}
                      onMousedown={(event) => {
                        if (event.button === 0 && event.target instanceof Element && event.target.closest('button, [role="option"]'))
                          event.preventDefault()
                      }}
                    >
                      <div class="flex flex-col pt-2">
                        {renderSuggestions()}
                      </div>
                    </PanelScrollArea>
                  </div>
                )}
              </Transition>
            </div>
          </div>
        )
      : (
          <Dialog
            open={search.show.value}
            label="全局搜索"
            size="md"
            class="search-palette-dialog sm:items-start sm:pt-[12dvh] [&_.ui-dialog__content]:flex [&_.ui-dialog__content]:flex-col [&_.ui-dialog__content]:overflow-hidden"
            inset={false}
            closeOnEscape={false}
            initialFocus={() => input.value?.element}
            onKeydown={onKeydown}
            onUpdate:open={open => !open && search.close()}
          >
            <div class="search-palette-dialog-body flex max-h-[80dvh] min-h-0 flex-col overflow-hidden pt-5 sm:max-h-[64dvh] sm:pt-0">
              <div class={['search-palette-dialog-row group flex h-14 shrink-0 items-center pr-3 pl-5', hasPanelContent.value && 'mb-2']}>
                {renderInput()}
                {renderSearchButton()}
              </div>
              {renderSuggestions()}
            </div>
          </Dialog>
        )
  },
})

export default SearchPalette
