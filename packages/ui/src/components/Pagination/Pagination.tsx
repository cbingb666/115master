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
  currentPageSize: {
    type: Number,
    required: true,
  },
  pageSizeOptions: {
    type: Array as PropType<readonly number[]>,
    default: () => [],
  },
  onCurrentPageSizeChange: Function as PropType<(size: number) => void>,
  total: {
    type: Number,
    required: true,
  },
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

function chevron(next = false) {
  return (
    <svg
      aria-hidden="true"
      class={['size-4 shrink-0', next && 'rotate-180']}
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
      .filter(size => Number.isInteger(size) && size > 0)
      .sort((a, b) => a - b))

    watch(() => props.currentPage, () => {
      jump.value = ''
    })

    const count = computed(() => props.currentPageSize > 0
      ? Math.max(1, Math.ceil(Math.max(0, props.total) / props.currentPageSize))
      : 1)
    const first = computed(() => props.currentPage <= 1)
    const last = computed(() => props.currentPage >= count.value)
    const pages = computed<VisiblePage[]>(() => {
      if (count.value <= 7)
        return range(1, count.value)

      if (props.currentPage <= 4)
        return [...range(1, 5), 'ellipsis', count.value]

      if (props.currentPage >= count.value - 3)
        return [1, 'ellipsis', ...range(count.value - 4, count.value)]

      return [
        1,
        'ellipsis',
        ...range(props.currentPage - 1, props.currentPage + 1),
        'ellipsis',
        count.value,
      ]
    })

    function input(event: Event) {
      const element = event.target as HTMLInputElement
      const value = element.value.replace(/\D/g, '')
      element.value = value
      jump.value = value
    }

    function submit() {
      const page = Number(jump.value)

      if (page < 1 || page > count.value || page === props.currentPage) {
        jump.value = ''
        return
      }

      props.onCurrentPageChange(page)
      jump.value = ''
    }

    function keydown(event: KeyboardEvent) {
      if (event.key === 'Enter')
        submit()
    }

    return () => {
      const small = props.size === 'sm'
      const solid = props.variant === 'solid'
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

      const jumpInput = (mobile = false) => (
        <Input
          size={props.size}
          shape="pill"
          type="text"
          inputmode="numeric"
          pattern="[0-9]*"
          class={[
            'ui-pagination__jump',
            mobile && 'ui-pagination__jump-mobile',
          ]}
          aria-label={labels.jumpToPage}
          placeholder={jumpFocused.value ? '' : mobile ? `${props.currentPage}/${count.value}` : '…'}
          value={jump.value}
          onInput={input}
          onKeydown={keydown}
          onFocus={() => { jumpFocused.value = true }}
          onBlur={() => { jumpFocused.value = false }}
        />
      )

      return (
        <div
          class={[
            'ui-pagination inline-flex items-center leading-none font-medium whitespace-nowrap tabular-nums',
            showPageSize && 'ui-pagination-with-size justify-center gap-2',
            small && 'ui-pagination-sm',
            solid && 'ui-pagination-solid',
            small ? 'min-h-8 text-xs' : 'min-h-10 text-sm',
            solid ? 'rounded-2xl bg-base-200 p-1' : small ? 'p-0' : 'p-1.5',
          ]}
          style={{ '--ui-pagination-digits': String(count.value).length }}
          data-ui-pagination=""
        >
          <div
            class={[
              'ui-pagination__compact flex items-center gap-1',
              small ? 'lg:hidden' : 'md:hidden',
            ]}
          >
            <Button
              variant="ghost"
              size={props.size}
              shape="circle"
              class={button}
              disabled={first.value}
              aria-label={labels.previousPage}
              onClick={() => props.onCurrentPageChange(props.currentPage - 1)}
            >
              {chevron()}
            </Button>

            {jumpInput(true)}

            <Button
              variant="ghost"
              size={props.size}
              shape="circle"
              class={button}
              disabled={last.value}
              aria-label={labels.nextPage}
              onClick={() => props.onCurrentPageChange(props.currentPage + 1)}
            >
              {chevron(true)}
            </Button>
          </div>

          <div
            class={[
              'hidden items-center gap-1',
              small ? 'lg:flex' : 'md:flex',
            ]}
          >
            <Button
              variant="ghost"
              size={props.size}
              shape="circle"
              class={button}
              disabled={first.value}
              aria-label={labels.previousPage}
              onClick={() => props.onCurrentPageChange(props.currentPage - 1)}
            >
              {chevron()}
            </Button>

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
                  onClick={() => props.onCurrentPageChange(page)}
                >
                  {page}
                </Button>
              )
            })}

            <Button
              variant="ghost"
              size={props.size}
              shape="circle"
              class={button}
              disabled={last.value}
              aria-label={labels.nextPage}
              onClick={() => props.onCurrentPageChange(props.currentPage + 1)}
            >
              {chevron(true)}
            </Button>
          </div>
          {showPageSize && (
            <div class="flex shrink-0 items-center gap-2">
              <span class="ui-pagination__divider" aria-hidden="true" />
              <div class="relative inline-flex">
                <select
                  class="ui-pagination__size"
                  aria-label={props.labels.pageSize}
                  value={props.currentPageSize}
                  onChange={(event) => {
                    const size = Number((event.target as HTMLSelectElement).value)
                    if (size !== props.currentPageSize && pageSizes.value.includes(size))
                      props.onCurrentPageSizeChange?.(size)
                  }}
                >
                  {pageSizes.value.map(size => (
                    <option key={size} value={size}>{props.labels.pageSizeOption?.(size) ?? size}</option>
                  ))}
                </select>
                <span class="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 -rotate-90" aria-hidden="true">
                  {chevron()}
                </span>
              </div>
            </div>
          )}
        </div>
      )
    }
  },
})
