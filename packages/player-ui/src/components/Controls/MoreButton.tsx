import type { PopupPlacement } from '@115master/ui'
import { Button, NavigationStack, Popup, Switch } from '@115master/ui'
import { useElementBounding, useWindowSize } from '@vueuse/core'
import { computed, defineComponent, nextTick, shallowRef, useId, watch } from 'vue'
import { EVENTS } from '../../events'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import { I, Icon } from '../../icons'
import { canSwitchAudioTrack } from './audioTrack'
import AudioTrackSettings from './AudioTrackSettings'
import PlaybackRateSettings from './PlaybackRateSettings'
import PlayerControlSurface, { PLAYER_CONTROL_PANEL_GAP, usePlayerControlSurfaceAnchor } from './PlayerControlSurface'
import TransformSettings from './TransformSettings'

export default defineComponent({
  name: 'MoreButton',

  setup() {
    const ctx = usePlayerContext()
    const { surface, anchor } = usePlayerControlSurfaceAnchor()
    const content = shallowRef<HTMLElement>()
    const open = shallowRef(false)
    const id = useId()
    const options = computed(() => ({
      audio: { label: '音轨', icon: I.AUDIO_TRACK, disabled: !canSwitchAudioTrack(ctx.playerCore.value), detail: '' },
      rate: { label: '倍速', icon: I.PLAYBACK_RATE, disabled: !ctx.playerCore.value?.canplay, detail: `${ctx.playbackRate.current.value}×` },
      transform: { label: '画面变换', icon: I.TRANSFORM, disabled: false, detail: '' },
      color: { label: '视频色彩', icon: I.COLOR_ADJUST, disabled: false, detail: '' },
      preferences: { label: '播放偏好', icon: I.SETTINGS, disabled: false, detail: '' },
    }))
    type MenuItem = keyof typeof options.value
    const page = shallowRef<Exclude<MenuItem, 'color' | 'preferences'> | 'more'>('more')
    const title = computed(() => page.value === 'more' ? '更多' : options.value[page.value].label)
    const bounds = useElementBounding(anchor)
    const viewport = useWindowSize()
    const viewportClearance = PLAYER_CONTROL_PANEL_GAP + 10
    /** 各层共用同一锚点和可用高度，长内容滚动，避免切页时翻到控制栏另一侧。 */
    const popupLayout = computed(() => {
      const above = Math.max(0, bounds.top.value - viewportClearance)
      const below = Math.max(0, viewport.height.value - bounds.bottom.value - viewportClearance)
      const placement: PopupPlacement = above >= 160 || above >= below ? 'top-end' : 'bottom-end'
      const maxHeight = Math.min(540, placement === 'top-end' ? above : below)
      return { placement, maxHeight }
    })
    let pendingAction: 'subtitle' | 'color' | 'preferences' | 'screenshot' | 'gif' | 'clip' | undefined

    async function runPendingAction() {
      /** 先完成更多菜单的焦点归还与关闭动画，再进入侧栏、偏好设置或执行截取。 */
      await nextTick()
      const action = pendingAction
      pendingAction = undefined
      if (action === 'subtitle')
        ctx.eventMitt.emit(EVENTS.OPEN_SUBTITLE_SETTINGS, undefined)
      else if (action === 'color')
        ctx.eventMitt.emit(EVENTS.OPEN_VIDEO_COLOR_SETTINGS, undefined)
      else if (action === 'preferences')
        ctx.contextMenu.openSettings('play')
      else if (action === 'screenshot')
        void ctx.capture.screenshot()
      else if (action === 'gif')
        void ctx.capture.toggleQuickGif()
      else if (action === 'clip')
        ctx.capture.toggleClipMode()
    }

    watch(() => ctx.rootProps.sources.value, () => pendingAction = undefined)

    function toggle() {
      pendingAction = undefined
      page.value = 'more'
      open.value = !open.value
    }

    async function navigate(key: MenuItem | 'subtitle') {
      if (key === 'subtitle' || key === 'color' || key === 'preferences') {
        pendingAction = key
        open.value = false
        return
      }
      page.value = key
      await nextTick()
      if (open.value)
        content.value?.focus({ preventScroll: true })
    }

    function triggerCaptureAction(action: 'screenshot' | 'gif' | 'clip') {
      pendingAction = action
      open.value = false
    }

    async function back() {
      const previous = page.value
      page.value = 'more'
      await nextTick()
      if (open.value)
        content.value?.querySelector<HTMLButtonElement>(`[data-app-player-setting="${previous}"]`)?.focus({ preventScroll: true })
    }

    function renderCaptureSection() {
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
        <div role="group" aria-label="截取" class="flex flex-col gap-0.5">
          <div class="bg-base-content/10 mx-2 my-1 h-px" aria-hidden="true" />
          <div class="px-2 pt-0.5 pb-0.5 text-[11px] font-medium opacity-55">截取</div>
          {items.map(item => (
            <Button
              key={item.key}
              variant="ghost"
              size="sm"
              class="group min-h-9 w-full justify-start gap-2 rounded-lg border-0 px-2 focus-visible:-outline-offset-2"
              aria-label={item.label}
              data-app-player-capture={item.key}
              disabled={item.disabled}
              onClick={() => triggerCaptureAction(item.key)}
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
            <label class="flex min-h-8.5 items-center justify-between gap-2 rounded-lg px-2 text-xs">
              <span class="opacity-75">截图包含字幕</span>
              <Switch
                size="sm"
                aria-label="截图包含字幕"
                modelValue={ctx.capture.includeSubtitle.value}
                onUpdate:modelValue={value => ctx.capture.includeSubtitle.value = value}
              />
            </label>
          )}
          {ctx.capture.isCorsRestricted.value && (
            <div
              role="note"
              data-app-player-capture-cors=""
              class="mx-2 my-1 rounded-lg bg-[color-mix(in_oklab,var(--color-warning)_var(--x-player-warning-fill),transparent)] px-2.5 py-1.5 text-[11px] leading-relaxed text-(--x-player-warning-fg)"
            >
              当前原画受浏览器跨域限制，请切换至 AvPlayer 或转码画质以截取画面。
            </div>
          )}
          <div class="bg-base-content/10 mx-2 my-1 h-px" aria-hidden="true" />
        </div>
      )
    }

    function renderPage() {
      if (page.value === 'rate')
        return <PlaybackRateSettings />
      if (page.value === 'transform')
        return <TransformSettings />
      if (page.value === 'audio')
        return <AudioTrackSettings />

      const allEntries = Object.entries(options.value) as [MenuItem, (typeof options.value)[MenuItem]][]
      const primaryEntries = allEntries.filter(([key]) => key !== 'preferences')
      const preferenceEntries = allEntries.filter(([key]) => key === 'preferences')

      const renderMenuEntry = ([key, item]: [MenuItem, (typeof options.value)[MenuItem]]) => (
        <Button
          key={key}
          variant="ghost"
          size="sm"
          class="group min-h-9 w-full justify-start gap-2 rounded-lg border-0 px-2 focus-visible:-outline-offset-2"
          aria-label={item.label}
          data-app-player-setting={key}
          disabled={item.disabled}
          onClick={() => navigate(key)}
        >
          <Icon
            name={item.icon}
            size="custom"
            class="size-[1.125rem]"
            aria-hidden="true"
          />
          <span class="flex-1 text-left">{item.label}</span>
          {item.detail && (
            <span
              class="max-w-24 truncate text-xs opacity-60 group-disabled:opacity-100"
              title={item.detail}
            >
              {item.detail}
            </span>
          )}
          <Icon
            name={I.RIGHT}
            size="sm"
            class="opacity-60 group-disabled:opacity-100"
            aria-hidden="true"
          />
        </Button>
      )

      return (
        <div class="-mx-2 flex flex-col gap-0.5">
          <div
            class="hover:bg-base-content/10 flex min-h-9 items-center rounded-lg"
          >
            <Button
              variant="ghost"
              size="sm"
              class="min-w-0 flex-1 justify-start gap-2 rounded-lg border-0 px-2 hover:bg-transparent active:bg-transparent focus-visible:-outline-offset-2"
              aria-label="字幕"
              data-app-player-setting="subtitle"
              onClick={() => navigate('subtitle')}
            >
              <Icon
                name={I.SUBTITLES}
                size="custom"
                class="size-[1.125rem]"
                aria-hidden="true"
              />
              <span class="shrink-0">字幕</span>
              {ctx.subtitles.current.value && (
                <span
                  class="min-w-0 flex-1 truncate text-right text-xs opacity-60"
                  title={ctx.subtitles.current.value.label}
                >
                  <bdi>{ctx.subtitles.current.value.label}</bdi>
                </span>
              )}
            </Button>
            <Switch
              size="sm"
              aria-label="显示字幕"
              title="显示字幕"
              modelValue={!!ctx.subtitles.current.value || !!ctx.subtitles.pending.value}
              disabled={!ctx.subtitles.hasSubtitles.value && !ctx.subtitles.current.value && !ctx.subtitles.pending.value}
              aria-busy={!ctx.subtitles.current.value && !!ctx.subtitles.pending.value}
              onChange={() => ctx.subtitles.toggleEnabled()}
            />
            <Button
              variant="ghost"
              size="sm"
              shape="square"
              class="shrink-0 rounded-lg hover:bg-transparent active:bg-transparent focus-visible:-outline-offset-2"
              aria-label="打开字幕列表"
              onClick={() => navigate('subtitle')}
            >
              <Icon
                name={I.RIGHT}
                size="sm"
                class="opacity-60"
                aria-hidden="true"
              />
            </Button>
          </div>
          {primaryEntries.map(renderMenuEntry)}
          {renderCaptureSection()}
          {preferenceEntries.map(renderMenuEntry)}
        </div>
      )
    }

    return () => (
      <>
        <PlayerControlSurface ref={surface} toolbar>
          <Button
            variant="ghost"
            shape="circle"
            class="x-player-toolbar-button"
            title="更多"
            aria-label="更多"
            aria-haspopup="dialog"
            aria-expanded={open.value}
            aria-controls={id}
            onClick={toggle}
          >
            <Icon
              name={I.MORE}
              size="custom"
              class="x-player-toolbar-icon"
              aria-hidden="true"
            />
          </Button>
        </PlayerControlSurface>
        <Popup
          {...{ id }}
          open={open.value}
          onUpdate:open={value => open.value = value}
          anchor={anchor.value}
          placement={popupLayout.value.placement}
          gap={PLAYER_CONTROL_PANEL_GAP}
          aria-label="播放器更多设置"
          material="none"
          class="flex w-64 max-w-[calc(100vw-1.25rem)]"
          style={{ maxHeight: `${popupLayout.value.maxHeight}px` }}
          onClosed={runPendingAction}
        >
          <div
            class="ui-surface-floating flex min-h-0 w-full overflow-hidden rounded-2xl"
          >
            <NavigationStack
              size="sm"
              showHeader={page.value !== 'more'}
              edgeFade={page.value !== 'more'}
              title={title.value}
              pageKey={page.value}
              depth={page.value === 'more' ? 0 : 1}
              class={page.value !== 'more' && '[--ui-navigation-stack-content-inset-block:0.5rem]'}
              canGoBack={page.value !== 'more'}
              backLabel="返回"
              closeLabel="关闭更多设置"
              onBack={back}
              onDismiss={() => open.value = false}
            >
              <div
                ref={content}
                tabindex="-1"
                class="outline-none"
                role="group"
                aria-label={title.value}
              >
                {renderPage()}
              </div>
            </NavigationStack>
          </div>
        </Popup>
      </>
    )
  },
})
