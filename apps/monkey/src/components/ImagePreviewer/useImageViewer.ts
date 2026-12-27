import type { LightboxInstance, LightboxOptions, LightboxOriginalState, LightboxSlide } from '@115master/ui'
import { isEditableElement, isUnresolvedShortcut, matchAction } from '@115master/shared/shortcuts'
import { openLightbox, PopupHost, renderFileNameToElement, Tooltip, useModalAdapter } from '@115master/ui'
import { h, render } from 'vue'
import { usePreviewShortcuts } from '@/hooks/useShortcutPreferences'
import { userSettings } from '@/utils/userSettings'
import './imagePreviewer.css'

const previewIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-4-4a2 2 0 0 0-2.8 0L3 21"/></svg>'
const originalIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M3 7V5a2 2 0 0 1 2-2h2m10 0h2a2 2 0 0 1 2 2v2m0 10v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/></svg>'
const warningIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m10.3 3.9-8.1 14a2 2 0 0 0 1.7 3h16.2a2 2 0 0 0 1.7-3l-8.1-14a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4m0 4h.01"/></svg>'
/** 固定图层只切换状态，避免切图时重建节点或让反馈参与宽度计算。 */
const imageStatusTemplate = `<div class="app-image-status" role="status" aria-live="polite">
  <span class="app-image-quality" data-app-image-quality data-state="preview" role="img" aria-label="预览图" title="预览图">
    <span class="app-image-quality-layer app-image-quality-preview" aria-hidden="true">${previewIcon}</span>
    <span class="app-image-quality-layer app-image-quality-sweep" aria-hidden="true">${previewIcon}</span>
    <span class="app-image-quality-layer app-image-quality-original" aria-hidden="true">${originalIcon}</span>
  </span>
  <div class="app-image-quality" data-app-image-warning hidden></div>
  <button type="button" class="app-image-name" data-app-image-name aria-expanded="false"></button>
  <div class="app-image-status-primary"><span data-app-image-position></span></div>
  <span class="app-image-status-detail" data-app-image-detail></span>
</div>`

interface ImageStatus {
  itemId: string
  name: string
  position: string
  previousDisabled: boolean
  nextDisabled: boolean
  hideNavigation?: boolean
  loading?: boolean
  originalStatus?: LightboxOriginalState['status']
  message?: string
  errorMessage?: string
  retry?: () => void
}

interface ImageViewerOptions extends Pick<LightboxOptions, 'download' | 'startIndex' | 'trigger' | 'resolveThumbnail' | 'onReady' | 'onChange' | 'onOriginalChange' | 'onThumbnailBrowse' | 'onClose' | 'onDestroy'> {
  status: (index: number) => ImageStatus
  move?: (direction: -1 | 1) => void
}

export function useImageViewer() {
  const modal = useModalAdapter()
  const shortcuts = usePreviewShortcuts()
  let refresh: (() => void) | undefined

  function open(slides: LightboxSlide[], options: ImageViewerOptions) {
    const { status, move, ...events } = options
    const session = new AbortController()
    let warningMount: HTMLElement | undefined
    let nameExpanded = false
    let expandedNameId = ''
    let api: LightboxInstance | undefined

    function updateControls() {
      if (!api || session.signal.aborted)
        return
      const container = api.element
      const { itemId, name, position, originalStatus, loading, errorMessage, message, previousDisabled, nextDisabled, hideNavigation, retry } = status(api.index)
      const counter = container.querySelector<HTMLElement>('[data-app-image-position]')
      const qualityIcon = container.querySelector<HTMLElement>('[data-app-image-quality]')
      const detail = container.querySelector<HTMLElement>('[data-app-image-detail]')
      if (qualityIcon) {
        qualityIcon.hidden = !!errorMessage
        const originalLoading = originalStatus === 'loading'
        const quality = originalStatus === 'ready' ? '原图' : '预览图'
        const busy = originalLoading || loading
        const state = busy ? 'loading' : quality === '原图' ? 'original' : 'preview'
        const label = loading ? '正在加载相邻图片' : originalLoading ? '正在加载原图' : quality
        if (qualityIcon.dataset.state !== state)
          qualityIcon.dataset.state = state
        qualityIcon.setAttribute('aria-label', label)
        qualityIcon.title = label
      }
      const nextWarningMount = container.querySelector<HTMLElement>('[data-app-image-warning]') ?? undefined
      if (warningMount && warningMount !== nextWarningMount)
        render(null, warningMount)
      warningMount = nextWarningMount
      if (warningMount) {
        warningMount.hidden = !errorMessage
        // 独立挂载的 Vue 根需要自己的 PopupHost，提示随预览窗口管理层叠与焦点。
        render(errorMessage
          ? h(PopupHost, null, {
              default: () => h(Tooltip, { key: errorMessage, content: errorMessage, to: container }, {
                default: () => h('button', {
                  'type': 'button',
                  'class': 'ui-lightbox__button app-image-warning-button',
                  'aria-label': '查看图片加载错误',
                  'innerHTML': warningIcon,
                }),
              }),
            })
          : null, warningMount)
      }
      const filename = container.querySelector<HTMLElement>('[data-app-image-name]')
      if (filename) {
        if (itemId !== expandedNameId) {
          expandedNameId = itemId
          nameExpanded = false
        }
        if (filename.dataset.appImageNameBound !== 'true') {
          filename.dataset.appImageNameBound = 'true'
          filename.addEventListener('click', () => {
            const isTruncated = [filename, ...filename.children].some(el => el.scrollWidth > el.clientWidth)
            if (!nameExpanded && !isTruncated)
              return
            nameExpanded = !nameExpanded
            filename.dataset.expanded = nameExpanded ? 'true' : 'false'
            filename.setAttribute('aria-expanded', String(nameExpanded))
          }, { signal: session.signal })
        }
        if (filename.dataset.name !== name) {
          filename.dataset.name = name
          renderFileNameToElement(filename, name, { startClass: 'app-image-name-start' })
        }
        filename.dataset.expanded = nameExpanded ? 'true' : 'false'
        filename.setAttribute('aria-expanded', String(nameExpanded))
      }
      if (counter)
        counter.textContent = position
      if (detail) {
        detail.textContent = message ?? ''
        if (retry) {
          const button = document.createElement('button')
          button.type = 'button'
          button.textContent = '图片暂不可用，重试'
          button.onclick = retry
          detail.append(button)
        }
      }
      const previous = container.querySelector<HTMLButtonElement>('[data-app-image-previous]')
      const next = container.querySelector<HTMLButtonElement>('[data-app-image-next]')
      if (((previousDisabled || hideNavigation) && previous?.matches(':focus'))
        || ((nextDisabled || hideNavigation) && next?.matches(':focus'))) {
        container.focus({ preventScroll: true })
      }
      if (previous) {
        previous.disabled = previousDisabled
        previous.hidden = !!hideNavigation
      }
      if (next) {
        next.disabled = nextDisabled
        next.hidden = !!hideNavigation
      }
    }

    function navigate(direction: -1 | 1) {
      if (move)
        move(direction)
      else if (api)
        api.goTo(api.index + direction)
    }

    function updateZoomControls(zoomed: boolean) {
      const container = api?.element
      container?.classList.toggle('app-image-zoomed', zoomed)
      for (const control of container?.querySelectorAll<HTMLElement>('.ui-lightbox__toolbar, .app-image-arrow, .ui-lightbox-thumbnails') ?? [])
        control.inert = zoomed || control.classList.contains('is-hidden')
    }

    function installNavigation(container: HTMLElement) {
      for (const direction of [-1, 1] as const) {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'ui-lightbox__button app-image-arrow ui-surface-overlay'
        button.setAttribute(direction === -1 ? 'data-app-image-previous' : 'data-app-image-next', '')
        button.setAttribute('aria-label', direction === -1 ? '上一张' : '下一张')
        button.title = direction === -1 ? '上一张' : '下一张'
        button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${direction === -1 ? 'm14 6-6 6 6 6' : 'm10 6 6 6-6 6'}" /></svg>`
        button.addEventListener('click', () => {
          navigate(direction)
        })
        container.append(button)
      }
    }

    function keydown(event: KeyboardEvent) {
      if (!api || api.element.hidden || isUnresolvedShortcut(event))
        return
      const target = event.composedPath()[0]
      const actions = {
        prevImage: () => navigate(-1),
        nextImage: () => navigate(1),
        closeImage: () => api?.close(),
      }
      const match = matchAction(event, shortcuts.mergedActionKeyBindings.value, actions)
      if (!match)
        return
      if ((isEditableElement(target) || (target instanceof Element && target.closest('[data-selectable], video, iframe')))
        && (match.actionKey !== 'closeImage' || event.key !== 'Escape')) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat || match.actionKey !== 'closeImage')
        match.action()
    }

    function cleanup() {
      if (session.signal.aborted)
        return
      session.abort()
      if (warningMount)
        render(null, warningMount)
      if (refresh === updateControls)
        refresh = undefined
    }

    openLightbox(slides, {
      ...events,
      className: 'app-image-preview',
      preloadOriginals: false,
      loop: false,
      navigation: 'custom',
      onKeydown: keydown,
      thumbnails: true,
      download: options.download ?? true,
      fullscreen: true,
      upscaleImagesFrom: 480,
      clickZoom: userSettings.value.imageClickZoom,
      transition: 'zoom',
      slideTransition: 'none',
      toolbarStart(container) {
        container.innerHTML = imageStatusTemplate
      },
      onReady(readyApi) {
        api = readyApi
        const element = readyApi.element
        modal.open({
          close: () => readyApi.close(),
          element,
          focus: () => {
            if (!element.matches(':focus-within'))
              element.focus({ preventScroll: true })
          },
        })
        for (const column of readyApi.element.querySelectorAll('.ui-lightbox__toolbar-group'))
          column.classList.add('ui-surface-overlay')
        installNavigation(readyApi.element)
        refresh = updateControls
        events.onReady?.(readyApi)
        updateControls()
      },
      onChange(active, previousIndex) {
        events.onChange?.(active, previousIndex)
        updateControls()
      },
      onZoom: updateZoomControls,
      onClose() {
        cleanup()
        events.onClose?.()
      },
      onDestroy() {
        cleanup()
        modal.settle()
        events.onDestroy?.()
      },
    })
  }

  return { open, updateControls: () => refresh?.() }
}
