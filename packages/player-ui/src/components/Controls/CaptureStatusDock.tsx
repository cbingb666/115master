import { formatByteSize } from '@115master/player-features'
import { Button, FloatingDock } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import { I, Icon } from '../../icons'
import { isKeyboardFocusTarget, STOP_CONTROL_ACTIVATION_KEYS } from './PlayerControlSurface'

export default defineComponent({
  name: 'CaptureStatusDock',

  setup() {
    const { capture, shortcuts } = usePlayerContext()

    const stopShortcutTip = computed(() => {
      const tip = shortcuts.getShortcutsTip('captureQuickGif')
      return tip ? `停止 (${tip})` : '停止录制'
    })

    const contentKey = computed<string | null>(() => {
      const state = capture.task.value
      return state.kind === 'idle' ? null : state.kind
    })

    function renderBody() {
      const state = capture.task.value
      if (state.kind === 'idle')
        return null

      if (state.kind === 'recording-gif') {
        const elapsedSec = (state.elapsedMs / 1000).toFixed(1)
        const maxSec = Math.round(state.maxDurationMs / 1000)
        const progressRatio = Math.min(1, Math.max(0, state.elapsedMs / state.maxDurationMs))
        const pulseDim = Math.floor(state.elapsedMs / 500) % 2 === 1
        return (
          <div
            data-app-capture-dock="recording-gif"
            class="flex h-10 max-w-[calc(100cqi-2px)] items-center gap-2.5 px-3.5 text-xs font-semibold whitespace-nowrap text-white"
          >
            <span
              class="bg-error size-2 shrink-0 rounded-full shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-error)_28%,transparent)]"
              style={{ opacity: pulseDim ? 0.45 : 1 }}
              aria-hidden="true"
            />
            <span class="shrink-0">录制 GIF</span>
            <span class="ui-font-time shrink-0 text-white/85">
              {elapsedSec}
              s /
              {' '}
              {maxSec}
              s
            </span>
            <div class="h-1 w-16 shrink-[999] overflow-hidden rounded-full bg-white/16">
              <div
                class="bg-error h-full w-full origin-left rounded-full"
                style={{ transform: `scaleX(${progressRatio})` }}
              />
            </div>
            <Button
              size="xs"
              variant="solid"
              color="error"
              class="h-6 rounded-full px-2.5 text-xs font-semibold"
              title={stopShortcutTip.value}
              aria-label="停止录制 GIF"
              onClick={() => void capture.stopQuickGif('manual')}
              {...STOP_CONTROL_ACTIVATION_KEYS}
            >
              停止
            </Button>
            <Button
              size="xs"
              variant="ghost"
              shape="circle"
              class="size-6 min-h-0 min-w-0 text-white/70 hover:text-white"
              title="取消录制"
              aria-label="取消录制"
              onClick={capture.cancelActiveTask}
              {...STOP_CONTROL_ACTIVATION_KEYS}
            >
              <Icon name={I.CLOSE} size="sm" aria-hidden="true" />
            </Button>
          </div>
        )
      }

      if (state.kind === 'encoding-gif' || state.kind === 'exporting-clip') {
        const progressRatio = Math.min(1, Math.max(0, state.progress / 100))
        return (
          <div
            data-app-capture-dock={state.kind}
            class="flex h-10 max-w-[calc(100cqi-2px)] items-center gap-2.5 px-3.5 text-xs font-semibold whitespace-nowrap text-white"
          >
            <span
              class="border-t-primary size-3.5 shrink-0 animate-spin rounded-full border-2 border-white/25 motion-reduce:animate-none"
              aria-hidden="true"
            />
            <span class="ui-font-time min-w-0 shrink truncate">{state.message}</span>
            <div class="h-1 w-16 shrink-[999] overflow-hidden rounded-full bg-white/16">
              <div
                class="bg-primary h-full w-full origin-left rounded-full transition-transform duration-150 ease-[var(--ui-ease-settle)] motion-reduce:transition-none"
                style={{ transform: `scaleX(${progressRatio})` }}
              />
            </div>
            <Button
              size="xs"
              variant="ghost"
              class="h-6 rounded-full px-2 text-xs text-white/75 hover:text-white"
              aria-label="取消导出"
              onClick={capture.cancelActiveTask}
              {...STOP_CONTROL_ACTIVATION_KEYS}
            >
              取消
            </Button>
          </div>
        )
      }

      return (
        <div
          data-app-capture-dock="clip-done"
          class="flex h-10 max-w-[calc(100cqi-2px)] items-center gap-2.5 px-3.5 text-xs font-semibold whitespace-nowrap text-white"
          onMouseenter={capture.pauseClipDoneAutoDismiss}
          onMouseleave={capture.resumeClipDoneAutoDismiss}
          onFocusin={(event: FocusEvent) => {
            if (isKeyboardFocusTarget(event.target))
              capture.pauseClipDoneAutoDismiss()
          }}
          onFocusout={capture.resumeClipDoneAutoDismiss}
        >
          <Icon name={I.TOAST_SUCCESS} size="sm" class="text-success shrink-0" aria-hidden="true" />
          <span class="ui-font-time min-w-0 shrink truncate">
            已保存片段 ·
            {' '}
            {state.duration.toFixed(1)}
            s ·
            {' '}
            {formatByteSize(state.sizeBytes)}
          </span>
          <Button
            size="xs"
            variant="solid"
            color="primary"
            class="h-6 rounded-full px-2.5 text-xs font-semibold"
            onClick={capture.redownloadClip}
            {...STOP_CONTROL_ACTIVATION_KEYS}
          >
            再次下载
          </Button>
          <Button
            size="xs"
            variant="ghost"
            shape="circle"
            class="size-6 min-h-0 min-w-0 text-white/70 hover:text-white"
            aria-label="关闭提示"
            onClick={capture.dismissClipDone}
            {...STOP_CONTROL_ACTIVATION_KEYS}
          >
            <Icon name={I.CLOSE} size="sm" aria-hidden="true" />
          </Button>
        </div>
      )
    }

    return () => (
      <div
        class="ui-z-elevated [container-type:inline-size] pointer-events-none absolute inset-x-4 top-4 flex justify-center transition-transform duration-200 ease-[var(--ui-ease-move)] motion-reduce:transition-none"
        style={{ transform: 'translateY(max(0px, calc(var(--x-player-safe-area-top, 0px) - 0.75rem)))' }}
        role="status"
        aria-live="polite"
      >
        <FloatingDock
          contentKey={contentKey.value}
          variant="overlay"
          interactive={true}
          class="max-w-full"
          data-app-capture-status-dock=""
        >
          {renderBody()}
        </FloatingDock>
      </div>
    )
  },
})
