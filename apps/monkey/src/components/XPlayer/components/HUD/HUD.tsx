import type { HudMessage } from './types'
import { computed, defineComponent, isVNode, ref, toDisplayString, Transition, vShow, watch, withDirectives } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { Icon } from '@/icons'
import { clsx } from '@/utils/clsx'

const styles = clsx({
  popup: 'ui-surface-overlay absolute top-6 left-6 overflow-hidden rounded-3xl',
  wrap: 'flex items-center gap-2 px-4 py-2',
  content: 'flex flex-1 flex-col gap-1 px-1',
  icon: 'size-6',
  title: 'text-sm font-semibold',
  progress: 'progress progress-primary h-1 w-35',
  value: 'text-sm font-semibold text-white/70',
})

export default defineComponent({
  setup() {
    const { hud } = usePlayerContext()
    const showMessage = ref(false)
    const displayMessage = ref<HudMessage | null>(null)
    const message = computed(() => hud?.messages.value[0] || null)
    watch(message, (newMessage) => {
      if (newMessage) {
        displayMessage.value = newMessage
        showMessage.value = true
      }
      else {
        showMessage.value = false
      }
    })
    function onPopupAfterLeave() {
      displayMessage.value = null
    }
    return () => (
      <Transition enterActiveClass="transition-opacity duration-200 ease-[var(--ui-ease-enter)]" leaveActiveClass="transition-opacity duration-200 ease-[var(--ui-ease-exit)]" enterFromClass="opacity-0" leaveToClass="opacity-0" onAfterLeave={onPopupAfterLeave}>
        {displayMessage.value
          ? withDirectives(
              <div class={styles.popup} data-app-player-hud="">
                <div class={styles.wrap}>
                  {displayMessage.value.icon ? <Icon class={[styles.icon, displayMessage.value.iconClass]} name={displayMessage.value.icon} /> : null}
                  <div class={styles.content}>
                    {displayMessage.value.title ? <div class={styles.title}>{isVNode(displayMessage.value.title) ? displayMessage.value.title : toDisplayString(displayMessage.value.title)}</div> : null}
                    {displayMessage.value.progress ? <progress class={styles.progress} value={displayMessage.value.progress.value} {...{ min: displayMessage.value.progress.min }} max={displayMessage.value.progress.max} /> : null}
                    {displayMessage.value.value ? <div class={styles.value}>{isVNode(displayMessage.value.value) ? displayMessage.value.value : toDisplayString(displayMessage.value.value)}</div> : null}
                  </div>
                </div>
              </div>,
              [[vShow, showMessage.value]],
            )
          : null}
      </Transition>
    )
  },
})
