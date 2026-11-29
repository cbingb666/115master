import type { ShortcutHandlers } from '../Shortcuts/shortcuts.runtime.types'
import { useEventListener } from '@vueuse/core'
import { computed, defineComponent, onScopeDispose, shallowRef, watch } from 'vue'
import { matchAction } from '@/preferences/shortcuts/shortcuts.utils'
import { usePipProgress } from '../../hooks/pictureInPicture/usePipProgress'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import ControlBar from '../Controls/ControlBar'
import { playEpisode } from '../Controls/EpisodeButton'
import { togglePlayback } from '../Controls/PlayButton'
import { DEFAULT_SHORTCUT_HANDLERS } from '../Shortcuts/shortcuts.actions'

const IDLE_DELAY_MS = 2200
const PLAY_CLICK_DELAY_MS = 300
const COMPACT_WIDTH_PX = 360
const DEFAULT_PIP_WIDTH_PX = 480

const PIP_ACTIONS: ShortcutHandlers = {
  togglePlay: DEFAULT_SHORTCUT_HANDLERS.togglePlay,
  fastForward: { ...DEFAULT_SHORTCUT_HANDLERS.fastForward, allowRepeat: false },
  fastBackward: DEFAULT_SHORTCUT_HANDLERS.fastBackward,
  highFastForward: DEFAULT_SHORTCUT_HANDLERS.highFastForward,
  highFastBackward: DEFAULT_SHORTCUT_HANDLERS.highFastBackward,
  volumeUp: DEFAULT_SHORTCUT_HANDLERS.volumeUp,
  volumeDown: DEFAULT_SHORTCUT_HANDLERS.volumeDown,
  toggleMute: DEFAULT_SHORTCUT_HANDLERS.toggleMute,
  playPrevious: DEFAULT_SHORTCUT_HANDLERS.playPrevious,
  playNext: DEFAULT_SHORTCUT_HANDLERS.playNext,
  togglePictureInPicture: DEFAULT_SHORTCUT_HANDLERS.togglePictureInPicture,
}

function containsTarget(container: EventTarget | null, target: EventTarget | null): boolean {
  return container !== null
    && target !== null
    && typeof container === 'object'
    && typeof target === 'object'
    && 'contains' in container
    && typeof container.contains === 'function'
    && 'nodeType' in target
    && container.contains(target as Node)
}

export default defineComponent({
  name: 'PipOverlay',
  setup() {
    const ctx = usePlayerContext()
    const { audio, playerCore, pictureInPicture, shortcuts } = ctx
    const pipWindow = pictureInPicture.overlayHost.value?.ownerDocument.defaultView
    const timerHost = pipWindow ?? window
    const readPipWidth = () => (pipWindow && pipWindow.innerWidth > 0 ? pipWindow.innerWidth : DEFAULT_PIP_WIDTH_PX)
    const pipWidth = shallowRef(readPipWidth())
    const compact = computed(() => pipWidth.value < COMPACT_WIDTH_PX)
    const controlsRef = shallowRef<HTMLDivElement | null>(null)
    const awake = shallowRef(true)
    const hovering = shallowRef(false)
    const focused = shallowRef(false)
    const timeline = usePipProgress(wake)
    const visible = computed(() => awake.value || hovering.value || focused.value || timeline.dragging.value || (playerCore.value?.paused ?? true))

    let idleTimer: number | undefined
    let playTimer: number | undefined

    function wake() {
      awake.value = true
      timerHost.clearTimeout(idleTimer)
      idleTimer = timerHost.setTimeout(() => {
        awake.value = false
      }, IDLE_DELAY_MS)
    }

    function handleClick(event: MouseEvent) {
      if (event.target !== event.currentTarget || event.detail > 1)
        return
      wake()
      timerHost.clearTimeout(playTimer)
      playTimer = timerHost.setTimeout(() => togglePlayback(ctx), PLAY_CLICK_DELAY_MS)
    }

    function handleDoubleClick(event: MouseEvent) {
      if (event.target !== event.currentTarget)
        return
      timerHost.clearTimeout(playTimer)
      void pictureInPicture.close()
    }

    function handleShortcut(event: KeyboardEvent) {
      const target = event.target
      if (event.defaultPrevented || event.isComposing)
        return
      if (target && 'closest' in target && typeof target.closest === 'function') {
        if (target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'))
          return
        if (target.closest('button') && (event.key === ' ' || event.key === 'Enter'))
          return
      }

      const match = matchAction(event, shortcuts.mergedActionKeyBindings.value, PIP_ACTIONS)
      if (!match)
        return
      event.preventDefault()
      if (event.repeat && !match.action.allowRepeat)
        return

      wake()
      switch (match.actionKey) {
        case 'togglePictureInPicture':
          void pictureInPicture.close()
          break
        case 'togglePlay':
          togglePlayback(ctx)
          break
        case 'toggleMute':
          void audio.toggleMute()
          break
        case 'playPrevious':
        case 'playNext':
          playEpisode(ctx, match.actionKey)
          break
        default:
          void match.action.keydown?.(ctx, event, match)
      }
    }

    useEventListener(pipWindow, 'keydown', handleShortcut)
    useEventListener(pipWindow, 'resize', () => {
      pipWidth.value = readPipWidth()
    })
    const rootStyle = pipWindow?.document.documentElement.style

    function updateSubtitleOffset() {
      const height = visible.value ? (controlsRef.value?.offsetHeight ?? 0) : 0
      rootStyle?.setProperty('--x-player-pip-controls-offset', `${height}px`)
    }

    watch([controlsRef, visible, pipWidth], updateSubtitleOffset, { flush: 'post' })
    watch(controlsRef, (element, _, onCleanup) => {
      if (!element || !pipWindow?.ResizeObserver)
        return
      const observer = new pipWindow.ResizeObserver(updateSubtitleOffset)
      observer.observe(element)
      onCleanup(() => observer.disconnect())
    }, { flush: 'post' })
    onScopeDispose(() => {
      timerHost.clearTimeout(idleTimer)
      timerHost.clearTimeout(playTimer)
      rootStyle?.removeProperty('--x-player-pip-controls-offset')
    })
    wake()

    const fadeClass = 'transition-opacity duration-200 ease-[var(--ui-ease-exit)] motion-reduce:transition-none'

    return () => (
      <div
        class="pointer-events-auto relative flex h-full w-full flex-col justify-end text-white select-none"
        onPointermove={wake}
        onFocusin={() => {
          focused.value = true
          wake()
        }}
        onFocusout={(event) => {
          focused.value = containsTarget(event.currentTarget, event.relatedTarget)
        }}
        onClick={handleClick}
        onDblclick={handleDoubleClick}
      >
        <div
          ref={controlsRef}
          data-app-player-pip-controls=""
          data-theme="dark"
          class={[
            fadeClass,
            'bg-transparent bg-linear-to-t from-black/80 via-black/40 to-transparent',
            compact.value ? 'px-1 pt-3 pb-1.5' : 'px-2.5 pt-5 pb-2',
            !visible.value && 'pointer-events-none opacity-0',
          ]}
          onPointerenter={() => { hovering.value = true }}
          onPointerleave={() => { hovering.value = false }}
        >
          <ControlBar pip={{ compact: compact.value, timeline }} />
        </div>
      </div>
    )
  },
})
