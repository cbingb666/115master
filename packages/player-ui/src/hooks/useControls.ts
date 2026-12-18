import type { Ref } from 'vue'
import type { PlayerContext } from './usePlayerProvide'
import { useActiveElement, useDebounceFn, useElementHover, useElementSize, useEventListener, useThrottleFn } from '@vueuse/core'
import { computed, onUnmounted, shallowReactive, shallowRef, watch, watchEffect } from 'vue'

/** 延迟隐藏控制栏时间 */
const DELAY_HIDE_CONTROLS_TIME = 1000
/** 控制栏鼠标移动节流时间 */
const ROOT_MOUSE_MOVE_THROTTLE_TIME = 200
/** 控制栏鼠标离开防抖时间 */
const ROOT_MOUSE_LEAVE_DEBOUNCE_TIME = 30
/** 控制栏锁定时间 */
const LOCK_CONTROLS_TIMEOUT = 1000

/** 控制栏 */
export function useControls(ctx: Pick<PlayerContext, 'refs' | 'rootProps' | 'rootPropsVm' | 'modal' | 'cssVar' | 'videoColor'> & {
  subtitles: Pick<PlayerContext['subtitles'], 'panelOpen'>
  clipModeActive?: Readonly<Ref<boolean>>
}) {
  const visible = shallowRef(true)
  const mainRef = shallowRef<HTMLDivElement | null>(null)
  const transportRef = shallowRef<HTMLDivElement | null>(null)
  const headerRef = shallowRef<HTMLDivElement | null>(null)
  const progressCueRef = shallowRef<HTMLDivElement | null>(null)
  const clipToolbarRef = shallowRef<HTMLDivElement | null>(null)
  const { height: headerHeight } = useElementSize(headerRef, undefined, { box: 'border-box' })
  const { width: mainWidth, height: mainHeight } = useElementSize(mainRef, undefined, { box: 'border-box' })
  const { height: transportHeight } = useElementSize(transportRef, undefined, { box: 'border-box' })
  const { height: rawClipToolbarHeight } = useElementSize(clipToolbarRef, undefined, { box: 'border-box' })
  /** 包含向上展开的胶囊及键盘操作，避免移出控制栏矩形后自动隐藏。 */
  const hovered = useElementHover(mainRef)
  const progressCueHovered = useElementHover(progressCueRef, { triggerOnRemoval: true })
  const active = useActiveElement()
  const keyboard = shallowRef(false)
  const focused = computed(() => keyboard.value && !!active.value && (
    mainRef.value?.contains(active.value)
    || (visible.value && progressCueRef.value?.contains(active.value))
  ))

  // 同一元素保持焦点时，鼠标与键盘切换也应更新控制栏的保持状态。
  useEventListener(document, 'keydown', () => {
    keyboard.value = true
  }, { capture: true })
  useEventListener(document, 'pointerdown', () => {
    keyboard.value = false
  }, { capture: true })

  const layerVisible = shallowReactive({ header: false, bar: false })
  const fullyHidden = computed(() => !visible.value && !layerVisible.header && !layerVisible.bar)

  function setLayerVisible(layer: 'header' | 'bar', value: boolean) {
    layerVisible[layer] = value
  }

  /** 是否正在拖拽进度条 */
  const isDragging = shallowRef(false)

  /** 是否有弹窗打开 */
  const hasOpenPopup = shallowRef(false)

  /** 是否禁止鼠标离开控制栏 */
  const disabledHideOnMouseLeave = shallowRef(false)

  /** 控制栏区域 hover 状态 */
  const isHovering = shallowRef(false)

  const drawerOpen = computed(() => ctx.subtitles.panelOpen.value
    || ctx.videoColor.panelOpen.value
    || ctx.rootPropsVm.showPlaylist.value)

  const clipModeLocked = computed(() => Boolean(ctx.clipModeActive?.value))

  /** 是否禁止自动隐藏控制栏（hover 优先，其次是拖拽、弹窗和 A-B 选区） */
  const disabledAutoHide = computed(
    () => isHovering.value
      || hovered.value
      || (visible.value && progressCueRef.value !== null && progressCueHovered.value)
      || focused.value
      || isDragging.value
      || hasOpenPopup.value
      || ctx.modal.active.value
      || drawerOpen.value
      || clipModeLocked.value,
  )

  /** 隐藏控制栏计时器 */
  let hideControlsTimer: number | null = null

  /** 控制栏离开隐藏锁定计时器 */
  let hideControlsLeaveLockTimer: number | null = null

  const bottomControlsHeight = computed(() => {
    const element = mainRef.value
    if (!element)
      return 0
    return mainHeight.value || element.offsetHeight
  })
  const clipToolbarHeight = computed(() => {
    const element = clipToolbarRef.value
    if (!element)
      return 0
    return rawClipToolbarHeight.value || element.offsetHeight
  })
  const lastBottomControlOffsets = shallowRef({ transport: 0, full: 0 })

  /** 是否显示遮罩层 */
  const isMaskVisible = computed(
    () => [
      isHovering.value,
      hasOpenPopup.value,
    ].some(Boolean),
  )

  /** 显示控制栏 */
  const show = () => {
    visible.value = true
  }

  /** 隐藏控制栏 */
  const hide = () => {
    visible.value = false
  }

  /** 清除隐藏控制栏计时器 */
  const stopAutoHideTimer = () => {
    if (hideControlsTimer !== null) {
      clearTimeout(hideControlsTimer)
      hideControlsTimer = null
    }
  }

  /** 处理自动隐藏控制栏 */
  const handleAutoHide = () => {
    if (disabledAutoHide.value) {
      return
    }
    hide()
  }

  /** 延迟隐藏控制栏 */
  const startAutoHideTimer = () => {
    if (disabledAutoHide.value) {
      return
    }
    stopAutoHideTimer()
    hideControlsTimer = window.setTimeout(
      handleAutoHide,
      DELAY_HIDE_CONTROLS_TIME,
    )
  }

  /** 唤醒控制栏并恢复自动隐藏 */
  const wake = () => {
    show()
    startAutoHideTimer()
  }

  watch([drawerOpen, ctx.modal.active, clipModeLocked], ([drawer, modal, clipMode]) => {
    if (drawer || modal || clipMode) {
      show()
      stopAutoHideTimer()
      return
    }
    startAutoHideTimer()
  })

  /** 设置是否禁止鼠标离开控制栏 */
  const setDisabledHideOnMouseLeave = (value: boolean) => {
    disabledHideOnMouseLeave.value = value
  }

  /**
   * 锁定控制栏，在指定时间后自动解锁
   * @description
   * 1. 锁定期间，控制栏不会自动隐藏
   * 2. 锁定期间，鼠标离开控制栏不会触发隐藏
   * 3. 超时解锁后，恢复上锁前的状态
   * @param timeout 锁定时间，单位：毫秒
   */
  const lockControlsWithTimeoutUnlock = (timeout = LOCK_CONTROLS_TIMEOUT) => {
    if (hideControlsLeaveLockTimer !== null) {
      clearTimeout(hideControlsLeaveLockTimer)
    }

    disabledHideOnMouseLeave.value = true
    stopAutoHideTimer()
    hideControlsLeaveLockTimer = window.setTimeout(() => {
      hideControlsLeaveLockTimer = null
      disabledHideOnMouseLeave.value = false
      startAutoHideTimer()
    }, timeout)
  }

  /** 鼠标移动 */
  const handleRootMouseMove = useThrottleFn(() => {
    show()
    startAutoHideTimer()
  }, ROOT_MOUSE_MOVE_THROTTLE_TIME)

  /** 鼠标离开 */
  const handleRootMouseLeave = useDebounceFn(() => {
    if (disabledHideOnMouseLeave.value || disabledAutoHide.value) {
      return
    }

    stopAutoHideTimer()
    hide()
  }, ROOT_MOUSE_LEAVE_DEBOUNCE_TIME)

  watch([visible, mainWidth, transportRef, transportHeight, bottomControlsHeight], () => {
    const main = mainRef.value
    const transport = transportRef.value
    const full = bottomControlsHeight.value
    if (visible.value && main && transport && full > 0) {
      lastBottomControlOffsets.value = {
        transport: main.offsetHeight - transport.offsetTop,
        full,
      }
    }
  }, { flush: 'post' })

  watch([visible, bottomControlsHeight, () => ctx.rootProps?.controlsDisabled], ([shown, height, disabled]) => {
    if (ctx.cssVar)
      ctx.cssVar.safeAreaBottom.value = `${shown && !disabled ? height : 0}px`
  })

  let lastHeaderHeight = 0

  watchEffect(() => {
    if (!ctx.cssVar)
      return

    const header = headerRef.value
    const measured = header && !isDragging.value
      ? headerHeight.value || header.offsetHeight
      : 0

    if (measured > 0)
      lastHeaderHeight = measured

    const active = (visible.value || layerVisible.header) && !isDragging.value
    ctx.cssVar.safeAreaTop.value = `${active ? (measured || lastHeaderHeight) : 0}px`
  }, { flush: 'post' })

  // 监听
  useEventListener(ctx.refs.rootRef, 'mousemove', handleRootMouseMove)
  useEventListener(ctx.refs.rootRef, 'mouseleave', handleRootMouseLeave)

  onUnmounted(() => {
    stopAutoHideTimer()
    if (hideControlsLeaveLockTimer !== null)
      clearTimeout(hideControlsLeaveLockTimer)
  })

  /** 设置 hover 状态 */
  const setHovering = (hovering: boolean) => {
    isHovering.value = hovering
  }

  /** 设置拖拽状态 */
  const setDragging = (dragging: boolean) => {
    isDragging.value = dragging
  }

  /** 设置弹窗状态 */
  const setHasOpenPopup = (hasPopup: boolean) => {
    hasOpenPopup.value = hasPopup
  }

  return {
    visible,
    fullyHidden,
    setLayerVisible,
    lastBottomControlOffsets,
    mainRef,
    transportRef,
    headerRef,
    progressCueRef,
    clipToolbarRef,
    clipToolbarHeight,
    active,
    keyboard,
    disabledHideOnMouseLeave,
    disabledAutoHide,
    isHovering,
    isDragging,
    isMaskVisible,
    hasOpenPopup,
    setHovering,
    setDragging,
    setHasOpenPopup,
    setDisabledHideOnMouseLeave,
    lockControlsWithTimeoutUnlock,
    startAutoHideTimer,
    stopAutoHideTimer,
    wake,
  }
}
