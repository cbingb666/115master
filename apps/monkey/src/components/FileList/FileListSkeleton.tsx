import type { FunctionalComponent } from 'vue'
import type { DriveView } from '@/gallery/useDriveView'
import { Skeleton, useReducedMotion } from '@115master/ui'
import { defineComponent, shallowRef } from 'vue'
import { useViewportVisibility } from '@/hooks/useViewportVisibility'

const CARD_SKELETON_WIDTHS = [
  ['w-4/5', 'w-3/5', 'w-2/5'],
  ['w-3/4', 'w-1/2', 'w-1/3'],
  ['w-5/6', 'w-2/3', 'w-1/2'],
  ['w-2/3', 'w-1/2', 'w-2/5'],
  ['w-4/5', 'w-3/5', 'w-1/3'],
  ['w-3/5', 'w-2/5', 'w-1/2'],
  ['w-5/6', 'w-1/2', 'w-2/5'],
  ['w-3/4', 'w-3/5', 'w-1/3'],
] as const

const LIST_SKELETON_WIDTHS = ['w-2/5', 'w-1/2', 'w-1/3', 'w-3/5', 'w-2/5', 'w-1/2'] as const

const GallerySkeleton = defineComponent({
  props: { index: { type: Number, required: true }, active: Boolean, height: Number },
  setup(props) {
    const row = shallowRef<HTMLElement>()
    const visible = useViewportVisibility(row)
    const reduced = useReducedMotion()
    return () => (
      <div ref={row} class="gallery-skeleton even:bg-base-content/[0.03] grid items-center gap-x-3 overflow-hidden" style={{ height: `${props.height}px` }} data-paused={!props.active || !visible.value || reduced.value || undefined}>
        <Skeleton class="gallery-skeleton__cover aspect-video w-full" />
        <div class="flex min-w-0 flex-col gap-3">
          <Skeleton shape="line" class={['h-4', LIST_SKELETON_WIDTHS[props.index % LIST_SKELETON_WIDTHS.length]]} />
          <Skeleton shape="line" class="h-3 w-1/3" />
          <Skeleton shape="line" class="h-3 w-[44%]" />
          <div class="flex gap-2">
            <Skeleton shape="line" class="h-3 w-14" />
            <Skeleton shape="line" class="h-3 w-28" />
          </div>
        </div>
        <div class="gallery-skeleton__strip flex gap-2 overflow-hidden">
          {Array.from({ length: 5 }, (_, index) => <Skeleton key={index} class="aspect-video shrink-0" />)}
        </div>
      </div>
    )
  },
})

const FileListSkeleton: FunctionalComponent<{
  viewType: DriveView
  columns?: number
  height?: number
  viewportHeight?: number
  active?: boolean
  label: string
}> = props => (
  <div role="status" class="@container/files w-full">
    <span class="sr-only">{props.label}</span>
    {props.viewType === 'gallery'
      ? (
          <div aria-hidden="true" class="flex flex-col gap-1">
            {Array.from({ length: Math.ceil((props.viewportHeight ?? window.innerHeight) / ((props.height ?? 206) + 4)) }, (_, index) => (
              <GallerySkeleton key={index} index={index} active={props.active} height={props.height} />
            ))}
          </div>
        )
      : props.viewType === 'card'
        ? (
            <div
              aria-hidden="true"
              class={[
                'grid gap-2 @min-[640px]/files:gap-4',
                !(props.columns && props.columns > 0) && 'grid-cols-1 @min-[328px]/files:grid-cols-2 @min-[616px]/files:grid-cols-3 @min-[848px]/files:grid-cols-4 @min-[1064px]/files:grid-cols-5 @min-[1280px]/files:grid-cols-6',
              ]}
              style={props.columns && props.columns > 0 ? { gridTemplateColumns: `repeat(${props.columns}, minmax(0, 1fr))` } : undefined}
            >
              {CARD_SKELETON_WIDTHS.map((widths, index) => (
                <div key={index} class="flex min-w-0 flex-col overflow-hidden rounded-lg">
                  <Skeleton class="aspect-video w-full" />
                  <div class="flex flex-col gap-2 p-3">
                    <Skeleton shape="line" class={['h-3.5', widths[0]]} />
                    <Skeleton shape="line" class={['h-3', widths[1]]} />
                    <Skeleton shape="line" class={['h-3', widths[2]]} />
                  </div>
                </div>
              ))}
            </div>
          )
        : (
            <div aria-hidden="true" class="flex flex-col gap-1">
              {LIST_SKELETON_WIDTHS.map((titleWidth, index) => (
                <div key={index} class={['@container flex items-center gap-3 px-[var(--main-content-gutter,1rem)] py-1 sm:px-[var(--main-content-gutter,1.5rem)]', index % 2 === 1 && 'bg-base-content/[0.03]']}>
                  <Skeleton class="size-14 shrink-0" />
                  <div class="flex min-w-0 flex-1 flex-col gap-2 @[560px]:flex-row @[560px]:items-center @[560px]:gap-4">
                    <div class="flex min-w-0 flex-1 flex-col gap-1.5">
                      <Skeleton shape="line" class={['h-3.5', titleWidth]} />
                      <Skeleton shape="line" class="h-3 w-1/3 max-w-44" />
                    </div>
                    <div class="flex shrink-0 items-center gap-x-4">
                      <Skeleton shape="line" class="h-3 w-14" />
                      <Skeleton shape="line" class="h-3 w-28" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
  </div>
)

export default FileListSkeleton
