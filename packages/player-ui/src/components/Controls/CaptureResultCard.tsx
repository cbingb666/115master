import {
  formatByteSize,
  formatTimeShort,
  GIF_CARD_AUTO_HIDE_MS,
  GIF_QUALITY_PRESETS,
  RESULT_CARD_LEAVE_DELAY_MS,
  SCREENSHOT_CARD_AUTO_HIDE_MS,
} from '@115master/player-features'
import { Button } from '@115master/ui'
import { computed, defineComponent, onUnmounted, shallowRef, Transition, watch } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import { I, Icon } from '../../icons'
import { isKeyboardFocusTarget, STOP_CONTROL_ACTIVATION_KEYS } from './PlayerControlSurface'

export default defineComponent({
  name: 'CaptureResultCard',

  setup() {
    const { capture, controls, pictureInPicture } = usePlayerContext()
    const copied = shallowRef(false)
    const saved = shallowRef(false)
    const copyFailed = shallowRef(false)
    const hovering = shallowRef(false)
    const focused = shallowRef(false)

    let autoDismissTimer: ReturnType<typeof setTimeout> | undefined
    let copiedResetTimer: ReturnType<typeof setTimeout> | undefined

    function clearAutoDismissTimer() {
      if (autoDismissTimer !== undefined) {
        globalThis.clearTimeout(autoDismissTimer)
        autoDismissTimer = undefined
      }
    }

    function clearCopiedResetTimer() {
      if (copiedResetTimer !== undefined) {
        globalThis.clearTimeout(copiedResetTimer)
        copiedResetTimer = undefined
      }
    }

    function scheduleAutoDismiss(delayMs: number) {
      clearAutoDismissTimer()
      if (!capture.resultCard.value || hovering.value || focused.value)
        return
      autoDismissTimer = globalThis.setTimeout(() => {
        autoDismissTimer = undefined
        capture.dismissResultCard()
      }, delayMs)
    }

    watch(() => capture.resultCard.value?.id, () => {
      clearAutoDismissTimer()
      clearCopiedResetTimer()
      copied.value = false
      copyFailed.value = false
      const item = capture.resultCard.value
      saved.value = item?.kind === 'screenshot' ? item.autoSaved : false
      if (!item)
        return
      const delay = item.kind === 'gif' ? GIF_CARD_AUTO_HIDE_MS : SCREENSHOT_CARD_AUTO_HIDE_MS
      scheduleAutoDismiss(delay)
    }, { immediate: true })

    function handleInteractStart(source: 'hover' | 'focus') {
      if (source === 'hover')
        hovering.value = true
      else
        focused.value = true
      clearAutoDismissTimer()
    }

    function handleInteractEnd(source: 'hover' | 'focus') {
      if (source === 'hover')
        hovering.value = false
      else
        focused.value = false
      if (!hovering.value && !focused.value && capture.resultCard.value)
        scheduleAutoDismiss(RESULT_CARD_LEAVE_DELAY_MS)
    }

    async function handleCopy() {
      copyFailed.value = false
      const ok = await capture.copyResultScreenshot()
      if (ok) {
        copied.value = true
        clearCopiedResetTimer()
        copiedResetTimer = globalThis.setTimeout(() => {
          copiedResetTimer = undefined
          copied.value = false
        }, 1800)
      }
      else {
        copied.value = false
        copyFailed.value = true
      }
    }

    function handleSave() {
      capture.downloadResultCard()
      saved.value = true
    }

    onUnmounted(() => {
      clearAutoDismissTimer()
      clearCopiedResetTimer()
    })

    const topOffset = computed(() => {
      const extraOffset = (capture.hasActiveDock.value ? 48 : 0)
        + (capture.clipModeActive.value ? Math.ceil(controls.clipToolbarHeight?.value || 48) + 8 : 0)
      if (extraOffset > 0)
        return `calc(max(16px, calc(var(--x-player-safe-area-top, 0px) + 4px)) + ${extraOffset}px)`
      return 'max(16px, calc(var(--x-player-safe-area-top, 0px) + 4px))'
    })

    return () => {
      const item = !pictureInPicture.isPip.value ? capture.resultCard.value : null
      const noteText = copyFailed.value ? '复制受限，请直接保存' : item?.note

      return (
        <Transition
          enterActiveClass="transition-[opacity,transform] duration-200 ease-[var(--ui-ease-enter)] motion-reduce:transition-none"
          leaveActiveClass="transition-[opacity,transform] duration-180 ease-[var(--ui-ease-exit)] motion-reduce:transition-none"
          enterFromClass="opacity-0 -translate-y-2 scale-95"
          leaveToClass="opacity-0 -translate-y-2 scale-95"
        >
          {item && (
            <aside
              data-app-capture-result-card={item.kind}
              aria-label={item.kind === 'screenshot' ? '截图预览' : 'GIF 预览'}
              class="ui-surface-floating ui-z-elevated absolute right-6 flex w-[268px] max-w-[calc(100%-24px)] flex-col gap-2 rounded-2xl p-2.5 transition-[top] duration-200 ease-[var(--ui-ease-move)] @max-[48rem]/player:right-3 @max-[38rem]/player:w-[228px] motion-reduce:transition-none"
              style={{ top: topOffset.value }}
              onMouseenter={() => handleInteractStart('hover')}
              onMouseleave={() => handleInteractEnd('hover')}
              onFocusin={(event: FocusEvent) => {
                if (isKeyboardFocusTarget(event.target))
                  handleInteractStart('focus')
              }}
              onFocusout={(event: FocusEvent) => {
                const nextTarget = event.relatedTarget as Node | null
                if (!nextTarget || !(event.currentTarget as HTMLElement).contains(nextTarget))
                  handleInteractEnd('focus')
              }}
            >
              <div class="relative aspect-video w-full overflow-hidden rounded-[10px] border border-white/10 bg-black">
                <img
                  src={item.blobUrl}
                  alt={item.filename}
                  class="block h-full w-full object-contain"
                />
                <div class="pointer-events-none absolute top-1.5 left-1.5 inline-flex items-center gap-1.5 rounded-md bg-[rgb(14_14_18/0.84)] px-1.5 py-0.5 text-[10.5px] font-semibold text-white backdrop-blur-sm">
                  <span class="bg-primary rounded px-1 py-px text-[9px] font-bold tracking-wide">
                    {item.kind === 'screenshot' ? 'PNG' : 'GIF'}
                  </span>
                  <span class="ui-font-time">
                    {item.kind === 'screenshot'
                      ? `${item.width}×${item.height} · ${formatTimeShort(item.mediaTime)}`
                      : `${GIF_QUALITY_PRESETS[item.preset].maxWidth}p · ${item.duration.toFixed(1)}s · ${formatByteSize(item.sizeBytes)}`}
                  </span>
                </div>
                <Button
                  size="xs"
                  variant="ghost"
                  shape="circle"
                  class="absolute top-1.5 right-1.5 size-6 min-h-0 min-w-0 bg-[rgb(14_14_18/0.74)] text-white hover:bg-[rgb(14_14_18/0.95)]"
                  aria-label="关闭截取预览"
                  title="关闭"
                  onClick={capture.dismissResultCard}
                  {...STOP_CONTROL_ACTIVATION_KEYS}
                >
                  <Icon name={I.CLOSE} size="sm" aria-hidden="true" />
                </Button>
              </div>

              <div class="min-w-0 space-y-0.5 px-0.5">
                <p
                  class="ui-text-muted truncate text-xs"
                  title={item.filename}
                  data-app-capture-filename=""
                >
                  {item.filename}
                </p>
                {noteText && (
                  <p
                    class={['truncate text-[11px]', copyFailed.value ? 'text-(--x-player-warning-fg)' : 'ui-text-muted']}
                    data-app-capture-note=""
                  >
                    {noteText}
                  </p>
                )}
              </div>

              {item.kind === 'screenshot'
                ? (
                    <div class="grid grid-cols-2 gap-1.5">
                      <Button
                        size="sm"
                        variant={copied.value ? 'soft' : 'ghost'}
                        color={copied.value ? 'success' : undefined}
                        class={[
                          'h-8 rounded-lg border-0 text-xs font-semibold',
                          !copied.value && 'bg-base-content/10 hover:bg-base-content/16',
                        ]}
                        onClick={() => void handleCopy()}
                        {...STOP_CONTROL_ACTIVATION_KEYS}
                      >
                        <Icon name={copied.value ? I.CHECK : I.COPY} size="sm" aria-hidden="true" />
                        <span>{copied.value ? '已复制' : '复制'}</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="solid"
                        color={saved.value ? 'success' : 'primary'}
                        class="h-8 rounded-lg border-0 text-xs font-semibold"
                        onClick={handleSave}
                        {...STOP_CONTROL_ACTIVATION_KEYS}
                      >
                        <Icon name={saved.value ? I.CHECK : I.DOWNLOAD} size="sm" aria-hidden="true" />
                        <span>{saved.value ? '已保存' : '保存'}</span>
                      </Button>
                    </div>
                  )
                : (
                    <div class="grid grid-cols-2 gap-1.5">
                      <Button
                        size="sm"
                        variant="solid"
                        color="primary"
                        class="h-8 rounded-lg border-0 text-xs font-semibold"
                        onClick={handleSave}
                        {...STOP_CONTROL_ACTIVATION_KEYS}
                      >
                        <Icon name={I.DOWNLOAD} size="sm" aria-hidden="true" />
                        <span>保存 GIF</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        class="bg-base-content/10 hover:bg-base-content/16 h-8 rounded-lg border-0 text-xs font-semibold"
                        onClick={() => void capture.retakeGif()}
                        {...STOP_CONTROL_ACTIVATION_KEYS}
                      >
                        <Icon name={I.RESTART} size="sm" aria-hidden="true" />
                        <span>重录</span>
                      </Button>
                    </div>
                  )}
            </aside>
          )}
        </Transition>
      )
    }
  },
})
