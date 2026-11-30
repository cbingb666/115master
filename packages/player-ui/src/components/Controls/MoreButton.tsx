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
      const maxHeight = Math.min(480, placement === 'top-end' ? above : below)
      return { placement, maxHeight }
    })
    let pendingPanel: 'subtitle' | 'color' | 'preferences' | undefined

    async function openPendingPanel() {
      /** 先完成更多菜单的焦点归还，再进入侧栏或偏好设置。 */
      await nextTick()
      const panel = pendingPanel
      pendingPanel = undefined
      if (panel === 'subtitle')
        ctx.eventMitt.emit(EVENTS.OPEN_SUBTITLE_SETTINGS, undefined)
      else if (panel === 'color')
        ctx.eventMitt.emit(EVENTS.OPEN_VIDEO_COLOR_SETTINGS, undefined)
      else if (panel === 'preferences')
        ctx.contextMenu.openSettings('play')
    }

    watch(() => ctx.rootProps.sources.value, () => pendingPanel = undefined)

    function toggle() {
      pendingPanel = undefined
      page.value = 'more'
      open.value = !open.value
    }

    async function navigate(key: MenuItem | 'subtitle') {
      if (key === 'subtitle' || key === 'color' || key === 'preferences') {
        pendingPanel = key
        open.value = false
        return
      }
      page.value = key
      await nextTick()
      if (open.value)
        content.value?.focus({ preventScroll: true })
    }

    async function back() {
      const previous = page.value
      page.value = 'more'
      await nextTick()
      if (open.value)
        content.value?.querySelector<HTMLButtonElement>(`[data-app-player-setting="${previous}"]`)?.focus({ preventScroll: true })
    }

    function renderPage() {
      if (page.value === 'rate')
        return <PlaybackRateSettings />
      if (page.value === 'transform')
        return <TransformSettings />
      if (page.value === 'audio')
        return <AudioTrackSettings />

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
          {(Object.entries(options.value) as [MenuItem, (typeof options.value)[MenuItem]][]).map(([key, item]) => (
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
          ))}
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
          onClosed={openPendingPanel}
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
