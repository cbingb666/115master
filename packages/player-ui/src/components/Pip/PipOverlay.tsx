import type { ShortcutHandlers } from '@115master/player-features'
import { DEFAULT_SHORTCUT_HANDLERS } from '@115master/player-features'
import { isUnresolvedShortcut, matchAction } from '@115master/shared/shortcuts'
import { useEventListener } from '@vueuse/core'
import { computed, defineComponent, onScopeDispose, shallowRef, Transition, watch } from 'vue'
import { EVENTS } from '../../events'
import { usePipProgress } from '../../hooks/pictureInPicture/usePipProgress'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import ControlBar from '../Controls/ControlBar'
import { playEpisode } from '../Controls/EpisodeButton'
import { togglePlayback } from '../Controls/PlayButton'
import { ProgressTrack } from '../Controls/ProgressTrack'
import SeekHint from '../Controls/SeekHint'

const IDLE_DELAY_MS = 2200
const IMMERSIVE_PROGRESS_MS = 1000
const PLAY_CLICK_DELAY_MS = 300
const COMPACT_WIDTH_PX = 360
const DEFAULT_PIP_WIDTH_PX = 480

const SEEK_ACTIONS = new Set(['fastForward', 'fastBackward', 'highFastForward', 'highFastBackward'])

const PIP_ACTIONS: ShortcutHandlers = {
  togglePlay: DEFAULT_SHORTCUT_HANDLERS.togglePlay,
  fastForward: DEFAULT_SHORTCUT_HANDLERS.fastForward,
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
    const overlayRef = shallowRef<HTMLDivElement | null>(null)
    const controlsRef = shallowRef<HTMLDivElement | null>(null)
    const awake = shallowRef(true)
    const hovering = shallowRef(false)
    const focused = shallowRef(false)
    const immersiveProgress = shallowRef(false)
    const timeline = usePipProgress(wake)
    const visible = computed(() => awake.value || hovering.value || focused.value || timeline.dragging.value || (playerCore.value?.paused ?? true))

    let idleTimer: number | undefined
    let immersiveTimer: number | undefined
    let playTimer: number | undefined

    function wake() {
      awake.value = true
      timerHost.clearTimeout(idleTimer)
      idleTimer = timerHost.setTimeout(() => {
        awake.value = false
      }, IDLE_DELAY_MS)
    }

    function clearImmersiveProgress() {
      timerHost.clearTimeout(immersiveTimer)
      immersiveTimer = undefined
      immersiveProgress.value = false
    }

    function triggerImmersiveProgress() {
      if (visible.value || timeline.dragging.value)
        return
      timerHost.clearTimeout(immersiveTimer)
      immersiveProgress.value = true
      if (!ctx.playbackRate?.fastForward.value) {
        immersiveTimer = timerHost.setTimeout(clearImmersiveProgress, IMMERSIVE_PROGRESS_MS)
      }
    }

    function releaseLongPress() {
      if (!ctx.playbackRate?.fastForward.value)
        return
      ctx.playbackRate.stopLongPressFastForward()
      ctx.seekFeedback?.release()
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
      if (event.defaultPrevented || isUnresolvedShortcut(event))
        return
      const target = event.target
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

      // 沉浸观影态下快进/快退不唤醒整套小窗按钮底栏，改为底边细进度条 + 进度条上方胶囊反馈。
      if (!SEEK_ACTIONS.has(match.actionKey) || visible.value)
        wake()
      else
        triggerImmersiveProgress()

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

    function handleKeyup(event: KeyboardEvent) {
      if (event.defaultPrevented || isUnresolvedShortcut(event))
        return
      const match = matchAction(event, shortcuts.mergedActionKeyBindings.value, PIP_ACTIONS)
      if (!match?.action.keyup)
        return
      void match.action.keyup(ctx, event, match)
    }

    useEventListener(pipWindow, 'keydown', handleShortcut)
    useEventListener(pipWindow, 'keyup', handleKeyup)
    useEventListener(pipWindow, 'blur', releaseLongPress)
    useEventListener(pipWindow, 'resize', () => {
      pipWidth.value = readPipWidth()
    })
    const rootStyle = pipWindow?.document.documentElement.style

    function updateSubtitleOffset() {
      const height = visible.value ? (controlsRef.value?.offsetHeight ?? 0) : 0
      rootStyle?.setProperty('--x-player-pip-controls-offset', `${height}px`)
    }

    ctx.eventMitt?.on(EVENTS.SEEKING, triggerImmersiveProgress)
    watch(visible, shown => shown && clearImmersiveProgress(), { flush: 'sync' })
    watch(() => ctx.seekFeedback?.message.value, (message) => {
      if (message && !message.fading)
        triggerImmersiveProgress()
    }, { flush: 'sync' })
    watch(() => ctx.playbackRate?.fastForward.value, (holding) => {
      if (holding || immersiveProgress.value)
        triggerImmersiveProgress()
    }, { flush: 'sync' })
    watch(playerCore, clearImmersiveProgress, { flush: 'sync' })
    watch([controlsRef, visible, pipWidth], updateSubtitleOffset, { flush: 'post' })
    watch(controlsRef, (element, _, onCleanup) => {
      if (!element || !pipWindow?.ResizeObserver)
        return
      const observer = new pipWindow.ResizeObserver(updateSubtitleOffset)
      observer.observe(element)
      onCleanup(() => observer.disconnect())
    }, { flush: 'post' })
    onScopeDispose(() => {
      ctx.eventMitt?.off(EVENTS.SEEKING, triggerImmersiveProgress)
      if (ctx.playbackRate?.fastForward.value)
        ctx.playbackRate.stopLongPressFastForward()
      ctx.seekFeedback?.clear()
      clearImmersiveProgress()
      timerHost.clearTimeout(idleTimer)
      timerHost.clearTimeout(playTimer)
      rootStyle?.removeProperty('--x-player-pip-controls-offset')
    })
    wake()

    const fadeClass = 'transition-opacity duration-200 ease-[var(--ui-ease-exit)] motion-reduce:transition-none'

    return () => (
      <div
        ref={overlayRef}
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
        <div
          class="ui-z-elevated pointer-events-none absolute inset-x-0 bottom-0 h-1 overflow-hidden"
          aria-hidden="true"
        >
          <Transition
            enterActiveClass="transition-[opacity,translate] duration-180 ease-[var(--ui-ease-enter)] motion-reduce:transition-none"
            leaveActiveClass="transition-[opacity,translate] duration-200 ease-[var(--ui-ease-exit)] motion-reduce:transition-none"
            enterFromClass={ctx.seekFeedback?.message.value ? 'opacity-0' : 'translate-y-1 opacity-0 motion-reduce:translate-y-0'}
            leaveToClass="translate-y-1 opacity-0 motion-reduce:translate-y-0"
            v-slots={{
              default: () => immersiveProgress.value && !visible.value && timeline.canSeek.value && (
                <div
                  data-app-player-pip-immersive-progress=""
                  class="relative flex h-1 items-center"
                >
                  <ProgressTrack layout="immersive" fraction={timeline.fraction.value} pending={true} />
                </div>
              ),
            }}
          />
        </div>
        <SeekHint
          pip={{
            hostRef: overlayRef,
            controlsRef,
            controlsVisible: visible,
            compact,
            timeline,
          }}
        />
      </div>
    )
  },
})
