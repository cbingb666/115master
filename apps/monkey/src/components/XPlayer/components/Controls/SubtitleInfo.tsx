import { computed, defineComponent, Transition } from 'vue'
import FileName from '@/components/FileName'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { I, Icon } from '@/icons'
import { clsx } from '@/utils/clsx'

export default defineComponent({
  name: 'SubtitleInfo',

  setup() {
    const { subtitles, controls } = usePlayerContext()

    const styles = clsx({
      root: [
        'col-span-full grid min-w-0 grid-cols-[var(--x-player-header-columns,1.25rem_minmax(0,1fr))] items-start gap-x-2',
        'text-[13px] leading-5',
      ],
      button: 'group col-span-full grid min-w-0 cursor-pointer grid-cols-subgrid items-start gap-x-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-white',
      icon: 'ui-text-muted mt-0.5 justify-self-start',
      label: 'min-w-0 font-normal text-white group-hover:underline group-focus-visible:underline',
    })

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
          enterActiveClass="transition-all duration-200 ease-[var(--ui-ease-enter)]"
          leaveActiveClass="transition-all duration-200 ease-[var(--ui-ease-exit)]"
          enterFromClass="opacity-0 -translate-y-1"
          enterToClass="opacity-100 translate-y-0"
          leaveFromClass="opacity-100 translate-y-0"
          leaveToClass="opacity-0 -translate-y-1"
          v-slots={{
            default: () => (
              (subtitle && (
                <div
                  role="group"
                  aria-label="当前字幕"
                  class={[styles.root]}
                >
                  <button
                    type="button"
                    class={styles.button}
                    aria-label={`查看字幕：${subtitle.label}`}
                    title="查看字幕内容"
                    aria-expanded={subtitles.panelOpen.value && subtitles.previewed.value?.id === subtitle.id}
                    onClick={() => subtitles.openPreview(subtitle)}
                  >
                    <Icon
                      name={I.SUBTITLES}
                      size="sm"
                      class={styles.icon}
                      {...{ role: 'img' }}
                      aria-label="字幕"
                      aria-hidden="false"
                    />
                    <FileName class={styles.label} name={subtitle.label} />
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
