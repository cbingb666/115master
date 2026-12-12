import { bindMotionRoot, Button } from '@115master/ui'
import { createApp, defineComponent, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'
import logo from '@/assets/logo.svg?url'
import { MODERN_115_STORAGE_ROUTE } from '@/constants'
import { I, Icon } from '@/icons'
import mainStyles from '@/styles/main.css?inline'
import {
  buildMasterDriveUrl,
  clearStayOfficial,
  detectOfficialEntryKind,
  extractOfficialCid,
  isStayingOfficial,
  setLastOfficialEntry,
} from '@/utils/defaultEntry'
import { initMotionPreference } from '@/utils/motion'
import { resolveStandaloneTheme } from '@/utils/theme'

const hostId = '115master-space-invite'
const headingId = 'space-invite-heading'
const descriptionId = 'space-invite-description'
const placement = {
  right: 'max(1rem, env(safe-area-inset-right))',
  bottom: 'max(1rem, env(safe-area-inset-bottom))',
  maxWidth: 'calc(100vw - max(1rem, env(safe-area-inset-left)) - max(1rem, env(safe-area-inset-right)))',
}

const SpaceInvite = defineComponent({
  name: 'SpaceInvite',
  setup() {
    const expanded = ref(!isStayingOfficial())
    const currentHref = ref(window.location.href)
    const invite = useTemplateRef<HTMLElement>('invite')
    const openingOverlays = new Set<HTMLElement>()
    let checkPlacement = false
    let raiseFrame: number | undefined

    function isCovered(panel: HTMLElement, root: ShadowRoot) {
      const { x, y, width, height } = panel.getBoundingClientRect()
      return document.elementFromPoint(x + width / 2, y + height / 2) !== root.host
    }

    function queueRaise() {
      if (raiseFrame !== undefined)
        return

      raiseFrame = requestAnimationFrame(() => {
        try {
          const panel = invite.value
          if (!panel?.isConnected || !panel.matches(':popover-open'))
            return

          const root = panel.getRootNode()
          if (!(root instanceof ShadowRoot))
            return

          const overlayOpened = [...openingOverlays].some(target => target.matches(':modal')
            || target.matches(':popover-open'))
          if (!overlayOpened && (!checkPlacement || !isCovered(panel, root)))
            return

          const focused = root.activeElement
          panel.hidePopover()
          panel.showPopover()
          if (focused instanceof HTMLElement && panel.contains(focused))
            focused.focus({ preventScroll: true })
        }
        finally {
          openingOverlays.clear()
          checkPlacement = false
          raiseFrame = undefined
        }
      })
    }

    function handleBeforeToggle(event: ToggleEvent) {
      const target = event.target
      if (event.newState !== 'open' || !(target instanceof HTMLElement) || target === invite.value)
        return
      if (target instanceof HTMLDialogElement || target.hasAttribute('popover')) {
        openingOverlays.add(target)
        queueRaise()
      }
    }

    /** A modal in another shadow tree can take focus without exposing beforetoggle. */
    function handlePageFocus(event: FocusEvent) {
      const panel = invite.value
      if (panel && !event.composedPath().includes(panel)) {
        checkPlacement = true
        queueRaise()
      }
    }

    function openInvite() {
      const panel = invite.value
      if (!panel?.isConnected)
        return

      document.addEventListener('beforetoggle', handleBeforeToggle, true)
      document.addEventListener('focusin', handlePageFocus, true)
      panel.showPopover()
    }

    function closeInvite() {
      document.removeEventListener('beforetoggle', handleBeforeToggle, true)
      document.removeEventListener('focusin', handlePageFocus, true)
      if (raiseFrame !== undefined)
        cancelAnimationFrame(raiseFrame)
      raiseFrame = undefined
      openingOverlays.clear()
      checkPlacement = false
      const panel = invite.value
      if (panel?.matches(':popover-open'))
        panel.hidePopover()
    }

    function syncCurrentHref() {
      currentHref.value = window.location.href
    }

    async function setExpanded(value: boolean) {
      if (expanded.value === value)
        return

      if (value)
        syncCurrentHref()
      expanded.value = value
      await nextTick()
      invite.value?.querySelector(value ? 'a' : 'button')?.focus({ preventScroll: true })
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || !expanded.value)
        return

      event.preventDefault()
      event.stopPropagation()
      void setExpanded(false)
    }

    function handleEnterSpaceClick(event: MouseEvent) {
      syncCurrentHref()
      const anchor = event.currentTarget
      if (anchor instanceof HTMLAnchorElement)
        anchor.href = buildMasterDriveUrl(extractOfficialCid(currentHref.value))
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
        return
      clearStayOfficial()
      const entryKind = detectOfficialEntryKind(currentHref.value)
      if (entryKind)
        setLastOfficialEntry(entryKind)
    }

    onMounted(openInvite)
    onBeforeUnmount(closeInvite)

    return () => {
      const masterDriveUrl = buildMasterDriveUrl(extractOfficialCid(currentHref.value))
      const brandMark = (
        <span class="bg-base-300 grid size-8 shrink-0 place-items-center rounded-lg" data-theme="dark" aria-hidden="true">
          <img src={logo} class="h-4 w-auto" alt="" />
        </span>
      )

      return (
        <section
          ref="invite"
          class={[
            'ui-z-host fixed inset-auto m-0 font-sans text-sm antialiased backdrop:pointer-events-none backdrop:bg-transparent',
            expanded.value
              ? 'ui-surface-floating rounded-box from-primary/10 w-80 bg-linear-to-br to-transparent p-5'
              : 'overflow-visible border-0 bg-transparent p-0',
          ]}
          style={placement}
          {...{ popover: 'manual' }}
          role={expanded.value ? 'dialog' : undefined}
          aria-labelledby={expanded.value ? headingId : undefined}
          aria-describedby={expanded.value ? descriptionId : undefined}
          onKeydown={handleEscape}
        >
          {expanded.value
            ? (
                <>
                  <div class="flex items-center gap-2.5">
                    {brandMark}
                    <h2 id={headingId} class="font-semibold">115Master</h2>
                    <Button
                      variant="ghost"
                      size="sm"
                      shape="circle"
                      class="ui-text-muted ml-auto"
                      aria-label="收起 115Master"
                      onClick={() => void setExpanded(false)}
                    >
                      <span class="text-xl leading-none" aria-hidden="true">×</span>
                    </Button>
                  </div>
                  <p id={descriptionId} class="ui-text-muted mt-3 leading-relaxed">管理网盘文件，播放视频。</p>
                  <a
                    class="btn btn-primary btn-sm ui-button mt-4"
                    href={masterDriveUrl}
                    target="_self"
                    onPointerenter={syncCurrentHref}
                    onFocus={syncCurrentHref}
                    onClick={handleEnterSpaceClick}
                  >
                    进入 Space
                    <Icon name={I.MOVE} size="sm" aria-hidden="true" />
                  </a>
                </>
              )
            : (
                <Button
                  variant="ghost"
                  class="ui-surface-floating hover:outline-primary/35 h-11 gap-2.5 pr-3.5 pl-1.5 hover:outline-1"
                  aria-label="展开 115Master"
                  aria-expanded={false}
                  onClick={() => void setExpanded(true)}
                >
                  {brandMark}
                  <span class="font-semibold">115Master</span>
                </Button>
              )}
        </section>
      )
    }
  },
})

export function mountSpaceInvite(legacyHome: boolean) {
  if (window !== window.top || document.getElementById(hostId))
    return

  const { host: pageHost, href, pathname, protocol, searchParams } = new URL(window.location.href)
  if (pageHost !== '115.com' || (protocol !== 'https:' && protocol !== 'http:'))
    return

  const mode = searchParams.get('mode')
  const classic = protocol === 'https:' && pathname === '/' && (legacyHome || mode === 'wangpan' || mode === 'search')
  const modern = MODERN_115_STORAGE_ROUTE.test(href)
  if (!classic && !modern)
    return

  initMotionPreference()
  const host = document.createElement('div')
  host.id = hostId
  const shadow = host.attachShadow({ mode: 'open' })
  const style = document.createElement('style')
  const root = document.createElement('div')
  style.textContent = mainStyles
  root.dataset.theme = resolveStandaloneTheme()
  shadow.append(style, root)
  document.body.append(host)

  const app = createApp(SpaceInvite)
  app.onUnmount(bindMotionRoot(root))
  app.mount(root)
}
