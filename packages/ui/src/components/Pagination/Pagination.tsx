import type {
  ExtractPublicPropTypes,
  PropType,
} from 'vue'
import { computed, defineComponent, ref, watch } from 'vue'
import { Button } from '../Button/Button'
import { Input } from '../Input/Input'

type VisiblePage = number | 'ellipsis'

export type PaginationSize = 'sm' | 'md'

export interface PaginationLabels {
  previousPage: string
  nextPage: string
  jumpToPage: string
  pageSize?: string
  pageSizeOption?: (size: number) => string
}

const props = {
  currentPage: {
    type: Number,
    required: true,
  },
  currentPageSize: Number,
  pageSizeOptions: {
    type: Array as PropType<readonly number[]>,
    default: () => [],
  },
  onCurrentPageSizeChange: Function as PropType<(size: number) => void>,
  total: Number,
  pageCount: {
    type: Number as PropType<number | null>,
    default: undefined,
  },
  compact: Boolean,
  disabled: Boolean,
  size: {
    type: String as PropType<PaginationSize>,
    default: 'md',
  },
  variant: {
    type: String as PropType<'ghost' | 'solid'>,
    default: 'ghost',
  },
  labels: {
    type: Object as PropType<PaginationLabels>,
    required: true,
  },
  onCurrentPageChange: {
    type: Function as PropType<(page: number) => void>,
    required: true,
  },
} as const

export type PaginationProps = ExtractPublicPropTypes<typeof props>

function range(start: number, end: number) {
  return Array.from({ length: end - start + 1 }, (_, index) => start + index)
}

function chevron(next = false, size = 'size-4') {
  return (
    <svg
      aria-hidden="true"
      class={[size, 'shrink-0', next && 'rotate-180']}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="m15 18-6-6 6-6" />
    </svg>
  )
}

/**
 * An application-agnostic controlled pagination navigator. Callers own the
 * current page, page size, localized labels and navigation callback.
 */
export const Pagination = defineComponent({
  name: 'Pagination',

  props,

  setup(props) {
    const jump = ref('')
    const jumpFocused = ref(false)
    const pageSizes = computed(() => [...new Set([props.currentPageSize, ...props.pageSizeOptions])]
      .filter((size): size is number => size !== undefined && Number.isInteger(size) && size > 0)
      .sort((a, b) => a - b))

    watch(() => props.currentPage, () => {
      jump.value = ''
    })

    const count = computed(() => {
      if (props.pageCount !== undefined)
        return props.pageCount

      const pageSize = props.currentPageSize ?? 0
      return pageSize > 0 ? Math.max(1, Math.ceil(Math.max(0, props.total ?? 0) / pageSize)) : 1
    })
    const pages = computed<VisiblePage[]>(() => {
      const total = count.value
      if (total === null)
        return []
      if (total <= 7)
        return range(1, total)

      if (props.currentPage <= 4)
        return [...range(1, 5), 'ellipsis', total]

      if (props.currentPage >= total - 3)
        return [1, 'ellipsis', ...range(total - 4, total)]

      return [
        1,
        'ellipsis',
        ...range(props.currentPage - 1, props.currentPage + 1),
        'ellipsis',
        total,
      ]
    })

    function input(event: Event) {
      const element = event.target
      if (props.disabled || !(element instanceof HTMLInputElement))
        return
      const value = element.value.replace(/\D/g, '')
      element.value = value
      jump.value = value
    }

    function submit() {
      const page = Number(jump.value)

      jump.value = ''
      if (count.value !== null && page !== props.currentPage)
        changePage(page)
    }

    function changePage(page: number) {
      const last = count.value ?? props.currentPage - 1
      if (!props.disabled && page >= 1 && page <= last)
        props.onCurrentPageChange(page)
    }

    function keydown(event: KeyboardEvent) {
      if (event.key !== 'Enter' || !(event.currentTarget instanceof HTMLInputElement))
        return

      event.preventDefault()
      submit()
      event.currentTarget.blur()
    }

    return () => {
      const small = props.size === 'sm'
      const solid = props.variant === 'solid'
      const compactOnly = props.compact || count.value === null
      const showPageSize = props.pageSizeOptions.length > 0 && !!props.onCurrentPageSizeChange
      const button = 'ui-pagination__button'
      const labels = {
        previousPage: props.labels.previousPage.trim(),
        nextPage: props.labels.nextPage.trim(),
        jumpToPage: props.labels.jumpToPage.trim(),
      }

      if (!labels.previousPage || !labels.nextPage || !labels.jumpToPage)
        throw new Error('Pagination requires non-empty navigation labels.')
      if (showPageSize && !props.labels.pageSize?.trim())
        throw new Error('Pagination requires a non-empty page size label when the selector is enabled.')

      const pageSummary = props.compact ? `${props.currentPage} / ${count.value}` : `${props.currentPage}/${count.value}`
      const selectedPageSize = props.currentPageSize ?? pageSizes.value[0]
      const formatPageSize = (size: number) => String(props.labels.pageSizeOption?.(size) ?? size)
      const jumpInput = (compact = false) => (
        <Input
          size={props.size}
          shape="pill"
          type="text"
          inputmode="numeric"
          pattern="[0-9]*"
          class={[
            'ui-pagination__jump',
            compact && 'ui-pagination__jump-mobile',
            props.compact && 'ui-pagination__jump-forced',
          ]}
          aria-label={labels.jumpToPage}
          title={labels.jumpToPage}
          data-expanded={jump.value ? '' : undefined}
          placeholder={jumpFocused.value && !props.disabled ? '' : compact ? pageSummary : '…'}
          disabled={props.disabled}
          value={jump.value}
          onInput={input}
          onKeydown={keydown}
          onFocus={() => { jumpFocused.value = true }}
          onBlur={() => {
            jumpFocused.value = false
            if (props.compact)
              jump.value = ''
          }}
        />
      )

      function step(direction: -1 | 1) {
        const next = direction === 1
        const target = props.currentPage + direction
        return (
          <Button
            variant="ghost"
            size={props.size}
            shape="circle"
            class={button}
            disabled={props.disabled || (next ? count.value === null || target > count.value : target < 1)}
            aria-label={next ? labels.nextPage : labels.previousPage}
            onClick={() => changePage(target)}
          >
            {chevron(next)}
          </Button>
        )
      }

      return (
        <div
          class={[
            'ui-pagination inline-flex items-center leading-none font-medium whitespace-nowrap tabular-nums',
            showPageSize && 'ui-pagination-with-size justify-center gap-1',
            small && 'ui-pagination-sm',
            solid && 'ui-pagination-solid',
            small ? 'min-h-8' : 'min-h-10',
            solid ? 'rounded-full' : small ? 'p-0' : 'p-1.5',
          ]}
          style={{ '--ui-pagination-digits': String(count.value ?? props.currentPage).length }}
          data-ui-pagination=""
        >
          <div
            class={[
              'ui-pagination__compact flex items-center gap-1',
              !compactOnly && (small ? 'lg:hidden' : 'md:hidden'),
            ]}
          >
            {step(-1)}
            {count.value === null ? <span class="ui-text-muted min-w-16 text-center" aria-current="page">{props.currentPage}</span> : jumpInput(true)}
            {step(1)}
          </div>

          {!compactOnly && (
            <div
              class={[
                'hidden items-center gap-1',
                small ? 'lg:flex' : 'md:flex',
              ]}
            >
              {step(-1)}

              {pages.value.map((page, index) => {
                if (page === 'ellipsis') {
                  const lastEllipsis = pages.value.lastIndexOf('ellipsis') === index

                  return lastEllipsis
                    ? jumpInput()
                    : (
                        <span class={['ui-text-muted flex items-center justify-center', small ? 'size-8' : 'size-10']} aria-hidden="true">
                          …
                        </span>
                      )
                }

                const active = page === props.currentPage

                return (
                  <Button
                    variant="ghost"
                    size={props.size}
                    shape="circle"
                    class={button}
                    aria-current={active ? 'page' : undefined}
                    disabled={props.disabled}
                    onClick={() => changePage(page)}
                  >
                    {page}
                  </Button>
                )
              })}

              {step(1)}
            </div>
          )}
          {showPageSize && (
            <div class="flex shrink-0 items-center gap-1">
              <span class="ui-pagination__divider" aria-hidden="true" />
              <div class="ui-pagination__size-control">
                <span class="ui-pagination__size-label" aria-hidden="true">
                  {selectedPageSize !== undefined ? formatPageSize(selectedPageSize) : ''}
                </span>
                <span class="ui-pagination__size-chevron ui-text-muted inline-flex items-center -rotate-90" aria-hidden="true">
                  {chevron(false, 'size-3.5')}
                </span>
                <select
                  class="ui-pagination__size"
                  aria-label={props.labels.pageSize}
                  value={selectedPageSize}
                  disabled={props.disabled}
                  onChange={(event) => {
                    if (props.disabled || !(event.target instanceof HTMLSelectElement))
                      return
                    const size = Number(event.target.value)
                    if (size !== selectedPageSize && pageSizes.value.includes(size))
                      props.onCurrentPageSizeChange?.(size)
                    const current = props.currentPageSize ?? pageSizes.value[0]
                    event.target.value = current !== undefined ? String(current) : ''
                  }}
                >
                  {pageSizes.value.map(size => (
                    <option key={size} value={size}>{formatPageSize(size)}</option>
                  ))}
                </select>
              </div>
            </div>
          )}
        </div>
      )
    }
  },
})
