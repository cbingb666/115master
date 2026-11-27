import type { ComputedRef, Ref } from 'vue'
import type {
  ActionCatalog,
  ActionKey,
  ActionKeyBindings,
  ActionMap,
  DefaultActionKey,
  KeyBindings,
  ShortcutsCatalog,
  ShortcutsPreference,
} from './shortcuts.types'
import type { PlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import {
  tryOnUnmounted,
  useEventListener,
} from '@vueuse/core'
import {
  computed,
  shallowRef,
} from 'vue'
import {
  DEFAULT_ACTION_MAP,
} from './shortcuts.actions'
import {
  DEFAULT_ACTION_KEY_BINDINGS,
} from './shortcuts.const'
import {
  parseShortcutsPreference,
} from './shortcuts.preference'
import {
  getShortcutsTip as _getShortcutsTip,
  calculateAllConflicts,
  isEditableElement,
  isSameKeyBindings,
  matchAction,
} from './shortcuts.utils'

const hasOwn = (obj: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(obj, key)

/**
 * 录制状态 Hook
 * @returns 录制状态管理
 */
export function useRecordState() {
  /**
   * 全局录制状态计数器
   * 用于跟踪当前有多少个 KeyRecorder 正在录制
   */
  const recordingCount = shallowRef(0)

  /** 检查是否正在录制 */
  const isRecording = computed(() => {
    return recordingCount.value > 0
  })

  /** 开始录制 */
  function startRecording() {
    recordingCount.value++
  }

  /** 结束录制 */
  function stopRecording() {
    recordingCount.value = Math.max(0, recordingCount.value - 1)
  }

  return {
    startRecording,
    stopRecording,
    isRecording,
  }
}

/**
 * 快捷键动作监听
 * @param ctx 播放器上下文
 */
export function useShortcutsActionListener(
  ctx: PlayerContext,
  recordState: ReturnType<typeof useRecordState>,
  mergedActionMap: ComputedRef<ActionMap>,
  mergedActionKeyBindings: ComputedRef<ActionKeyBindings>,
) {
  const cleanEventKeydown = useEventListener('keydown', handleKeydown)
  const cleanEventKeyup = useEventListener('keyup', handleKeyup)

  function handleKeydown(event: KeyboardEvent) {
    if (recordState.isRecording.value)
      return

    if (event.target instanceof Element && event.target.closest('[data-ui-drawer-modal="false"]'))
      return

    // 弹窗或外部控制抑制打开时不触发新的快捷键，保留 keyup 以结束已按住的长按动作。
    if (ctx.popupActive.value || ctx.rootProps?.controlsDisabled)
      return

    // 如果目标是可编辑元素，不处理快捷键
    if (isEditableElement(event.target))
      return

    const action = matchAction(
      event,
      mergedActionKeyBindings.value,
      mergedActionMap.value,
    )
    if (!action)
      return

    const modal = ctx.modal.element.value

    if (ctx.modal.active.value && (!modal?.hasAttribute('data-app-xplayer-shortcuts') || !action.action.allowInModal))
      return

    event.preventDefault()
    if (event.repeat && !action.action?.allowRepeat)
      return
    action.action?.keydown?.(ctx, event, action)
  }

  function handleKeyup(event: KeyboardEvent) {
    if (recordState.isRecording.value)
      return

    if (event.target instanceof Element && event.target.closest('[data-ui-drawer-modal="false"]'))
      return

    // 弹窗打开时不处理快捷键，避免吞掉弹窗内的交互（如 Space 激活按钮）
    if (ctx.popupActive.value)
      return

    // 如果目标是可编辑元素，不处理快捷键
    if (isEditableElement(event.target))
      return

    const action = matchAction(
      event,
      mergedActionKeyBindings.value,
      mergedActionMap.value,
    )
    if (!action)
      return

    const modal = ctx.modal.element.value

    if (ctx.modal.active.value && (!modal?.hasAttribute('data-app-xplayer-shortcuts') || !action.action.allowInModal))
      return

    event.preventDefault()
    action.action.keyup?.(ctx, event, action)
  }

  function clean() {
    cleanEventKeydown()
    cleanEventKeyup()
  }

  tryOnUnmounted(clean)

  return {
    clean,
  }
}

/** 快捷键偏好 Hook */
export function useShortcutsPreference(ctx: PlayerContext) {
  const state = ctx.rootPropsVm.shortcutsPreference
  return state
}

/**
 * 快捷键配置模型。
 */
export function useShortcutsModel(
  preference: Ref<ShortcutsPreference>,
  extension: () => ShortcutsCatalog | undefined = () => undefined,
) {
  /** 录制状态管理 */
  const recordState = useRecordState()

  /** 合并后的动作表 */
  const mergedActionMap = computed<ActionCatalog>(() => {
    return {
      ...DEFAULT_ACTION_MAP,
      ...extension()?.actionMap || {},
    }
  })

  const activePreferenceBindings = computed<ActionKeyBindings>(() => {
    const actionMap = mergedActionMap.value
    const rawBindings = preference.value?.actionKeyBindings
    if (!rawBindings)
      return {}
    return Object.fromEntries(
      Object.entries(rawBindings).filter(([key]) => hasOwn(actionMap, key)),
    )
  })

  /** 合并后的动作映射表 */
  const mergedActionKeyBindings = computed<ActionKeyBindings>(() => {
    return {
      ...DEFAULT_ACTION_KEY_BINDINGS,
      ...(extension()?.actionKeyBindings || {}),
      ...activePreferenceBindings.value,
    }
  })

  /** 合并后的默认动作映射表 (不包含用户自定义的映射) */
  const mergedDefaultActionKeyBindings = computed<ActionKeyBindings>(() => {
    return {
      ...DEFAULT_ACTION_KEY_BINDINGS,
      ...(extension()?.actionKeyBindings || {}),
    }
  })

  /** 获取动作列表（带配置信息） */
  function getActionList() {
    return Object.entries(mergedActionMap.value).map(([key, config]) => ({
      key,
      config,
      keyBindings: mergedActionKeyBindings.value[key] || [],
    }))
  }

  /** 更新单个动作的快捷键映射 */
  function updateActionKeyBindings(
    actionKey: ActionKey,
    keyBindings: KeyBindings,
  ) {
    /** 如果和默认值相同，重置 */
    const defaultKeyBindings = hasOwn(mergedDefaultActionKeyBindings.value, actionKey)
      ? mergedDefaultActionKeyBindings.value[actionKey]
      : []
    if (isSameKeyBindings(keyBindings, defaultKeyBindings)) {
      resetActionKeyBindings(actionKey)
      return
    }

    /** 更新 */
    preference.value.actionKeyBindings = {
      ...preference.value.actionKeyBindings,
      [actionKey]: keyBindings,
    }
  }

  /** 重置单个动作的快捷键为默认值 */
  function resetActionKeyBindings(actionKey: ActionKey) {
    const keyBindings = { ...preference.value.actionKeyBindings }
    delete keyBindings[actionKey]
    preference.value.actionKeyBindings = keyBindings
  }

  /** 重置所有快捷键为默认值 */
  function resetAllActionKeyBindings() {
    preference.value.actionKeyBindings = {}
  }

  /** 已保存的自定义配置，包括暂未注册的扩展动作 */
  const hasCustomConfig = computed(() => {
    const actionMap = mergedActionMap.value
    const defaults = mergedDefaultActionKeyBindings.value
    return Object.entries(preference.value?.actionKeyBindings ?? {}).some(([actionKey, bindings]) => {
      if (!hasOwn(actionMap, actionKey))
        return true
      const defaultBindings = hasOwn(defaults, actionKey) ? defaults[actionKey] : []
      return !isSameKeyBindings(bindings ?? [], defaultBindings)
    })
  })

  /** 冲突映射表 */
  const conflicts = computed(() => {
    return calculateAllConflicts(mergedActionKeyBindings.value)
  })

  /** 导入偏好 */
  function importPreference(jsonStr: string): boolean {
    let raw: unknown
    try {
      raw = JSON.parse(jsonStr)
    }
    catch {
      return false
    }
    const parsed = parseShortcutsPreference(raw)
    if (!parsed)
      return false
    preference.value = parsed
    return true
  }

  /** 导出偏好 */
  function exportPreference(): string {
    return JSON.stringify(preference.value, null, 2)
  }

  /**
   * 获取动作的快捷键提示文本
   * @returns 快捷键提示文本
   */
  function getShortcutsTip(...args: (DefaultActionKey | ActionKey)[]) {
    return _getShortcutsTip(args, mergedActionKeyBindings.value)
  }

  return {
    /** 快捷键偏好 */
    preference,
    /** 冲突映射表 */
    conflicts,
    /** 录制状态管理 */
    recordState,
    /** 合并后的动作表 */
    mergedActionMap,
    /** 合并后的动作映射表 */
    mergedActionKeyBindings,
    /** 合并后的默认动作映射表 (不包含用户自定义的映射) */
    mergedDefaultActionKeyBindings,
    /** 检查是否有自定义配置 */
    hasCustomConfig,
    /** 获取动作列表 */
    getActionList,
    /** 更新单个动作的快捷键映射 */
    updateActionKeyBindings,
    /** 重置单个动作的快捷键为默认值 */
    resetActionKeyBindings,
    /** 重置所有快捷键为默认值 */
    resetAllActionKeyBindings,
    /** 导出配置 */
    exportPreference,
    /** 导入配置 */
    importPreference,
    /** 获取动作的快捷键提示文本 */
    getShortcutsTip,
  }
}

/**
 * 快捷键运行时。
 * @param ctx 播放器上下文
 */
export function useShortcuts(ctx: PlayerContext) {
  const model = useShortcutsModel(
    useShortcutsPreference(ctx),
    () => ctx.rootProps.shortcutsExt,
  )

  const actionMap = computed<ActionMap>(() => ({
    ...DEFAULT_ACTION_MAP,
    ...ctx.rootProps.shortcutsExt?.actionMap || {},
  }))

  const actionListener = useShortcutsActionListener(
    ctx,
    model.recordState,
    actionMap,
    model.mergedActionKeyBindings,
  )

  return {
    ...model,
    actionListener,
  }
}
