import type { PropType, SlotsType, VNodeChild } from 'vue'
import { Pill } from '@115master/ui'
import { computed, defineComponent, shallowRef } from 'vue'

export const PLAYER_CONTROL_PANEL_GAP = 8

/** 判断焦点是否由键盘导航触发，避免鼠标点击按钮后卡片/胶囊滞留或拦截空格快捷键。 */
export function isKeyboardFocusTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement))
    return false
  try {
    return target.matches(':focus-visible')
  }
  catch {
    return true
  }
}

/** 阻止键盘聚焦按钮上的 Enter / Space 冒泡到播放器全局快捷键监听，鼠标点击残留焦点时放行 Space。 */
export function stopControlActivationShortcut(event: KeyboardEvent) {
  if (event.key === 'Enter') {
    event.stopPropagation()
    return
  }
  if (event.key === ' ' && isKeyboardFocusTarget(event.currentTarget))
    event.stopPropagation()
}

export const STOP_CONTROL_ACTIVATION_KEYS = {
  onKeydown: stopControlActivationShortcut,
  onKeyup: stopControlActivationShortcut,
} as const

const PlayerControlSurface = defineComponent({
  name: 'PlayerControlSurface',

  props: {
    size: { type: String as PropType<'sm' | 'md'>, default: 'md' },
    toolbar: Boolean,
  },

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(props, { slots }) {
    return () => (
      <Pill
        as="div"
        variant={props.toolbar ? 'floating' : 'plain'}
        size={props.size}
        class={[
          'x-player-control-surface relative h-auto gap-0',
          props.size === 'sm' ? 'x-player-control-surface-sm min-h-8' : 'min-h-11',
          props.toolbar ? 'x-player-toolbar' : 'ui-surface-panel px-0',
        ]}
      >
        {slots.default?.()}
      </Pill>
    )
  },
})

export function usePlayerControlSurfaceAnchor() {
  const surface = shallowRef<InstanceType<typeof PlayerControlSurface>>()
  const anchor = computed(() => {
    const element: unknown = surface.value?.$el
    return element instanceof HTMLElement ? element : undefined
  })

  return { surface, anchor }
}

export default PlayerControlSurface
