import type { LibraryFileLabel, LibraryFilm } from '../model'
import type { LibraryRefinements, ProfileField } from '../profileFilters'
import type { AppModalService } from '@/app/modalAdapter'
import { Button, Input } from '@115master/ui'
import { computed, ref } from 'vue'
import { genreOptions, matchesLibraryFilters, tagOptions } from '../model'
import { LIBRARY_PROFILE_FIELDS, libraryProfileSearch, PROFILE_FIELDS, profileValues } from '../profileFilters'
import './libraryAdvancedFilters.css'

interface Selection {
  genre: string
  tag: string
  refinements?: LibraryRefinements
}

type Field = ProfileField | 'genres' | 'tag'
const fieldLabels = { ...PROFILE_FIELDS, genres: '题材', tag: '115 标签' }

function peopleLabel(value: string, label: string, ambiguous: boolean) {
  if (value.startsWith('name:'))
    return `${label}（按姓名）`
  if (ambiguous) {
    try {
      const link = new URL(value.slice(4))
      return `${label}（${link.hostname}${link.pathname}）`
    }
    catch {}
  }
  return label
}

export function openLibraryAdvancedFilters(options: {
  modal: AppModalService
  films: () => readonly LibraryFilm[]
  labels: () => Readonly<Record<string, LibraryFileLabel>>
  query: string
  category: string
  initial: Selection
  apply: (selection: Selection) => void
}) {
  const { modal, query, category } = options
  const scope = computed(() => options.films().filter(film => category === 'all' || film.mediaType === category))
  const initial = options.initial
  const draft = ref<LibraryRefinements>({
    ...initial.refinements,
    ...(initial.genre === 'all' ? {} : { genres: [initial.genre] }),
  })
  const tag = ref(initial.tag)
  const fields: Field[] = ['genres', ...LIBRARY_PROFILE_FIELDS, 'tag']

  function groups(field: Field): Map<string, Set<string>> {
    if (field === 'genres' || field === 'tag') {
      const entries = field === 'genres' ? genreOptions(scope.value) : tagOptions(scope.value, options.labels())
      return new Map(entries.filter(option => option.value !== 'all' && option.count > 0)
        .map(option => [option.value, new Set([option.label])]))
    }

    const result = new Map<string, Set<string>>()
    for (const film of scope.value) {
      for (const { value, label } of profileValues(film, field)) {
        const names = result.get(value) ?? new Set<string>()
        names.add(label)
        result.set(value, names)
      }
    }
    return result
  }

  const choices = computed(() => Object.fromEntries(fields.map(field => [field, groups(field)])) as Record<Field, Map<string, Set<string>>>)
  const collator = new Intl.Collator('zh-CN', { numeric: true })
  function count(refinements: LibraryRefinements, fileTag: string) {
    return scope.value.filter(film => matchesLibraryFilters(film, {
      query,
      category,
      genre: 'all',
      tag: fileTag,
      refinements,
    }, options.labels())).length
  }

  function selected(field: Field): string[] {
    if (field === 'tag')
      return tag.value === 'all' ? [] : [tag.value]
    return draft.value[field] ?? []
  }

  function openField(field: Field) {
    const selection = ref([...selected(field)])
    const term = ref('')
    const results = computed(() => {
      const normalized = libraryProfileSearch(term.value)
      const entries = [...choices.value[field]].filter(([, names]) => !normalized
        || [...names].some(name => libraryProfileSearch(name).includes(normalized)))
      const namesCount = new Map<string, number>()
      for (const names of choices.value[field].values()) {
        for (const name of names)
          namesCount.set(name, (namesCount.get(name) ?? 0) + 1)
      }
      const items = entries.map(([value, names]) => {
        const name = [...names].join(' / ')
        return {
          value,
          label: field === 'actor' ? peopleLabel(value, name, [...names].some(label => (namesCount.get(label) ?? 0) > 1)) : name,
        }
      }).sort((a, b) => collator.compare(a.label, b.label))
      if (field !== 'number')
        return items

      const prefixes = new Set(selection.value.filter(value => value.startsWith('prefix:')))
      if (/^[a-z][a-z0-9]*$/.test(normalized)
        && items.some(item => libraryProfileSearch(item.value).startsWith(normalized))
        && !items.some(item => libraryProfileSearch(item.value) === normalized)) {
        prefixes.add(`prefix:${normalized}`)
      }
      return [
        ...[...prefixes].map(value => ({ value, label: `前缀 ${value.slice(7).toUpperCase()}` })),
        ...items,
      ]
    })
    const candidate = computed(() => field === 'tag'
      ? { refinements: draft.value, tag: selection.value[0] ?? 'all' }
      : { refinements: { ...draft.value, [field]: selection.value }, tag: tag.value })
    modal.open({
      title: fieldLabels[field],
      keepPreviousVisible: true,
      confirmOnEnter: false,
      confirmText: () => `完成（${count(candidate.value.refinements, candidate.value.tag)} 部）`,
      cancelText: '取消',
      onConfirm: () => {
        draft.value = candidate.value.refinements
        tag.value = candidate.value.tag
        if ((draft.value.genres?.length ?? 0) < 2)
          delete draft.value.genreMatch
      },
      content: () => (
        <div class="lib-advanced-picker">
          <Input aria-label={`查找${fieldLabels[field]}`} placeholder={`查找${fieldLabels[field]}`} modelValue={term.value} onUpdate:modelValue={value => term.value = String(value)} />
          <div class="lib-advanced-choices">
            {results.value.map(({ value, label }) => (
              <label key={value}>
                <input
                  type="checkbox"
                  checked={selection.value.includes(value)}
                  onChange={(event) => {
                    const checked = (event.currentTarget as HTMLInputElement).checked
                    if (checked)
                      selection.value = field === 'tag' ? [value] : [...selection.value, value]
                    else
                      selection.value = selection.value.filter(item => item !== value)
                  }}
                />
                <span>{label}</span>
              </label>
            ))}
            {!results.value.length && <p>没有匹配项</p>}
          </div>
        </div>
      ),
    })
  }

  return modal.open({
    title: '高级筛选',
    confirmText: () => `查看 ${count(draft.value, tag.value)} 部`,
    cancelText: '取消',
    confirmOnEnter: false,
    onConfirm: () => {
      const { genres, ...other } = draft.value
      options.apply(genres?.length === 1
        ? { genre: genres[0]!, tag: tag.value, refinements: other }
        : { genre: 'all', tag: tag.value, refinements: draft.value })
    },
    content: () => (
      <div class="lib-advanced-picker">
        <div class="lib-advanced-fields">
          {fields.filter(field => choices.value[field].size || selected(field).length).map(field => (
            <Button key={field} variant="soft" onClick={() => openField(field)}>
              {fieldLabels[field]}
              {selected(field).length ? `（${selected(field).length}）` : ''}
            </Button>
          ))}
        </div>
        {(draft.value.genres?.length ?? 0) > 1 && (
          <fieldset class="lib-advanced-match">
            <legend>题材匹配</legend>
            <label>
              <input type="radio" name="lib-genre-match" checked={!draft.value.genreMatch} onChange={() => delete draft.value.genreMatch} />
              符合任一
            </label>
            <label>
              <input type="radio" name="lib-genre-match" checked={draft.value.genreMatch === 'all'} onChange={() => draft.value.genreMatch = 'all'} />
              同时符合
            </label>
          </fieldset>
        )}
        <Button
          variant="ghost"
          onClick={() => {
            draft.value = {}
            tag.value = 'all'
          }}
        >
          重置筛选
        </Button>
      </div>
    ),
  })
}
