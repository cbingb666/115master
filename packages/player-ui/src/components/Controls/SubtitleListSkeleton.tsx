import { Skeleton } from '@115master/ui'
import { defineComponent } from 'vue'

const SUBTITLE_SKELETON_ROWS = [
  ['w-4/5', 'w-16'],
  ['w-2/3', 'w-20'],
  ['w-3/4', 'w-14'],
  ['w-3/5', 'w-16'],
  ['w-5/6', 'w-16'],
] as const

export default defineComponent({
  name: 'SubtitleListSkeleton',

  props: {
    label: { type: String, required: true },
    rows: { type: Number, default: SUBTITLE_SKELETON_ROWS.length },
    offset: { type: Number, default: 0 },
  },

  setup(props) {
    return () => (
      <div role="status" class="-mx-4">
        <span class="sr-only">{props.label}</span>
        <div aria-hidden="true">
          {Array.from({ length: props.rows }, (_, index) => {
            const [titleWidth, sourceWidth] = SUBTITLE_SKELETON_ROWS[(props.offset + index) % SUBTITLE_SKELETON_ROWS.length]
            return (
              <div
                key={index}
                class={[
                  'flex h-17 min-w-0 items-start gap-2 px-4 py-3',
                  (props.offset + index) % 2 === 1 && 'bg-base-content/[0.03]',
                ]}
              >
                <div class="flex min-w-0 flex-1 flex-col gap-1">
                  <div class="flex h-5 items-center">
                    <Skeleton shape="line" class={['h-3.5', titleWidth]} />
                  </div>
                  <div class="flex items-center gap-1">
                    <Skeleton shape="line" class="h-4 w-10 shrink-0" />
                    <Skeleton shape="line" class={['h-4', sourceWidth]} />
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    )
  },
})
