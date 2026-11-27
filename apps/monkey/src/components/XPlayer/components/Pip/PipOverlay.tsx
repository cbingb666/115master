import { Button } from '@115master/ui'
import { format } from '@115master/utils'
import { useEventListener } from '@vueuse/core'
import { computed, defineComponent, onScopeDispose, shallowRef, watch } from 'vue'
import { I, Icon } from '@/icons'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import VolumeIcon from '../Controls/VolumeIcon'
import PlayIcon from '../PlayIcon'
import { DEFAULT_ACTION_MAP } from '../Shortcuts/shortcuts.actions'
import { matchAction } from '../Shortcuts/shortcuts.utils'

const IDLE_DELAY_MS = 2200
const PLAY_CLICK_DELAY_MS = 300

const PIP_ACTIONS = {
  togglePlay: DEFAULT_ACTION_MAP.togglePlay,
  fastForward: { ...DEFAULT_ACTION_MAP.fastForward, allowRepeat: false },
  fastBackward: DEFAULT_ACTION_MAP.fastBackward,
  highFastForward: DEFAULT_ACTION_MAP.highFastForward,
  highFastBackward: DEFAULT_ACTION_MAP.highFastBackward,
  volumeUp: DEFAULT_ACTION_MAP.volumeUp,
  volumeDown: DEFAULT_ACTION_MAP.volumeDown,
  toggleMute: DEFAULT_ACTION_MAP.toggleMute,
  playPrevious: DEFAULT_ACTION_MAP.playPrevious,
  playNext: DEFAULT_ACTION_MAP.playNext,
  togglePictureInPicture: DEFAULT_ACTION_MAP.togglePictureInPicture,
}

function isSliderElement(target: EventTarget | null): target is HTMLElement {
  return target !== null
    && typeof target === 'object'
    && 'getBoundingClientRect' in target
    && 'setPointerCapture' in target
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
    const { playerCore, pictureInPicture, rootEmit, rootProps, shortcuts } = ctx
    const logger = ctx.logger.sub('PipOverlay')
    const pipWindow = pictureInPicture.overlayHost.value?.ownerDocument.defaultView
    const timerHost = pipWindow ?? window
    const awake = shallowRef(true)
    const hovering = shallowRef(false)
    const focused = shallowRef(false)
    const restoring = shallowRef(false)
    const drag = shallowRef<{ pointerId: number, progress: number } | null>(null)
    const paused = computed(() => playerCore.value?.paused ?? true)
    const visible = computed(() => awake.value || hovering.value || focused.value || !!drag.value || paused.value)
    const duration = computed(() => {
      const seconds = playerCore.value?.duration ?? 0
      return Number.isFinite(seconds) && seconds > 0 ? seconds : 0
    })
    const canSeek = computed(() => !!playerCore.value?.canplay && duration.value > 0)
    const progress = computed(() => drag.value?.progress ?? (duration.value ? clampProgress((playerCore.value?.currentTime ?? 0) / duration.value) : 0))
    const time = computed(() => format.durationFromSeconds(drag.value ? drag.value.progress * duration.value : playerCore.value?.currentTime))
    const volumeLabel = computed(() => playerCore.value?.isSuspended ? '恢复音频' : playerCore.value?.muted ? '取消静音' : '静音')

    let idleTimer: number | undefined
    let playTimer: number | undefined

    function wake() {
      awake.value = true
      timerHost.clearTimeout(idleTimer)
      idleTimer = timerHost.setTimeout(() => {
        awake.value = false
      }, IDLE_DELAY_MS)
    }

    function togglePlay() {
      void playerCore.value?.togglePlay().catch(error => logger.error('画中画切换播放失败', error))
    }

    function handleClick(event: MouseEvent) {
      if (event.target !== event.currentTarget || event.detail > 1)
        return
      wake()
      timerHost.clearTimeout(playTimer)
      playTimer = timerHost.setTimeout(togglePlay, PLAY_CLICK_DELAY_MS)
    }

    function handleDoubleClick(event: MouseEvent) {
      if (event.target !== event.currentTarget)
        return
      timerHost.clearTimeout(playTimer)
      void pictureInPicture.close()
    }

    function clampProgress(value: number) {
      return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0
    }

    function progressAt(slider: HTMLElement, clientX: number) {
      const box = slider.getBoundingClientRect()
      return box.width > 0 ? clampProgress((clientX - box.left) / box.width) : progress.value
    }

    function seek(seconds: number) {
      if (!canSeek.value)
        return
      const target = Math.min(duration.value, Math.max(0, seconds))
      void playerCore.value?.seek(target).catch(error => logger.error('画中画跳转失败', error))
    }

    function handlePointerDown(event: PointerEvent) {
      const slider = event.currentTarget
      if (!canSeek.value || drag.value || event.button !== 0 || !isSliderElement(slider))
        return
      slider.setPointerCapture(event.pointerId)
      drag.value = { pointerId: event.pointerId, progress: progressAt(slider, event.clientX) }
    }

    function handlePointerMove(event: PointerEvent) {
      const slider = event.currentTarget
      if (drag.value?.pointerId === event.pointerId && isSliderElement(slider))
        drag.value = { pointerId: event.pointerId, progress: progressAt(slider, event.clientX) }
    }

    function handlePointerUp(event: PointerEvent) {
      const slider = event.currentTarget
      if (drag.value?.pointerId !== event.pointerId || !isSliderElement(slider))
        return
      const target = progressAt(slider, event.clientX) * duration.value
      drag.value = null
      seek(target)
      wake()
    }

    function cancelDrag(event: PointerEvent) {
      if (drag.value?.pointerId === event.pointerId)
        drag.value = null
    }

    function handleSliderKey(event: KeyboardEvent) {
      const current = playerCore.value?.currentTime ?? 0
      const targets: Record<string, number> = {
        ArrowLeft: current - 5,
        ArrowDown: current - 5,
        ArrowRight: current + 5,
        ArrowUp: current + 5,
        Home: 0,
        End: duration.value,
      }
      if (!Object.prototype.hasOwnProperty.call(targets, event.key))
        return
      event.preventDefault()
      event.stopPropagation()
      seek(targets[event.key])
    }

    async function toggleMute() {
      if (restoring.value)
        return
      restoring.value = !!playerCore.value?.isSuspended
      try {
        const core = playerCore.value
        if (core?.isSuspended)
          await core.resumeSuspended()
        else
          core?.toggleMute()
      }
      catch (error) {
        logger.error('画中画切换音频失败', error)
      }
      finally {
        restoring.value = false
      }
    }

    function playEpisode(action: 'playPrevious' | 'playNext') {
      if (action === 'playPrevious' && rootProps.hasPrevious)
        rootEmit('playPrevious', ctx)
      else if (action === 'playNext' && rootProps.hasNext)
        rootEmit('playNext', ctx)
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
          togglePlay()
          break
        case 'toggleMute':
          void toggleMute()
          break
        case 'playPrevious':
        case 'playNext':
          playEpisode(match.actionKey)
          break
        default:
          void match.action.keydown?.(ctx, event, match)
      }
    }

    useEventListener(pipWindow, 'keydown', handleShortcut)
    watch(playerCore, () => {
      drag.value = null
    })
    onScopeDispose(() => {
      timerHost.clearTimeout(idleTimer)
      timerHost.clearTimeout(playTimer)
    })
    wake()

    const fadeClass = 'transition-opacity duration-200 ease-[var(--ui-ease-exit)] motion-reduce:transition-none'
    const returnLabel = '返回主窗口'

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
          data-theme="dark"
          class={[fadeClass, 'bg-transparent bg-linear-to-t from-black/90 to-black/40 px-2 pt-1 pb-2', !visible.value && 'pointer-events-none opacity-0']}
          onPointerenter={() => { hovering.value = true }}
          onPointerleave={() => { hovering.value = false }}
        >
          <div
            class={['rounded-field relative flex h-4 touch-none items-center outline-offset-2 focus-visible:outline-2 focus-visible:outline-white', canSeek.value && 'cursor-pointer']}
            role="slider"
            tabindex={canSeek.value ? 0 : -1}
            aria-label="播放进度"
            aria-disabled={!canSeek.value}
            aria-valuemin={0}
            aria-valuemax={duration.value}
            aria-valuenow={Math.round(progress.value * duration.value)}
            aria-valuetext={time.value}
            onPointerdown={handlePointerDown}
            onPointermove={handlePointerMove}
            onPointerup={handlePointerUp}
            onPointercancel={cancelDrag}
            onLostpointercapture={cancelDrag}
            onKeydown={handleSliderKey}
          >
            <div class="pointer-events-none h-1 w-full overflow-hidden rounded-full bg-white/35">
              <div class="h-full rounded-full bg-white" style={{ width: `${progress.value * 100}%` }} />
            </div>
          </div>
          <div class="flex min-w-0 items-center gap-1 whitespace-nowrap">
            <Button variant="ghost" size="xs" shape="circle" aria-label="上一集" disabled={!rootProps.hasPrevious} onClick={() => playEpisode('playPrevious')}>
              <Icon name={I.PREV} class="size-4" />
            </Button>
            <Button variant="ghost" size="xs" shape="circle" aria-label={paused.value ? '播放' : '暂停'} disabled={!playerCore.value} onClick={togglePlay}>
              <PlayIcon paused={paused.value} class="size-5" />
            </Button>
            <Button variant="ghost" size="xs" shape="circle" aria-label="下一集" disabled={!rootProps.hasNext} onClick={() => playEpisode('playNext')}>
              <Icon name={I.NEXT} class="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="xs"
              shape="circle"
              aria-label={volumeLabel.value}
              aria-busy={restoring.value || undefined}
              disabled={!playerCore.value?.canplay && !playerCore.value?.isSuspended}
              onClick={toggleMute}
            >
              <VolumeIcon class="size-4" volume={playerCore.value?.volume ?? 0} muted={!!playerCore.value?.muted || !!playerCore.value?.isSuspended} />
            </Button>
            <span class="ml-1 flex-1 text-xs tabular-nums">
              {time.value}
              {' / '}
              {format.durationFromSeconds(duration.value)}
            </span>
            <Button variant="ghost" size="xs" shape="circle" title={returnLabel} aria-label={returnLabel} onClick={pictureInPicture.close}>
              <Icon name={I.PIP_EXIT} class="size-4" />
            </Button>
          </div>
        </div>
      </div>
    )
  },
})
