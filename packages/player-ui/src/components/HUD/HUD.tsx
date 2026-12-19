import type { HudMessage } from './types'
import { FloatingDock } from '@115master/ui'
import { cloneVNode, defineComponent, isVNode, toDisplayString } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import { Icon } from '../../icons'

function renderMessage(message: HudMessage) {
  const title = isVNode(message.title) ? message.title : toDisplayString(message.title)
  const value = isVNode(message.value) ? message.value : toDisplayString(message.value)
  const { icon, progress } = message
  const iconClass = ['size-4.5 shrink-0', message.iconClass]
  const { min = 0, max = 100, value: current = min } = progress ?? {}
  const percentage = max > min ? Math.min(100, Math.max(0, (current - min) * 100 / (max - min))) : 0

  return (
    <div class="flex h-10 max-w-[calc(100cqi-2px)] items-center gap-2 px-4 text-sm leading-none font-semibold whitespace-nowrap text-white">
      {isVNode(icon) ? cloneVNode(icon, { class: iconClass }) : icon && <Icon class={iconClass} name={icon} />}
      {title && <span class="min-w-0 shrink truncate">{title}</span>}
      {progress
        ? (
            <div
              class="h-1 w-22 min-w-6 shrink-[999] overflow-hidden rounded-full bg-white/16"
              data-app-player-hud-progress=""
              data-progress={percentage}
            >
              <div
                class="bg-primary h-full transition-[width] duration-150 ease-[var(--ui-ease-settle)] motion-reduce:transition-none"
                style={{ width: `${percentage}%` }}
              />
            </div>
          )
        : title && value && <span class="h-3 w-px shrink-0 bg-white/16" aria-hidden="true" />}
      {value && (
        <span class={progress ? 'min-w-[2.4em] shrink-0 text-right text-white/65 tabular-nums' : 'shrink-0 tabular-nums'}>
          {value}
        </span>
      )}
    </div>
  )
}

function renderAnnouncement(message: HudMessage) {
  const title = isVNode(message.title) ? message.title : toDisplayString(message.title)
  const value = isVNode(message.value) ? message.value : toDisplayString(message.value)

  return (
    <>
      {title}
      {title && value ? ' ' : null}
      {value}
    </>
  )
}

export default defineComponent({
  setup() {
    const { hud, capture, controls } = usePlayerContext()

    return () => {
      const message = hud?.messages.value[0]
      const topStackOffset = (capture?.hasActiveDock.value ? 48 : 0)
        + (capture?.clipModeActive.value ? Math.ceil(controls?.clipToolbarHeight?.value || 48) + 8 : 0)
      const dockOffset = topStackOffset > 0 ? ` + ${topStackOffset}px` : ''

      return (
        <>
          <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">
            {message && renderAnnouncement(message)}
          </span>
          <div
            class="ui-z-elevated [container-type:inline-size] pointer-events-none absolute inset-x-4 top-4 flex justify-center transition-transform duration-200 ease-[var(--ui-ease-move)] motion-reduce:transition-none"
            style={{ transform: `translateY(calc(max(0px, calc(var(--x-player-safe-area-top, 0px) - 0.75rem))${dockOffset}))` }}
            aria-hidden="true"
          >
            <FloatingDock
              contentKey={message?.key ?? null}
              variant="overlay"
              interactive={false}
              class="max-w-full"
              data-app-player-hud=""
            >
              {message && renderMessage(message)}
            </FloatingDock>
          </div>
        </>
      )
    }
  },
})
