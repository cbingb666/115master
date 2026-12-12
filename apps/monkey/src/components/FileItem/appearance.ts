import { createSharedComposable, useMediaQuery } from '@vueuse/core'
import './appearance.css'

export const useFileItemHover = createSharedComposable(() => useMediaQuery('(hover: hover)'))

export const cardMoreButtonHover = 'enabled:hover:border-base-content/10 enabled:hover:bg-base-300'

export const listRowBackground = `
  data-[view-type=list]:data-[stripe=even]:not-hover:bg-base-content/[0.03]
  data-[view-type=list]:hover:bg-(--app-file-list-hover)
`

/** Drive 与压缩包列表共用的行、卡片和选中外观。 */
export const appearance = `
  group data-[checked=true]:bg-primary/10! data-[checked=true]:ring-primary/10
  data-[checked=true]:hover:bg-primary/15! data-[checked=true]:hover:ring-primary/15!
  data-[dropzone=true]:bg-primary/10
  data-[dropzone=true]:ring-primary
  hover:bg-base-content/5
  ${listRowBackground}
  relative
  isolate
  flex
  min-w-0
  rounded-xs
  transition-opacity ease-[var(--ui-ease-standard)]
  data-[checked=true]:bg-linear-to-br
  data-[dragging=true]:opacity-30
  data-[dropzone=true]:ring-2
  data-[dropzone=true]:ring-inset
  data-[view-type=card]:flex-col
  data-[view-type=card]:rounded-none
  data-[view-type=card]:data-[checked=true]:ring-6
  data-[view-type=list]:items-stretch
  data-[view-type=list]:overflow-x-clip
  max-sm:select-none
  max-sm:[-webkit-touch-callout:none]
`
