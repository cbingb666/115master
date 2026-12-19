import type { InjectionKey } from 'vue'
import type {
  ToastContextState,
  ToastEntry,
  ToastHandle,
  ToastOptions,
  ToastPipMirror,
  ToastPromiseMessages,
  ToastService,
  ToastServiceOptions,
  ToastType,
} from './types'
import { effectScope, getCurrentInstance, inject, provide, shallowRef, watchEffect } from 'vue'
import { useReducedMotion } from '../../motion'

const DEFAULT_DURATIONS: Record<ToastType, number> = {
  success: 3000,
  info: 3000,
  warning: 4500,
  error: 6000,
  loading: 0,
}

const ACTION_MIN_DURATION_MS = 6000
const DEFAULT_MAX_QUEUE = 5
const DEFAULT_DEDUPE_WINDOW_MS = 3000
const DEFAULT_EXIT_DURATION_MS = 160
const DEFAULT_RESUME_MIN_REMAINING_MS = 1200

export const toastServiceKey: InjectionKey<ToastService> = Symbol('115master-ui-toast-service')

let sequence = 0

function nextToastId(): string {
  return `ui-toast-${++sequence}`
}

function normalizeMessage(
  message: string | ToastOptions,
  options: ToastOptions | undefined,
  type: ToastType,
): ToastOptions {
  if (typeof message === 'string')
    return { ...options, content: message, type }
  return { ...options, ...message, type: message.type ?? type }
}

function resolveDuration(type: ToastType, duration: number | undefined, hasAction: boolean): number {
  if (typeof duration === 'number' && Number.isFinite(duration) && duration >= 0)
    return duration
  const base = DEFAULT_DURATIONS[type]
  if (type === 'loading' || base === 0)
    return 0
  return hasAction ? Math.max(ACTION_MIN_DURATION_MS, base) : base
}

function resolveDedupeKey(options: ToastOptions, type: ToastType, id: string): string {
  if (options.dedupeKey)
    return options.dedupeKey
  if (typeof options.content === 'string' || options.content === undefined) {
    const title = options.title ?? ''
    const content = typeof options.content === 'string' ? options.content : ''
    const description = options.description ?? ''
    if (title || content || description)
      return `${type}::${title}::${content}${description ? `::${description}` : ''}`
  }
  return id
}

function resolveCloseHandler(options: ToastOptions): (() => void) | undefined {
  if (options.onClose && options.closeCallback) {
    return () => {
      options.onClose?.()
      options.closeCallback?.()
    }
  }
  return options.onClose ?? options.closeCallback
}

function mergeContexts(sources: ReadonlyArray<() => ToastContextState>): ToastContextState {
  const merged: ToastContextState = {}
  for (const read of sources) {
    const current = read()
    if (current.surface !== undefined)
      merged.surface = current.surface
    if (current.topOffset !== undefined)
      merged.topOffset = current.topOffset
    if (current.hostIsolated !== undefined)
      merged.hostIsolated = current.hostIsolated
    if (current.portalTarget !== undefined)
      merged.portalTarget = current.portalTarget
    if (current.stopActivationKeys !== undefined)
      merged.stopActivationKeys = current.stopActivationKeys
  }
  return merged
}

export function createToastService(config: ToastServiceOptions = {}): ToastService {
  const maxQueue = Math.max(1, config.maxQueue ?? DEFAULT_MAX_QUEUE)
  const dedupeWindowMs = Math.max(0, config.dedupeWindowMs ?? DEFAULT_DEDUPE_WINDOW_MS)
  const exitDurationMs = Math.max(0, config.exitDurationMs ?? DEFAULT_EXIT_DURATION_MS)
  const resumeMinRemainingMs = Math.max(0, config.resumeMinRemainingMs ?? DEFAULT_RESUME_MIN_REMAINING_MS)

  const entries = shallowRef<readonly ToastEntry[]>([])
  const paused = shallowRef(false)
  const context = shallowRef<ToastContextState>({})
  const pipMirror = shallowRef<ToastPipMirror | null>(null)
  const reducedMotion = useReducedMotion()

  const pauseReasons = new Set<string>()
  const activeTimers = new Map<string, { handle: ReturnType<typeof setTimeout>, startedAt: number }>()
  const exitTimers = new Map<string, ReturnType<typeof setTimeout>>()
  const closedIds = new Set<string>()
  const contextSources: Array<() => ToastContextState> = []
  const pipMirrors: ToastPipMirror[] = []
  let contextScope = effectScope(true)

  function emitEntries(next: ToastEntry[]): void {
    entries.value = next
  }

  function clearActiveTimer(id: string): void {
    const active = activeTimers.get(id)
    if (!active)
      return
    clearTimeout(active.handle)
    activeTimers.delete(id)
  }

  function clearExitTimer(id: string): void {
    const handle = exitTimers.get(id)
    if (!handle)
      return
    clearTimeout(handle)
    exitTimers.delete(id)
  }

  function scheduleTimer(entry: ToastEntry): void {
    clearActiveTimer(entry.id)
    if (paused.value || entry.phase === 'leaving' || entry.actionPending || entry.duration <= 0)
      return
    const remaining = Math.max(0, entry.remaining)
    if (remaining <= 0) {
      dismiss(entry.id)
      return
    }
    const startedAt = Date.now()
    const handle = setTimeout(() => {
      activeTimers.delete(entry.id)
      dismiss(entry.id)
    }, remaining)
    activeTimers.set(entry.id, { handle, startedAt })
  }

  function notifyClosed(entry: ToastEntry): void {
    if (closedIds.has(entry.id))
      return
    closedIds.add(entry.id)
    entry.onClose?.()
  }

  function removeEntry(id: string): void {
    clearActiveTimer(id)
    clearExitTimer(id)
    const current = entries.value
    const index = current.findIndex(item => item.id === id)
    if (index === -1)
      return
    const target = current[index]!
    const next = [...current.slice(0, index), ...current.slice(index + 1)]
    emitEntries(next)
    notifyClosed(target)
  }

  function createHandle(id: string): ToastHandle {
    const dismissSelf = () => dismiss(id)
    return {
      id,
      update: patch => update(id, patch),
      dismiss: dismissSelf,
      hide: dismissSelf,
      destroy: () => dismiss(id, { immediate: true }),
    }
  }

  function trimOverflow(): void {
    const active = entries.value.filter(item => item.phase !== 'leaving')
    if (active.length <= maxQueue)
      return
    let overflow = active.length - maxQueue
    /** 优先淘汰最早的非 loading 条目，其次最早的任意条目 */
    const candidates = [
      ...[...active].reverse().filter(item => item.type !== 'loading'),
      ...[...active].reverse().filter(item => item.type === 'loading'),
    ]
    for (const candidate of candidates) {
      if (overflow <= 0)
        break
      removeEntry(candidate.id)
      overflow -= 1
    }
  }

  function create(options: ToastOptions): ToastHandle {
    const type: ToastType = options.type ?? 'info'
    const now = Date.now()
    const explicitId = options.id
    const id = explicitId ?? nextToastId()
    const dedupeKey = resolveDedupeKey(options, type, id)

    // 显式相同 ID：原地更新
    if (explicitId) {
      const sameId = entries.value.find(item => item.id === explicitId && item.phase !== 'leaving')
      if (sameId) {
        update(explicitId, options)
        return createHandle(explicitId)
      }
    }

    // 智能去重合并：在时间窗内同 dedupeKey 原地累加计数并重置计时器
    if (dedupeWindowMs > 0) {
      const existingIndex = entries.value.findIndex(
        item => item.phase !== 'leaving' && item.dedupeKey === dedupeKey && now - item.updatedAt <= dedupeWindowMs,
      )
      if (existingIndex !== -1) {
        const existing = entries.value[existingIndex]!
        const nextDuration = options.duration !== undefined
          ? resolveDuration(type, options.duration, Boolean(options.action ?? existing.action))
          : existing.duration
        const updated: ToastEntry = {
          ...existing,
          count: existing.count + 1,
          updatedAt: now,
          bumpedAt: now,
          duration: nextDuration,
          remaining: nextDuration,
          timerGeneration: existing.timerGeneration + 1,
          onClose: resolveCloseHandler(options) ?? existing.onClose,
        }
        const next = entries.value.filter((_, idx) => idx !== existingIndex)
        next.unshift(updated)
        emitEntries(next)
        scheduleTimer(updated)
        return createHandle(updated.id)
      }
    }

    const duration = resolveDuration(type, options.duration, Boolean(options.action))
    const entry: ToastEntry = {
      id,
      dedupeKey,
      type,
      title: options.title,
      content: options.content,
      description: options.description,
      duration,
      remaining: duration,
      closable: options.closable ?? true,
      compact: options.compact ?? false,
      action: options.action,
      actionPending: false,
      className: options.className,
      count: 1,
      createdAt: now,
      updatedAt: now,
      bumpedAt: 0,
      morphedAt: 0,
      phase: 'entering',
      timerGeneration: 1,
      onClose: resolveCloseHandler(options),
    }

    closedIds.delete(id)
    emitEntries([entry, ...entries.value])
    trimOverflow()
    scheduleTimer(entry)
    return createHandle(id)
  }

  function update(id: string, patch: Partial<ToastOptions>): void {
    const index = entries.value.findIndex(item => item.id === id)
    if (index === -1)
      return
    const current = entries.value[index]!
    if (current.phase === 'leaving')
      return

    const now = Date.now()
    const nextType = patch.type ?? current.type
    const typeChanged = patch.type !== undefined && patch.type !== current.type
    const nextAction = 'action' in patch ? patch.action : current.action
    let nextDuration = current.duration
    let nextRemaining = current.remaining
    let timerGeneration = current.timerGeneration

    if (patch.duration !== undefined) {
      nextDuration = resolveDuration(nextType, patch.duration, Boolean(nextAction))
      nextRemaining = nextDuration
      timerGeneration += 1
    }
    else if (typeChanged) {
      nextDuration = resolveDuration(nextType, undefined, Boolean(nextAction))
      nextRemaining = nextDuration
      timerGeneration += 1
    }
    else if ('action' in patch && nextAction && nextType !== 'loading' && nextDuration > 0 && nextDuration < ACTION_MIN_DURATION_MS) {
      nextDuration = ACTION_MIN_DURATION_MS
      nextRemaining = nextDuration
      timerGeneration += 1
    }

    const nextTitle = 'title' in patch ? patch.title : current.title
    const nextContent = 'content' in patch ? patch.content : current.content
    const nextDescription = 'description' in patch ? patch.description : current.description
    const nextDedupeKey = patch.dedupeKey
      ?? resolveDedupeKey({ title: nextTitle, content: nextContent, description: nextDescription }, nextType, id)

    const updated: ToastEntry = {
      ...current,
      type: nextType,
      dedupeKey: nextDedupeKey,
      title: nextTitle,
      content: nextContent,
      description: nextDescription,
      duration: nextDuration,
      remaining: nextRemaining,
      closable: patch.closable ?? current.closable,
      compact: patch.compact ?? current.compact,
      action: nextAction,
      actionPending: 'action' in patch ? false : current.actionPending,
      className: patch.className ?? current.className,
      updatedAt: now,
      morphedAt: typeChanged ? now : current.morphedAt,
      timerGeneration,
      onClose: resolveCloseHandler(patch) ?? current.onClose,
    }

    const next = [...entries.value]
    next[index] = updated
    emitEntries(next)
    scheduleTimer(updated)
  }

  function dismiss(id?: string, options?: { immediate?: boolean }): void {
    if (id === undefined) {
      clear()
      return
    }
    const index = entries.value.findIndex(item => item.id === id)
    if (index === -1)
      return
    const current = entries.value[index]!
    clearActiveTimer(id)

    if (options?.immediate || exitDurationMs === 0 || reducedMotion.value) {
      removeEntry(id)
      return
    }
    if (current.phase === 'leaving')
      return

    const next = [...entries.value]
    next[index] = { ...current, phase: 'leaving' }
    emitEntries(next)

    clearExitTimer(id)
    const handle = setTimeout(() => {
      exitTimers.delete(id)
      removeEntry(id)
    }, exitDurationMs)
    exitTimers.set(id, handle)
  }

  function clear(): void {
    const current = [...entries.value]
    for (const entry of current) {
      clearActiveTimer(entry.id)
      clearExitTimer(entry.id)
    }
    emitEntries([])
    for (const entry of current)
      notifyClosed(entry)
  }

  function pause(reason: string): void {
    const wasPaused = pauseReasons.size > 0
    pauseReasons.add(reason)
    if (wasPaused)
      return
    paused.value = true
    const now = Date.now()
    let changed = false
    const next = entries.value.map((entry) => {
      const active = activeTimers.get(entry.id)
      if (!active)
        return entry
      clearTimeout(active.handle)
      activeTimers.delete(entry.id)
      const elapsed = Math.max(0, now - active.startedAt)
      changed = true
      return {
        ...entry,
        remaining: Math.max(0, entry.remaining - elapsed),
      }
    })
    if (changed)
      emitEntries(next)
  }

  function resume(reason: string): void {
    if (!pauseReasons.delete(reason))
      return
    if (pauseReasons.size > 0)
      return
    paused.value = false
    let changed = false
    const next = entries.value.map((entry) => {
      if (entry.phase === 'leaving' || entry.actionPending || entry.duration <= 0)
        return entry
      if (entry.remaining > 0 && entry.remaining < resumeMinRemainingMs) {
        changed = true
        return {
          ...entry,
          remaining: Math.min(entry.duration, resumeMinRemainingMs),
          timerGeneration: entry.timerGeneration + 1,
        }
      }
      return entry
    })
    if (changed)
      emitEntries(next)
    for (const entry of next)
      scheduleTimer(entry)
  }

  async function runAction(id: string): Promise<void> {
    const index = entries.value.findIndex(item => item.id === id)
    if (index === -1)
      return
    const current = entries.value[index]!
    const action = current.action
    if (!action || current.actionPending || current.phase === 'leaving')
      return

    clearActiveTimer(id)
    const pendingList = [...entries.value]
    pendingList[index] = { ...current, actionPending: true }
    emitEntries(pendingList)

    try {
      await action.onClick()
      if (action.closeOnClick !== false) {
        dismiss(id)
      }
    }
    finally {
      const latestIndex = entries.value.findIndex(item => item.id === id)
      if (latestIndex !== -1) {
        const latest = entries.value[latestIndex]!
        if (latest.actionPending && latest.phase !== 'leaving') {
          const restored = [...entries.value]
          const nextRemaining = latest.duration > 0
            ? Math.min(latest.duration, Math.max(latest.remaining, resumeMinRemainingMs))
            : latest.remaining
          const restoredEntry: ToastEntry = {
            ...latest,
            actionPending: false,
            remaining: nextRemaining,
            timerGeneration: latest.timerGeneration + 1,
          }
          restored[latestIndex] = restoredEntry
          emitEntries(restored)
          scheduleTimer(restoredEntry)
        }
      }
    }
  }

  function rebuildContextWatch(): void {
    contextScope.stop()
    contextScope = effectScope(true)
    if (contextSources.length === 0) {
      context.value = {}
      return
    }
    contextScope.run(() => {
      watchEffect(() => {
        context.value = mergeContexts(contextSources)
      })
    })
  }

  function registerContext(source: () => ToastContextState): () => void {
    contextSources.push(source)
    rebuildContextWatch()
    let active = true
    return () => {
      if (!active)
        return
      active = false
      const idx = contextSources.indexOf(source)
      if (idx !== -1)
        contextSources.splice(idx, 1)
      rebuildContextWatch()
    }
  }

  function registerPipMirror(mirror: ToastPipMirror): () => void {
    pipMirrors.push(mirror)
    pipMirror.value = pipMirrors[pipMirrors.length - 1] ?? null
    let active = true
    return () => {
      if (!active)
        return
      active = false
      const idx = pipMirrors.indexOf(mirror)
      if (idx !== -1)
        pipMirrors.splice(idx, 1)
      pipMirror.value = pipMirrors[pipMirrors.length - 1] ?? null
    }
  }

  function promise<T>(
    task: Promise<T> | (() => Promise<T>),
    messages: ToastPromiseMessages<T>,
  ): Promise<T> {
    const handle = create(normalizeMessage(messages.loading, { dedupeKey: nextToastId() }, 'loading'))
    const promiseTask = typeof task === 'function' ? Promise.resolve().then(task) : task
    return promiseTask.then(
      (value) => {
        const resolved = typeof messages.success === 'function' ? messages.success(value) : messages.success
        handle.update(normalizeMessage(resolved, undefined, 'success'))
        return value
      },
      (error: unknown) => {
        const resolved = typeof messages.error === 'function' ? messages.error(error) : messages.error
        handle.update(normalizeMessage(resolved, undefined, 'error'))
        throw error
      },
    )
  }

  return {
    entries,
    paused,
    context,
    pipMirror,
    success: (message, options) => create(normalizeMessage(message, options, 'success')),
    info: (message, options) => create(normalizeMessage(message, options, 'info')),
    warning: (message, options) => create(normalizeMessage(message, options, 'warning')),
    error: (message, options) => create(normalizeMessage(message, options, 'error')),
    loading: (message, options) => create(normalizeMessage(message, options, 'loading')),
    promise,
    create,
    update,
    dismiss,
    clear,
    pause,
    resume,
    runAction,
    registerContext,
    registerPipMirror,
  }
}

const defaultToastService = createToastService()

export function getDefaultToastService(): ToastService {
  return defaultToastService
}

export function provideToastService(service: ToastService): void {
  provide(toastServiceKey, service)
}

export function useToast(service?: ToastService): ToastService {
  if (service)
    return service
  if (getCurrentInstance())
    return inject(toastServiceKey, defaultToastService)
  return defaultToastService
}
