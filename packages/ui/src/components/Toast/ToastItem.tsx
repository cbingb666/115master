import type { PropType, VNodeChild } from 'vue'
import type { ToastContent, ToastEntry, ToastType } from './types'
import { computed, defineComponent, h, isVNode, ref } from 'vue'

function isKeyboardFocusTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement))
    return false
  try {
    return target.matches(':focus-visible')
  }
  catch {
    return true
  }
}

function stopActivationKey(event: KeyboardEvent): void {
  if (event.key === 'Enter') {
    event.stopPropagation()
    return
  }
  if (event.key === ' ' && isKeyboardFocusTarget(event.currentTarget))
    event.stopPropagation()
}

function renderSemanticIcon(type: ToastType): VNodeChild {
  switch (type) {
    case 'success':
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 2a10 10 0 1 0 10 10A10.01 10.01 0 0 0 12 2Zm4.71 7.71-5.25 5.25a1 1 0 0 1-1.42 0l-2.75-2.75a1 1 0 1 1 1.42-1.42l2.04 2.05 4.54-4.55a1 1 0 1 1 1.42 1.42Z" />
        </svg>
      )
    case 'info':
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 2a10 10 0 1 0 10 10A10.01 10.01 0 0 0 12 2Zm1 15a1 1 0 0 1-2 0v-5a1 1 0 0 1 2 0Zm-1-7.75a1.25 1.25 0 1 1 1.25-1.25A1.25 1.25 0 0 1 12 9.25Z" />
        </svg>
      )
    case 'warning':
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M21.73 18 13.73 4a2 2 0 0 0-3.46 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3ZM13 18h-2v-2h2Zm0-4h-2V9h2Z" />
        </svg>
      )
    case 'error':
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 2a10 10 0 1 0 10 10A10.01 10.01 0 0 0 12 2Zm1 15h-2v-2h2Zm0-4h-2V7h2Z" />
        </svg>
      )
    case 'loading':
      return <span class="ui-toast__spinner" aria-hidden="true" />
    default: {
      const _exhaustive: never = type
      return _exhaustive
    }
  }
}

function renderContent(content: ToastContent | undefined): VNodeChild {
  if (content === undefined || content === null)
    return null
  if (typeof content === 'string')
    return content
  if (isVNode(content))
    return content
  if (typeof content === 'function') {
    const fn = content as (...args: unknown[]) => VNodeChild
    if (!('prototype' in fn && fn.prototype && 'render' in fn.prototype))
      return fn()
  }
  return h(content)
}

export const ToastItem = defineComponent({
  name: 'ToastItem',

  props: {
    isolated: Boolean,
    entry: {
      type: Object as PropType<ToastEntry>,
      required: true,
    },
    index: {
      type: Number,
      required: true,
    },
    paused: {
      type: Boolean,
      default: false,
    },
    collapsed: {
      type: Boolean,
      default: false,
    },
    pip: {
      type: Boolean,
      default: false,
    },
    pipCompact: {
      type: Boolean,
      default: false,
    },
    stopActivationKeys: {
      type: Boolean,
      default: false,
    },
  },

  emits: {
    dismiss: (_id: string) => true,
    action: (_id: string) => true,
    expand: () => true,
    dragChange: (_dragging: boolean) => true,
  },

  setup(props, { emit }) {
    const dragOffsetY = ref(0)
    const dragging = ref(false)
    let pointerId: number | null = null
    let startY = 0
    let startTime = 0

    const primaryText = computed(() => {
      const { title, content } = props.entry
      if (title)
        return title
      if (typeof content === 'string')
        return content
      return ''
    })

    const hasSecondary = computed(() => {
      if (props.pip)
        return false
      const { title, content, description } = props.entry
      return Boolean(description || (title && content !== undefined && content !== ''))
    })

    const isMultiline = computed(() => {
      if (props.pip)
        return false
      if (hasSecondary.value)
        return true
      const { title, content } = props.entry
      if (!title && content !== undefined && typeof content !== 'string')
        return true
      const text = primaryText.value
      return text.includes('\n') || text.length > 26
    })

    const showClose = computed(() => {
      if (props.pipCompact)
        return false
      if (props.entry.compact && !props.entry.closable)
        return false
      return props.entry.closable
    })

    const clickThrough = computed(() => props.entry.compact && !showClose.value && !props.entry.action)

    function handlePointerDown(event: PointerEvent) {
      if (props.collapsed && props.index > 0)
        return
      if (event.button !== 0 && event.pointerType === 'mouse')
        return
      const target = event.target
      if (target instanceof Element && target.closest('button, a, input, [role="button"]'))
        return
      pointerId = event.pointerId
      startY = event.clientY
      startTime = performance.now()
      dragging.value = true
      dragOffsetY.value = 0
      emit('dragChange', true)
      if (event.currentTarget instanceof HTMLElement && typeof event.currentTarget.setPointerCapture === 'function') {
        try {
          event.currentTarget.setPointerCapture(event.pointerId)
        }
        catch {}
      }
    }

    function handlePointerMove(event: PointerEvent) {
      if (!dragging.value || event.pointerId !== pointerId)
        return
      const dy = event.clientY - startY
      dragOffsetY.value = dy < 0 ? Math.max(-72, dy) : Math.min(14, dy * 0.22)
    }

    function finishPointer(event: PointerEvent, cancelled: boolean) {
      if (!dragging.value || event.pointerId !== pointerId)
        return
      const dy = dragOffsetY.value
      const dt = Math.max(1, performance.now() - startTime)
      const velocity = dy / dt
      pointerId = null
      dragging.value = false
      dragOffsetY.value = 0
      emit('dragChange', false)
      if (!cancelled && (dy <= -28 || (dy <= -14 && velocity < -0.35)))
        emit('dismiss', props.entry.id)
    }

    function handleCardClick() {
      if (props.collapsed && !props.pip)
        emit('expand')
    }

    function handleButtonKey(event: KeyboardEvent) {
      if (props.stopActivationKeys)
        stopActivationKey(event)
    }

    function handleCardKeydown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        emit('dismiss', props.entry.id)
      }
    }

    return () => {
      const entry = props.entry
      const isBumped = entry.bumpedAt > 0
      const isMorphed = entry.morphedAt > 0
      const isLeaving = entry.phase === 'leaving'
      const progressRatio = entry.duration > 0
        ? Math.max(0, Math.min(1, entry.remaining / entry.duration))
        : 0
      const keyHandlers = props.stopActivationKeys
        ? { onKeydown: handleButtonKey, onKeyup: handleButtonKey }
        : {}

      const secondaryNode = entry.title && entry.content !== undefined && entry.content !== ''
        ? renderContent(entry.content)
        : entry.description

      const inlineStyle = dragging.value && dragOffsetY.value !== 0
        ? {
            transform: `translateY(${dragOffsetY.value.toFixed(1)}px)`,
            opacity: String(Math.max(0.35, 1 + dragOffsetY.value / 72)),
            transition: 'none',
          }
        : undefined

      return (
        <div
          class={[
            'ui-toast',
            isMultiline.value && 'ui-toast--multiline',
            props.pip && 'ui-toast--pip',
            props.pipCompact && 'ui-toast--pip-compact',
            isLeaving && 'ui-toast--leaving',
            clickThrough.value && 'pointer-events-none',
            entry.className,
          ]}
          style={inlineStyle}
          data-ui-toast=""
          data-ui-toast-id={entry.id}
          data-ui-toast-type={entry.type}
          data-ui-toast-index={String(props.index)}
          data-ui-toast-phase={entry.phase}
          data-ui-toast-count={String(entry.count)}
          data-ui-toast-multiline={isMultiline.value ? 'true' : 'false'}
          aria-label={props.isolated && typeof entry.content === 'string' ? entry.content : undefined}
          role={entry.type === 'error' ? 'alert' : 'status'}
          onClick={handleCardClick}
          onKeydown={handleCardKeydown}
          onPointerdown={handlePointerDown}
          onPointermove={handlePointerMove}
          onPointerup={event => finishPointer(event, false)}
          onPointercancel={event => finishPointer(event, true)}
        >
          <span
            key={isMorphed ? `icon-${entry.type}-${entry.morphedAt}` : `icon-${entry.type}`}
            class={['ui-toast__icon', isMorphed && 'ui-toast__icon--morphed']}
            aria-hidden="true"
            data-ui-toast-icon={entry.type}
          >
            {renderSemanticIcon(entry.type)}
          </span>

          <div class="ui-toast__body" inert={props.isolated}>
            <div class={['ui-toast__title', !hasSecondary.value && 'ui-toast__title--single']}>
              <span class="ui-toast__title-text">
                {entry.title
                  ? entry.title
                  : renderContent(entry.content)}
              </span>
              {entry.count > 1 && (
                <span
                  key={isBumped ? `count-${entry.count}-${entry.bumpedAt}` : `count-${entry.count}`}
                  class={['ui-toast__count ui-font-time', isBumped && 'ui-toast__count--bumped']}
                  data-ui-toast-badge=""
                >
                  ×
                  {entry.count}
                </span>
              )}
            </div>

            {hasSecondary.value && (
              <div class="ui-toast__desc">
                {secondaryNode}
                {entry.title && entry.content !== undefined && entry.content !== '' && entry.description && (
                  <div class="mt-0.5">{entry.description}</div>
                )}
              </div>
            )}
          </div>

          {entry.action && (
            <button
              type="button"
              class="ui-toast__action"
              disabled={entry.actionPending}
              aria-busy={entry.actionPending || undefined}
              data-ui-toast-action=""
              {...keyHandlers}
              onClick={(event: MouseEvent) => {
                event.stopPropagation()
                emit('action', entry.id)
              }}
            >
              {entry.action.label}
            </button>
          )}

          {showClose.value && (
            <button
              type="button"
              class="ui-toast__close"
              aria-label="关闭通知"
              data-ui-toast-close=""
              {...keyHandlers}
              onClick={(event: MouseEvent) => {
                event.stopPropagation()
                emit('dismiss', entry.id)
              }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          )}

          {entry.duration > 0 && !props.pip && (
            <div class="ui-toast__progress" aria-hidden="true">
              <i
                key={`${entry.id}-${entry.timerGeneration}`}
                class="ui-toast__progress-bar"
                style={{
                  '--ui-toast-progress-from': progressRatio.toFixed(4),
                  'animationDuration': `${Math.max(1, entry.remaining)}ms`,
                  'animationPlayState': props.paused || entry.actionPending ? 'paused' : 'running',
                }}
              />
            </div>
          )}
        </div>
      )
    }
  },
})
