import type { PropType } from 'vue'
import { Button, Switch } from '@115master/ui'
import { defineComponent } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import { I, Icon } from '../../icons'

export type CaptureMenuAction = 'screenshot' | 'gif' | 'clip'

export default defineComponent({
  name: 'CaptureSettings',

  props: {
    onAction: {
      type: Function as PropType<(action: CaptureMenuAction) => void>,
      required: true,
    },
  },

  setup(props) {
    const ctx = usePlayerContext()

    return () => {
      const canCapture = ctx.capture.canCapture.value
      const recordingGif = ctx.capture.isRecordingGif.value
      const clipActive = ctx.capture.clipModeActive.value
      const screenshotTip = ctx.shortcuts.getShortcutsTip('captureScreenshot')
      const gifTip = ctx.shortcuts.getShortcutsTip('captureQuickGif')
      const clipTip = ctx.shortcuts.getShortcutsTip('toggleClipMode')

      const items = [
        {
          key: 'screenshot' as const,
          label: '截取当前画面',
          icon: I.CAMERA,
          shortcut: screenshotTip,
          disabled: !canCapture,
          dotClass: undefined,
        },
        {
          key: 'gif' as const,
          label: recordingGif ? '停止录制 GIF' : '快速录制 GIF',
          icon: I.GIF,
          shortcut: gifTip,
          disabled: !canCapture && !recordingGif,
          dotClass: recordingGif ? 'bg-error animate-pulse motion-reduce:animate-none' : undefined,
        },
        {
          key: 'clip' as const,
          label: clipActive ? '退出片段截取' : '截取 A-B 片段',
          icon: I.CLIP,
          shortcut: clipTip,
          disabled: !canCapture && !clipActive,
          dotClass: clipActive ? 'bg-primary' : undefined,
        },
      ]

      return (
        <div class="-mx-2 flex flex-col gap-0.5">
          {items.map(item => (
            <Button
              key={item.key}
              variant="ghost"
              size="sm"
              class="group min-h-9 w-full justify-start gap-2 rounded-lg border-0 px-2 focus-visible:-outline-offset-2"
              aria-label={item.label}
              data-app-player-capture={item.key}
              disabled={item.disabled}
              onClick={() => props.onAction(item.key)}
            >
              <Icon
                name={item.icon}
                size="custom"
                class="size-[1.125rem]"
                aria-hidden="true"
              />
              <span class="flex flex-1 items-center gap-1.5 text-left">
                {item.dotClass && <span class={['size-2 shrink-0 rounded-full', item.dotClass]} aria-hidden="true" />}
                <span>{item.label}</span>
              </span>
              {item.shortcut && (
                <kbd class="bg-base-content/8 rounded px-1.5 py-0.5 font-sans text-[11px] leading-none font-medium opacity-60 group-disabled:opacity-80">
                  {item.shortcut}
                </kbd>
              )}
            </Button>
          ))}
          {ctx.capture.hasActiveSubtitle.value && (
            <>
              <div class="bg-base-content/10 mx-2 my-1 h-px" aria-hidden="true" />
              <label class="hover:bg-base-content/10 flex min-h-9 cursor-pointer items-center justify-between gap-2 rounded-lg px-2 text-sm">
                <span>截图包含字幕</span>
                <Switch
                  size="sm"
                  aria-label="截图包含字幕"
                  modelValue={ctx.capture.includeSubtitle.value}
                  onUpdate:modelValue={value => ctx.capture.includeSubtitle.value = value}
                />
              </label>
            </>
          )}
          {ctx.capture.isCorsRestricted.value && (
            <div
              role="note"
              data-app-player-capture-cors=""
              class="mx-2 mt-1 rounded-lg bg-[color-mix(in_oklab,var(--color-warning)_var(--x-player-warning-fill),transparent)] px-2.5 py-1.5 text-[11px] leading-relaxed text-(--x-player-warning-fg)"
            >
              当前原画受浏览器跨域限制，请切换至 AvPlayer 或转码画质以截取画面。
            </div>
          )}
        </div>
      )
    }
  },
})
