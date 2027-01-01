import type { MediaRecordRow } from '@115master/media-library'
import type { PropType } from 'vue'
import type { IconValue } from '@/icons'
import { issueCounts } from '@115master/media-library'
import { useReducedMotion } from '@115master/ui'
import { useEventListener, useMediaQuery, useResizeObserver } from '@vueuse/core'
import { computed, defineComponent, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { usePreferencesDialog } from '@/components/Preferences/dialog'
import { I, Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { resolveStandaloneTheme } from '@/utils/theme'
import { userSettings } from '@/utils/userSettings'
import { detailSources } from '../detailSources'
import { libraryUi } from '../state'
import { useMatchProgress } from './useMatchProgress'
import './filmDetailMore.css'

export default defineComponent({
  name: 'LibraryMore',
  props: {
    record: Object as PropType<MediaRecordRow>,
    refreshFilm: Function as PropType<() => void>,
    refreshingFilm: Boolean,
    onboarding: Boolean,
    progressRequest: Number,
  },
  setup(props) {
    const router = useRouter()
    const preferences = usePreferencesDialog()
    const data = useMediaLibraryStore()
    const mobile = useMediaQuery('(max-width: 740px)')
    const reduced = useReducedMotion()
    const trigger = ref<HTMLButtonElement>()
    const panel = ref<HTMLDialogElement>()
    const heading = ref<HTMLElement>()
    const list = ref<HTMLElement>()
    const open = ref(false)
    const progress = useMatchProgress(trigger, open)
    watch(() => props.progressRequest, progress.expand)
    const scanMenu = ref(false)
    const sources = ref(false)
    const dark = ref(false)
    const rows = computed(() => detailSources(props.record))
    let drag: { id: number, y: number } | undefined

    function position() {
      const box = trigger.value?.getBoundingClientRect()
      if (!box || !panel.value?.open)
        return
      panel.value.style.setProperty('--top', `${Math.max(12, box.bottom + 8)}px`)
      panel.value.style.setProperty('--right', `${Math.max(12, innerWidth - box.right)}px`)
    }
    useEventListener(window, 'resize', position)
    useResizeObserver(trigger, position)

    function close() {
      drag = undefined
      panel.value?.style.removeProperty('transform')
      if (!open.value)
        return
      panel.value?.close()
      open.value = false
      trigger.value?.focus({ preventScroll: true })
    }
    watch([
      mobile,
      () => libraryUi.sidebarCollapsed,
      () => router.currentRoute.value.path,
      () => props.record?.mediaKey,
    ], close)
    watch(rows, (value) => {
      if (sources.value && !value.length)
        close()
    })

    async function show(detail: boolean) {
      const returning = open.value && !detail && (sources.value || scanMenu.value)
      const parentSelector = sources.value ? '[data-show-sources]' : '[data-action="open-panel"]'
      scanMenu.value = false
      sources.value = detail
      dark.value = resolveStandaloneTheme() === 'dark'
      await nextTick()
      if (!panel.value || !list.value)
        return
      if (!open.value) {
        panel.value.showModal()
        open.value = true
        position()
      }
      else if (!reduced.value) {
        list.value.animate?.([{ opacity: 0.45 }, { opacity: 1 }], { duration: 135, easing: 'ease-out' })
      }
      list.value.scrollTop = 0
      const parent = returning ? list.value.querySelector<HTMLButtonElement>(parentSelector) : null
      const focus = detail ? heading.value : parent ?? list.value.querySelector<HTMLButtonElement>('button:not(:disabled)')
      focus?.focus({ preventScroll: !returning })
    }

    function keydown(event: KeyboardEvent) {
      if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey)
        return
      const key = event.key
      if (key === 'Escape') {
        close()
      }
      else if (key === 'ArrowLeft' && (sources.value || scanMenu.value)) {
        void show(false)
      }
      else if (key === 'ArrowRight' && (event.target as HTMLElement).hasAttribute('data-show-sources')) {
        void show(true)
      }
      else if (['Tab', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) {
        const items = [...panel.value!.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]')]
        const index = items.findIndex(el => el === document.activeElement)
        const backwards = key === 'ArrowUp' || (key === 'Tab' && event.shiftKey)
        const last = items.length - 1
        const next = key === 'Home'
          ? 0
          : key === 'End'
            ? last
            : backwards ? (index <= 0 ? last : index - 1) : (index + 1) % items.length
        items[next]?.focus()
      }
      else {
        return
      }
      event.preventDefault()
      event.stopPropagation()
    }

    function start(event: PointerEvent) {
      if (!mobile.value || !event.isPrimary || event.button !== 0 || (event.target as HTMLElement).closest('button'))
        return
      drag = { id: event.pointerId, y: event.clientY }
      panel.value?.setPointerCapture(event.pointerId)
    }

    function release(event: PointerEvent) {
      const sheet = panel.value
      if (!sheet || drag?.id !== event.pointerId)
        return
      const distance = event.clientY - drag.y
      drag = undefined
      sheet.style.removeProperty('transform')
      if (event.type === 'pointerup' && distance > Math.min(64, sheet.offsetHeight / 4))
        close()
      else if (distance > 0 && !reduced.value)
        sheet.animate([{ transform: `translateY(${distance}px)` }, { transform: 'none' }], { duration: 140, easing: 'ease-out' })
    }

    const scanStatus = computed(() => {
      const { counts, syncing, indexPhase } = data.snapshot
      if (syncing || indexPhase === 'scanning_full' || indexPhase === 'syncing_incremental' || data.displayState === 'building')
        return data.percent !== undefined ? `匹配中 ${data.percent}%` : '匹配中'
      const pending = issueCounts(counts).total
      return pending > 0 ? `${pending} 个视频待处理` : undefined
    })

    function option(label: string, icon: IconValue, action: () => void, attrs = {}, keepOpen = false) {
      return (
        <button
          type="button"
          {...attrs}
          onClick={() => {
            if (!keepOpen)
              close()
            action()
          }}
        >
          <Icon name={icon} size="sm" aria-hidden="true" />
          {label}
        </button>
      )
    }

    function scan() {
      if (!progress.available.value) {
        data.openPanel('home', trigger.value)
        return
      }
      scanMenu.value = true
      void nextTick(() => list.value?.querySelector('button')?.focus())
    }

    function menu() {
      if (scanMenu.value) {
        return (
          <>
            {option('查看进度', I.HISTORY, progress.expand)}
            {option('扫描管理', I.MEDIA_LIBRARY, () => data.openPanel('home', trigger.value))}
          </>
        )
      }
      return (
        <>
          {!props.onboarding && option('影库设置', I.SETTINGS, () => preferences(['library']), { 'data-action': 'open-prefs' })}
          {!props.onboarding && data.snapshot.enabled && option('扫描与匹配', I.MEDIA_LIBRARY, scan, {
            'data-action': 'open-panel',
            'aria-description': scanStatus.value,
            'title': scanStatus.value,
          }, progress.available.value)}
          {option(dark.value ? '浅色模式' : '深色模式', I.THEME_LIGHT, () => userSettings.value.theme = dark.value ? 'light' : 'dark')}
          {(props.refreshFilm || rows.value.length > 0) && (
            <>
              <hr />
              {props.refreshFilm && option(props.refreshingFilm ? '正在重新获取数据…' : '重新获取数据', I.RESET, props.refreshFilm, {
                'data-action': 'refresh-film',
                'disabled': props.refreshingFilm,
              })}
              {rows.value.length > 0 && (
                <button type="button" data-show-sources="" onClick={() => show(true)}>
                  <Icon name={I.FILE_INFO} size="sm" aria-hidden="true" />
                  资料来源
                  <Icon name={I.CHEVRON_RIGHT} size="xs" class="ui-text-muted ml-auto" aria-hidden="true" />
                </button>
              )}
            </>
          )}
        </>
      )
    }

    return () => (
      <div class="lib-detail-more">
        <button type="button" ref={trigger} class="lib-icon-btn" aria-label="更多选项" aria-description={progress.available.value ? progress.title.value : undefined} aria-haspopup="dialog" aria-expanded={open.value} aria-controls="lib-film-options" onClick={() => show(false)}>
          <Icon name={I.MORE} size="md" aria-hidden="true" />
        </button>
        {!props.onboarding && data.snapshot.enabled && progress.render()}
        <dialog
          id="lib-film-options"
          class="lib-film-options"
          ref={panel}
          aria-label={sources.value ? '资料来源' : scanMenu.value ? '扫描与匹配' : '更多'}
          onCancel={(event) => {
            event.preventDefault()
            close()
          }}
          onKeydown={keydown}
          onClick={(event) => {
            if (event.target !== panel.value)
              return
            const box = panel.value.getBoundingClientRect()
            if (event.clientX < box.left || event.clientX >= box.right || event.clientY < box.top || event.clientY >= box.bottom)
              close()
          }}
          onPointermove={(event) => {
            if (drag?.id === event.pointerId)
              panel.value!.style.transform = `translateY(${Math.max(0, event.clientY - drag.y)}px)`
          }}
          onPointerup={release}
          onPointercancel={release}
        >
          <div class="lib-film-handle" aria-hidden="true" onPointerdown={start} />
          {(mobile.value || sources.value || scanMenu.value) && (
            <header onPointerdown={start}>
              {(sources.value || scanMenu.value) && (
                <button type="button" aria-label="返回更多" onClick={() => show(false)}>
                  <Icon name={I.LEFT} aria-hidden="true" />
                </button>
              )}
              <h2 ref={heading} tabindex={-1}>{sources.value ? '资料来源' : scanMenu.value ? '扫描与匹配' : '更多'}</h2>
            </header>
          )}
          <div ref={list} class={sources.value ? 'lib-film-sources' : 'lib-film-menu'}>
            {sources.value
              ? rows.value.map(({ name, fields, url, unknown }) => {
                  const fieldList = fields.join('、')
                  const text = (
                    <span>
                      <span class={['lib-film-site', url && 'lib-dt-text-label', unknown && 'is-unknown']}>{name}</span>
                      {fieldList && <span class="lib-film-fields">{fieldList}</span>}
                    </span>
                  )
                  return url
                    ? (
                        <a key={name} class="lib-dt-text-link" href={url} target="_blank" rel="noopener noreferrer" aria-label={[name, fieldList, '在新标签页打开'].filter(Boolean).join('，')}>
                          {text}
                          <Icon name={I.EXTERNAL_LINK} class="shrink-0 text-base" aria-hidden="true" />
                        </a>
                      )
                    : <div key={name}>{text}</div>
                })
              : menu()}
          </div>
        </dialog>
      </div>
    )
  },
})
