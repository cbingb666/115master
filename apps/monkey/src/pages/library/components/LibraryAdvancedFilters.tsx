import type { LibraryFileLabel, LibraryFilm } from '../model'
import type { LibraryRefinements, ProfileField } from '../profileFilters'
import type { AppModalService } from '@/app/modalAdapter'
import { computed, ref } from 'vue'
import LibraryEmptyState from '@/components/MediaLibrary/LibraryEmptyState'
import { I, Icon } from '@/icons'
import { availableGenres, matchesLibraryFilters, orderedGenres } from '../model'
import { libraryProfileSearch, PROFILE_FIELDS, profileValueLabel, profileValues } from '../profileFilters'
import './libraryAdvancedFilters.css'

interface Selection {
  genre: string
  tag: string
  refinements?: LibraryRefinements
}

type Field = ProfileField | 'tag'
const fieldLabels = { ...PROFILE_FIELDS, number: '编号', tag: '网盘标签' }
const collator = new Intl.Collator('zh-CN', { numeric: true })

export function openLibraryAdvancedFilters(options: {
  modal: AppModalService
  films: () => readonly LibraryFilm[]
  labels: () => Readonly<Record<string, LibraryFileLabel>>
  selectedLabel: (field: Field, value: string) => string
  category: string
  initial: Selection
  apply: (selection: Selection) => void
}) {
  const { modal, category, initial } = options
  const scope = computed(options.films)
  const draft = ref<LibraryRefinements>({
    ...initial.refinements,
    ...(initial.genre === 'all' ? {} : { genres: [initial.genre] }),
  })
  const tag = ref(initial.tag)
  const genres = computed(() => {
    const available = availableGenres(scope.value, tag.value, draft.value)
    for (const selected of draft.value.genres ?? [])
      available.add(selected)
    return [...orderedGenres(available)]
  })
  const jav = category === 'jav'
  const fields: Field[] = jav
    ? ['actor', 'studio', 'series', 'number', 'date', 'topic', 'tag']
    : [...(category === 'all' ? ['category'] as const : []), 'year', 'region', 'score', 'tag']

  function values(film: LibraryFilm, field: Field) {
    if (field === 'tag')
      return film.labelIds.map(value => ({ value, label: options.labels()[value]?.name ?? value }))
    if (field === 'number' && film.code) {
      const prefix = film.code.match(/^([a-z]+)-/i)?.[1]
      return [...(prefix ? [{ value: `prefix:${prefix.toLowerCase()}`, label: prefix.toUpperCase() }] : []), { value: film.code, label: film.code }]
    }
    return profileValues(film, field)
  }

  const choices = computed(() => {
    const result = new Map<Field, Map<string, Set<string>>>()
    for (const field of fields) {
      const names = new Map<string, Set<string>>()
      for (const film of scope.value) {
        for (const { value, label } of values(film, field)) {
          const group = names.get(value)
          if (group)
            group.add(label)
          else
            names.set(value, new Set([label]))
        }
      }
      if (field === 'score') {
        for (const value of ['9', '8', '7'])
          names.set(value, new Set([profileValueLabel(field, value)]))
      }
      result.set(field, names)
    }
    return result
  })

  function display(field: Field, value: string) {
    const names = [...(choices.value.get(field)?.get(value) ?? [])]
    if (!names.length)
      return options.selectedLabel(field, value)
    if (field !== 'actor')
      return names[0]!
    const [first, ...also] = names
    const label = first + (also.length ? `（${also.join('、')}）` : '')
    if (value.startsWith('name:'))
      return `${label} · 按姓名`
    const ambiguous = [...(choices.value.get('actor')?.values() ?? [])].filter(group => group.has(first!)).length > 1
    if (!also.length && ambiguous) {
      const film = scope.value.find(film => profileValues(film, 'actor').some(actor => actor.value === value))
      return `${label} · ${film?.code || film?.title || '人物链接'}`
    }
    return label
  }

  function matching(refinements: LibraryRefinements, fileTag: string) {
    return scope.value.filter(film => matchesLibraryFilters(film, {
      query: '',
      category: 'all',
      genre: 'all',
      tag: fileTag,
      refinements,
    }))
  }

  const count = computed(() => matching(draft.value, tag.value).length)
  function selected(field: Field): string[] {
    return field === 'tag' ? tag.value === 'all' ? [] : [tag.value] : draft.value[field] ?? []
  }

  function choiceValues(field: Field) {
    const available = choices.value.get(field)!
    return [...available.keys(), ...selected(field).filter(value => !available.has(value))]
  }

  /** 编号按前缀匹配，TSTX-001 同时属于已有的 TST 和 TSTX 选项。 */
  function countKeys(film: LibraryFilm, field: Field) {
    if (field !== 'number' || !film.code)
      return new Set(values(film, field).map(option => option.value))
    const keys = [film.code]
    const code = libraryProfileSearch(film.code)
    const available = choices.value.get(field)!
    for (let end = 1; end <= code.length; end++) {
      const prefix = `prefix:${code.slice(0, end)}`
      if (available.has(prefix))
        keys.push(prefix)
    }
    return keys
  }

  function setGenres(next: string[]) {
    draft.value = { ...draft.value, genres: next, genreMatch: next.length > 1 ? draft.value.genreMatch : undefined }
  }

  let closePicker: (() => void) | undefined
  function openField(field: Field) {
    const selection = ref([...selected(field)])
    const term = ref('')
    const input = ref<HTMLInputElement>()
    function clearLookup() {
      term.value = ''
      input.value?.focus()
    }
    const candidate = computed(() => field === 'tag'
      ? { refinements: draft.value, tag: selection.value[0] ?? 'all' }
      : { refinements: { ...draft.value, [field]: selection.value }, tag: tag.value })
    const current = computed(() => matching(candidate.value.refinements, candidate.value.tag))
    const counts = computed(() => {
      const films = field === 'actor' && selection.value.length
        ? current.value
        : matching({ ...draft.value, [field]: undefined }, field === 'tag' ? 'all' : tag.value)
      const result = new Map<string, number>()
      for (const film of films) {
        for (const value of countKeys(film, field))
          result.set(value, (result.get(value) ?? 0) + 1)
      }
      return result
    })
    const items = computed(() => {
      const result = choiceValues(field).map(value => ({ value, label: display(field, value) }))
      if (field === 'number')
        result.sort((a, b) => Number(b.value.startsWith('prefix:')) - Number(a.value.startsWith('prefix:')) || collator.compare(a.label, b.label))
      if (field === 'date')
        result.sort((a, b) => a.value.length - b.value.length || b.value.localeCompare(a.value))
      return result
    })
    const visible = computed(() => items.value.filter(item => libraryProfileSearch(item.label).includes(libraryProfileSearch(term.value))))
    function commit() {
      draft.value = candidate.value.refinements
      tag.value = candidate.value.tag
    }
    const picker = modal.open({
      title: () => (
        <>
          {fieldLabels[field]}
          {field === 'actor' && <small class="lib-advanced-hint">共同出演</small>}
        </>
      ),
      initialFocus: '.lib-advanced-query input',
      confirmOnEnter: false,
      immersive: false,
      confirmText: () => `完成 · ${current.value.length} 部`,
      showCancel: field !== 'tag',
      cancelText: '取消',
      onConfirm: commit,
      actions: field === 'tag' ? undefined : () => <button type="button" disabled={!selection.value.length} onClick={() => selection.value = []}>清除</button>,
      headerActions: () => <button type="button" class="lib-advanced-close" aria-label="关闭" onClick={() => picker.close()}><Icon name={I.CLOSE} size="sm" /></button>,
      content: () => (
        <div class="lib-advanced-picker">
          <label class="lib-advanced-query">
            <Icon name={I.SEARCH} size="sm" />
            <input ref={input} type="search" aria-label={`查找${fieldLabels[field]}`} autocomplete="off" placeholder={`查找${fieldLabels[field]}${field === 'actor' ? '或别名' : field === 'number' ? '或前缀' : field === 'date' ? '或年份' : ''}`} value={term.value} onInput={event => term.value = (event.currentTarget as HTMLInputElement).value} />
            {term.value && (
              <button
                type="button"
                aria-label="清空查找"
                onClick={clearLookup}
              >
                <Icon name={I.CLOSE} size="sm" />
              </button>
            )}
          </label>
          <div class="lib-advanced-choices" key={term.value}>
            {visible.value.map(({ value, label }) => {
              const on = selection.value.includes(value)
              return (
                <button
                  type="button"
                  key={value}
                  aria-pressed={on}
                  onClick={() => {
                    if (field === 'actor') {
                      selection.value = on ? selection.value.filter(item => item !== value) : [...selection.value, value]
                    }
                    else {
                      selection.value = on ? [] : [value]
                      if (field !== 'tag') {
                        commit()
                        picker.close()
                      }
                    }
                  }}
                >
                  <span>{label}</span>
                  {on ? <Icon name={I.APPLY} size="sm" /> : <small>{counts.value.get(value) ?? 0}</small>}
                </button>
              )
            })}
            {!visible.value.length && (
              <LibraryEmptyState inline icon={I.SEARCH} title={`没有找到匹配的${fieldLabels[field]}`}>
                {term.value && <button type="button" class="lib-list-empty__action" onClick={clearLookup}>清空查找</button>}
              </LibraryEmptyState>
            )}
          </div>
        </div>
      ),
    })
    closePicker = picker.close
  }

  function renderSelect(field: Field) {
    const options = choiceValues(field)
    if (field === 'year' || field === 'score')
      options.sort((a, b) => Number(b) - Number(a))
    return (
      <label class="lib-advanced-select" key={field}>
        {fieldLabels[field]}
        <select
          aria-label={fieldLabels[field]}
          value={selected(field)[0] ?? ''}
          onChange={(event) => {
            const value = (event.currentTarget as HTMLSelectElement).value
            if (field === 'tag')
              tag.value = value || 'all'
            else
              draft.value = { ...draft.value, [field]: value ? [value] : undefined }
          }}
        >
          <option value="">全部</option>
          {options.map(value => <option key={value} value={value}>{display(field, value)}</option>)}
        </select>
      </label>
    )
  }

  function resetFilters() {
    draft.value = {}
    tag.value = 'all'
  }

  const panel = modal.open({
    title: '筛选',
    confirmText: () => count.value ? `查看 ${count.value} 部` : '重置筛选',
    showCancel: false,
    confirmOnEnter: false,
    immersive: false,
    headerActions: () => <button type="button" class="lib-advanced-close" aria-label="关闭" onClick={() => panel.close()}><Icon name={I.CLOSE} size="sm" /></button>,
    actions: () => count.value
      ? (
          <button
            type="button"
            onClick={resetFilters}
          >
            全部重置
          </button>
        )
      : null,
    onConfirm: () => {
      if (!count.value)
        resetFilters()
      const { genres, ...other } = draft.value
      options.apply(genres?.length === 1
        ? { genre: genres[0]!, tag: tag.value, refinements: other }
        : { genre: 'all', tag: tag.value, refinements: draft.value })
    },
    content: () => (
      <div class="lib-advanced-fields">
        {!count.value && <p role="status" class="text-warning text-sm">没有符合这些条件的影片，试试减少条件或重置筛选。</p>}
        {jav
          ? fields.filter(field => choices.value.get(field)?.size || selected(field).length).map(field => (
              <button type="button" class="lib-advanced-field" key={field} onClick={() => openField(field)}>
                {fieldLabels[field]}
                <span>{selected(field).map(value => display(field, value)).join('、') || '全部'}</span>
                <Icon name={I.CHEVRON_RIGHT} size="xs" />
              </button>
            ))
          : fields.map(renderSelect)}
        <div class="lib-advanced-genre-head">
          <b>题材</b>
          <small>可多选</small>
          {(draft.value.genres?.length ?? 0) > 1 && (
            <div class="lib-advanced-match" role="group" aria-label="题材匹配方式">
              <button type="button" aria-pressed={!draft.value.genreMatch} onClick={() => delete draft.value.genreMatch}>符合任一</button>
              <button type="button" aria-pressed={draft.value.genreMatch === 'all'} onClick={() => draft.value.genreMatch = 'all'}>同时符合</button>
            </div>
          )}
        </div>
        <div class="lib-advanced-genres">
          <button type="button" aria-pressed={!draft.value.genres?.length} onClick={() => setGenres([])}>全部</button>
          {genres.value.map((genre) => {
            const on = draft.value.genres?.includes(genre) ?? false
            return <button type="button" key={genre} aria-pressed={on} onClick={() => setGenres(on ? draft.value.genres!.filter(value => value !== genre) : [...draft.value.genres ?? [], genre])}>{genre}</button>
          })}
        </div>
      </div>
    ),
  })
  return {
    closed: panel.closed,
    close() {
      closePicker?.()
      panel.close()
    },
  }
}
