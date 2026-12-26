import type { PropType } from 'vue'
import type { FileIconData } from './resolveFileIcon'
import { computed, defineComponent } from 'vue'
import { useFileBrowserRuntime } from '@/components/FileBroswer/runtime'
import { icons } from './kinds'
import { resolveFileIcon } from './resolveFileIcon'

const sizes = {
  xs: 'size-3.5',
  sm: 'size-4',
  md: 'size-5',
  lg: 'size-6',
  preview: 'size-8',
}

let nextIconId = 0

export default defineComponent({
  name: 'FileIcon',
  props: {
    data: { type: Object as PropType<FileIconData>, required: true },
    context: String as PropType<'gallery' | 'extract'>,
    fill: Boolean,
    history: Boolean,
    grab: { type: Boolean, default: true },
    size: String as PropType<keyof typeof sizes>,
    onMouseDown: Function as PropType<(event: MouseEvent) => void>,
  },
  setup(props) {
    const id = nextIconId++
    const offsite = useFileBrowserRuntime()?.offsite
    const offsiteGallery = computed(() => props.context === 'gallery' && offsite)
    const kind = computed(() => resolveFileIcon(props.data))
    /** Only bundled SVG markup enters the DOM. Scope gradient IDs to this instance. */
    const markup = computed(() => icons[`./${kind.value}.svg`].replace(/\bfg-/g, `master-file-icon-${id}-`))

    return () => (
      <span
        aria-hidden="true"
        draggable={false}
        data-file-kind={kind.value}
        class={[
          'relative block aspect-square [&>svg]:absolute [&>svg]:inset-0 [&>svg]:size-full',
          props.context === 'gallery' && !offsiteGallery.value && (props.history || kind.value === 'video') && 'gallery-video-icon',
          props.size
            ? sizes[props.size]
            : props.context === 'extract'
              ? 'drop-shadow-md group-data-[view-type=card]:absolute group-data-[view-type=card]:h-3/5 group-data-[view-type=card]:w-3/5 group-data-[view-type=list]:size-12'
              : [
                  props.grab && !offsiteGallery.value && 'cursor-grab',
                  props.fill || offsiteGallery.value ? 'size-full' : 'group-data-[view-type=card]:h-[61%] group-data-[view-type=list]:size-[var(--file-thumbnail-size,3.5rem)]',
                ],
        ]}
        innerHTML={markup.value}
        {...{ onMousedown: props.onMouseDown }}
      />
    )
  },
})
