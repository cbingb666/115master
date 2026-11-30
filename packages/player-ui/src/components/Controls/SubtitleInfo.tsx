import { FileName } from '@115master/ui'
import { computed, defineComponent, Transition } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import { I, Icon } from '../../icons'

export default defineComponent({
  name: 'SubtitleInfo',

  setup() {
    const { subtitles, controls } = usePlayerContext()

    /** 当前字幕 */
    const currentSubtitle = computed(() => {
      if (!subtitles.current.value) {
        return null
      }
      if (!controls.visible.value) {
        return null
      }
      return subtitles.current.value
    })

    return () => {
      const subtitle = currentSubtitle.value
      return (
        <Transition
          enterActiveClass="transition-[opacity,translate] duration-200 ease-[var(--ui-ease-enter)] motion-reduce:transition-none"
          leaveActiveClass="transition-[opacity,translate] duration-200 ease-[var(--ui-ease-exit)] motion-reduce:transition-none"
          enterFromClass="opacity-0 motion-safe:-translate-y-1"
          leaveToClass="opacity-0 motion-safe:-translate-y-1"
          v-slots={{
            default: () => (
              (subtitle && (
                <div
                  role="group"
                  aria-label="当前字幕"
                  class="col-span-full grid min-w-0 grid-cols-[var(--x-player-header-columns,1.25rem_minmax(0,1fr))] items-start gap-x-2 text-[13px] leading-5"
                >
                  <button
                    type="button"
                    class="group col-span-full grid min-w-0 cursor-pointer grid-cols-subgrid items-start gap-x-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-current"
                    aria-label={`查看字幕：${subtitle.label}`}
                    title="查看字幕内容"
                    aria-expanded={subtitles.panelOpen.value && subtitles.previewed.value?.id === subtitle.id}
                    onClick={() => subtitles.openPreview(subtitle)}
                  >
                    <Icon
                      name={I.SUBTITLES}
                      size="sm"
                      class="mt-0.5 justify-self-start"
                      {...{ role: 'img' }}
                      aria-label="字幕"
                      aria-hidden="false"
                    />
                    <FileName class="min-w-0 font-normal text-inherit group-hover:underline group-focus-visible:underline" name={subtitle.label} />
                  </button>
                </div>
              ))
            ),
          }}
        />
      )
    }
  },
})
