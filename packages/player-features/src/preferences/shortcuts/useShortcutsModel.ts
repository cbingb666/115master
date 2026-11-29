import type { ComputedRef, Ref } from 'vue'
import type {
  ActionCatalog,
  ActionKey,
  ActionKeyBindings,
  ActionMetadata,
  KeyBindingConflictsMap,
  KeyBindings,
  ShortcutsCatalog,
  ShortcutsPreference,
} from './shortcuts.types.js'
import { computed, shallowRef } from 'vue'
import { DEFAULT_ACTION_CATALOG } from './shortcuts.catalog.js'
import { DEFAULT_ACTION_KEY_BINDINGS } from './shortcuts.const.js'
import { parseShortcutsPreference } from './shortcuts.preference.js'
import { calculateAllConflicts, getShortcutsTip as formatShortcutsTip, isSameKeyBindings } from './shortcuts.utils.js'

export interface ShortcutRecordingState {
  startRecording: () => void
  stopRecording: () => void
  isRecording: ComputedRef<boolean>
}

export interface ShortcutsModel {
  preference: Ref<ShortcutsPreference>
  conflicts: ComputedRef<KeyBindingConflictsMap>
  recordState: ShortcutRecordingState
  mergedActionMap: ComputedRef<ActionCatalog>
  mergedActionKeyBindings: ComputedRef<ActionKeyBindings>
  mergedDefaultActionKeyBindings: ComputedRef<ActionKeyBindings>
  hasCustomConfig: ComputedRef<boolean>
  getActionList: () => { key: ActionKey, config: ActionMetadata, keyBindings: KeyBindings }[]
  updateActionKeyBindings: (actionKey: ActionKey, keyBindings: KeyBindings) => void
  resetActionKeyBindings: (actionKey: ActionKey) => void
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
  getExtension?: () => ShortcutsCatalog | undefined,
): ShortcutsModel {
  const recordState = useRecordState()
  const mergedActionMap = computed<ActionCatalog>(() => ({
    ...DEFAULT_ACTION_CATALOG,
    ...getExtension?.()?.actionMap,
  }))
  const mergedDefaultActionKeyBindings = computed<ActionKeyBindings>(() => ({
    ...DEFAULT_ACTION_KEY_BINDINGS,
    ...getExtension?.()?.actionKeyBindings,
  }))

  const mergedActionKeyBindings = computed<ActionKeyBindings>(() => {
    const actionMap = mergedActionMap.value
    const userBindings = Object.entries(preference.value?.actionKeyBindings ?? {})
    return {
      ...mergedDefaultActionKeyBindings.value,
      ...Object.fromEntries(userBindings.filter(([key]) => hasOwn(actionMap, key))),
    }
  })
  const conflicts = computed(() => calculateAllConflicts(mergedActionKeyBindings.value))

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
    return Object.entries(mergedActionMap.value).map(([key, config]) => ({
      key,
      config,
      keyBindings: mergedActionKeyBindings.value[key] || [],
    }))
  }

  function updateActionKeyBindings(actionKey: ActionKey, keyBindings: KeyBindings) {
    if (isSameKeyBindings(keyBindings, getDefaultKeyBindings(actionKey))) {
      resetActionKeyBindings(actionKey)
      return
    }

    preference.value.actionKeyBindings = {
      ...preference.value.actionKeyBindings,
      [actionKey]: keyBindings,
    }
  }

  function resetActionKeyBindings(actionKey: ActionKey) {
    const keyBindings = { ...preference.value.actionKeyBindings }
    delete keyBindings[actionKey]
    preference.value.actionKeyBindings = keyBindings
  }

  function resetAllActionKeyBindings() {
    preference.value.actionKeyBindings = {}
  }

  function importPreference(json: string): boolean {
    let raw: unknown
    try {
      raw = JSON.parse(json)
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

  function exportPreference(): string {
    return JSON.stringify(preference.value, null, 2)
  }

  function getShortcutsTip(...actionKeys: ActionKey[]): string {
    return formatShortcutsTip(actionKeys, mergedActionKeyBindings.value)
  }

  return {
    preference,
    conflicts,
    recordState,
    mergedActionMap,
    mergedActionKeyBindings,
    mergedDefaultActionKeyBindings,
    hasCustomConfig,
    getActionList,
    updateActionKeyBindings,
    resetActionKeyBindings,
    resetAllActionKeyBindings,
    exportPreference,
    importPreference,
    getShortcutsTip,
  }
}
