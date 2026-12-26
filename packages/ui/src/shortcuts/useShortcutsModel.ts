import type {
  ActionCatalog,
  ActionKey,
  ActionKeyBindings,
  ActionMetadata,
  KeyBindingConflictsMap,
  KeyBindings,
  ShortcutsCatalog,
  ShortcutsPreference,
} from '@115master/shared/shortcuts'
import type { ComputedRef, Ref } from 'vue'
import { calculateAllConflicts, formatKeyDisplay, getShortcutsTip as formatShortcutsTip, isSameKeyBinding, isSameKeyBindings, parseShortcutsPreference } from '@115master/shared/shortcuts'
import { computed, shallowRef } from 'vue'

export interface ShortcutRecordingState {
  startRecording: () => void
  stopRecording: () => void
  isRecording: ComputedRef<boolean>
}

export interface ShortcutsModel {
  conflicts: ComputedRef<KeyBindingConflictsMap>
  recordState: ShortcutRecordingState
  mergedActionMap: ComputedRef<ActionCatalog>
  mergedActionKeyBindings: ComputedRef<ActionKeyBindings>
  mergedDefaultActionKeyBindings: ComputedRef<ActionKeyBindings>
  hasCustomConfig: ComputedRef<boolean>
  getActionList: () => { key: ActionKey, config: ActionMetadata, keyBindings: KeyBindings }[]
  validateActionKeyBindings: (actionKey: ActionKey, keyBindings: KeyBindings) => string
  updateActionKeyBindings: (actionKey: ActionKey, keyBindings: KeyBindings) => string
  resetActionKeyBindings: (actionKey: ActionKey) => string
  resetAllActionKeyBindings: () => void
  exportPreference: () => string
  importPreference: (json: string) => boolean
  getShortcutsTip: (...actionKeys: ActionKey[]) => string
}

function hasOwn(obj: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key)
}

export function useRecordState(): ShortcutRecordingState {
  const recordingCount = shallowRef(0)
  const isRecording = computed(() => recordingCount.value > 0)

  function startRecording() {
    recordingCount.value++
  }

  function stopRecording() {
    recordingCount.value = Math.max(0, recordingCount.value - 1)
  }

  return { startRecording, stopRecording, isRecording }
}

export function useShortcutsModel(
  preference: Ref<ShortcutsPreference>,
  getCatalog: () => Required<ShortcutsCatalog>,
  parsePreference = parseShortcutsPreference,
): ShortcutsModel {
  const recordState = useRecordState()
  const catalog = computed(() => getCatalog())
  const mergedActionMap = computed(() => catalog.value.actionMap)
  const mergedDefaultActionKeyBindings = computed(() => catalog.value.actionKeyBindings)

  const mergedActionKeyBindings = computed<ActionKeyBindings>(() => {
    const actionMap = mergedActionMap.value
    const userBindings = Object.entries(preference.value?.actionKeyBindings ?? {})
    return {
      ...mergedDefaultActionKeyBindings.value,
      ...Object.fromEntries(userBindings.filter(([key]) => hasOwn(actionMap, key) && !actionMap[key].fixed)),
    }
  })
  function findConflicts(bindings: ActionKeyBindings) {
    const actions = mergedActionMap.value
    return calculateAllConflicts(bindings, (first, second) =>
      hasOwn(actions, first) && hasOwn(actions, second) && actions[first].context === actions[second].context)
  }

  const conflicts = computed(() => findConflicts(mergedActionKeyBindings.value))

  /** 暂未注册的扩展键位仍保留在用户配置里，可以导出或重置。 */
  const hasCustomConfig = computed(() => {
    const actionMap = mergedActionMap.value
    return Object.entries(preference.value?.actionKeyBindings ?? {}).some(([actionKey, bindings]) =>
      !hasOwn(actionMap, actionKey) || !isSameKeyBindings(bindings ?? [], getDefaultKeyBindings(actionKey)),
    )
  })

  function getDefaultKeyBindings(actionKey: ActionKey): KeyBindings {
    const defaults = mergedDefaultActionKeyBindings.value
    return hasOwn(defaults, actionKey) ? defaults[actionKey] : []
  }

  function getActionList() {
    return Object.entries(mergedActionMap.value).filter(([, action]) => !action.hidden).map(([key, config]) => ({
      key,
      config,
      keyBindings: mergedActionKeyBindings.value[key] || [],
    }))
  }

  function bindingShapeError(actionKey: ActionKey, bindings: KeyBindings) {
    const action = mergedActionMap.value[actionKey]
    if (!hasOwn(mergedActionMap.value, actionKey) || action.fixed)
      return '这个操作的快捷键是固定的'
    if (action.maxShortcuts !== undefined && bindings.length > action.maxShortcuts)
      return `最多设置 ${action.maxShortcuts} 个快捷键`
    if (!action.bindingSlots && bindings.some(key => !key))
      return '请移除空键位'
    return ''
  }

  function validateActionKeyBindings(actionKey: ActionKey, keyBindings: KeyBindings) {
    const error = bindingShapeError(actionKey, keyBindings)
    if (error)
      return error
    const actions = mergedActionMap.value
    const overlapping = Object.entries(mergedActionKeyBindings.value)
      .filter(([id]) => id !== actionKey && hasOwn(actions, id) && actions[id].context === actions[actionKey].context)
    for (const [index, binding] of keyBindings.entries()) {
      if (!binding)
        continue
      const overlap = overlapping.find(([, keys]) => keys.some(key => isSameKeyBinding(key, binding)))
      if (overlap)
        return `「${actions[overlap[0]].name}」已使用 ${formatKeyDisplay(binding)}`
      if (keyBindings.slice(0, index).some(key => isSameKeyBinding(key, binding)))
        return '这个操作已使用该快捷键'
    }
    return ''
  }

  function updateActionKeyBindings(actionKey: ActionKey, keyBindings: KeyBindings) {
    const error = validateActionKeyBindings(actionKey, keyBindings)
    if (error)
      return error
    const next = { ...preference.value.actionKeyBindings, [actionKey]: keyBindings }
    if (isSameKeyBindings(keyBindings, getDefaultKeyBindings(actionKey)))
      delete next[actionKey]
    preference.value = { ...preference.value, actionKeyBindings: next }
    return ''
  }

  function resetActionKeyBindings(actionKey: ActionKey) {
    return updateActionKeyBindings(actionKey, getDefaultKeyBindings(actionKey))
  }

  function resetAllActionKeyBindings() {
    preference.value = { ...preference.value, actionKeyBindings: {} }
  }

  function importPreference(json: string): boolean {
    let raw: unknown
    try {
      raw = JSON.parse(json)
    }
    catch {
      return false
    }
    const parsed = parsePreference(raw)
    if (!parsed)
      return false
    const bindings = { ...mergedDefaultActionKeyBindings.value }
    for (const [id, keys] of Object.entries(parsed.actionKeyBindings)) {
      if (!hasOwn(mergedActionMap.value, id))
        continue
      if (bindingShapeError(id, keys))
        return false
      bindings[id] = keys
    }
    if (findConflicts(bindings).size)
      return false
    preference.value = parsed
    return true
  }

  function exportPreference(): string {
    return JSON.stringify(preference.value, null, 2)
  }

  function getShortcutsTip(...actionKeys: ActionKey[]): string {
    return formatShortcutsTip(actionKeys, mergedActionKeyBindings.value)
  }

  return {
    conflicts,
    recordState,
    mergedActionMap,
    mergedActionKeyBindings,
    mergedDefaultActionKeyBindings,
    hasCustomConfig,
    getActionList,
    validateActionKeyBindings,
    updateActionKeyBindings,
    resetActionKeyBindings,
    resetAllActionKeyBindings,
    exportPreference,
    importPreference,
    getShortcutsTip,
  }
}
