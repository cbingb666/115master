import type {
  BackgroundTaskFailOptions,
  BackgroundTaskHandle,
  BackgroundTaskItem,
  BackgroundTaskPartialOptions,
  BackgroundTaskProgress,
  BackgroundTaskRunOptions,
  BackgroundTaskSpec,
  BackgroundTaskStore,
  BackgroundTaskStoreOptions,
  BackgroundTaskSucceedOptions,
} from './types'
import { Core } from '@115master/drive115'
import { computed, readonly, ref, shallowRef } from 'vue'

const DEFAULT_AUTO_DISMISS_MS = 4000
const DEFAULT_CANCELLED_DISMISS_MS = 2500

function clampPercent(value: number): number {
  if (!Number.isFinite(value))
    return 0
  return Math.min(100, Math.max(0, value))
}

function normalizeProgress(progress: BackgroundTaskProgress): BackgroundTaskProgress {
  switch (progress.type) {
    case 'indeterminate':
      return { type: 'indeterminate' }
    case 'percent':
      return { type: 'percent', percent: clampPercent(progress.percent) }
    case 'count': {
      const total = Number.isFinite(progress.total) ? Math.max(0, Math.floor(progress.total)) : 0
      const completed = Number.isFinite(progress.completed)
        ? Math.min(total, Math.max(0, Math.floor(progress.completed)))
        : 0
      return { type: 'count', completed, total }
    }
    case 'steps': {
      const steps = [...progress.steps]
      const maxIndex = Math.max(0, steps.length - 1)
      const current = Number.isFinite(progress.current)
        ? Math.min(maxIndex, Math.max(0, Math.floor(progress.current)))
        : 0
      return {
        type: 'steps',
        current,
        steps,
        ...(progress.stepPercent !== undefined ? { stepPercent: clampPercent(progress.stepPercent) } : {}),
      }
    }
  }
}

export function formatBackgroundTaskError(error: unknown): string {
  if (typeof error === 'string') {
    const trimmed = error.trim()
    return trimmed || '操作失败'
  }
  const normalized = Core.toDrive115Error(error)
  if (normalized.action === 'relogin')
    return '登录状态已失效，请重新登录后重试'
  if (normalized.action === 'verify')
    return '需要完成安全验证后重试'
  return normalized.message?.trim() || '操作失败'
}

export function createBackgroundTaskStore(options: BackgroundTaskStoreOptions = {}): BackgroundTaskStore {
  const now = options.now ?? (() => Date.now())
  const defaultAutoDismissMs = Math.max(0, options.defaultAutoDismissMs ?? DEFAULT_AUTO_DISMISS_MS)
  const defaultCancelledDismissMs = Math.max(0, options.defaultCancelledDismissMs ?? DEFAULT_CANCELLED_DISMISS_MS)

  const items = shallowRef<BackgroundTaskItem[]>([])
  const expanded = ref(false)
  const delayTimers = new Map<string, ReturnType<typeof setTimeout>>()
  const dismissTimers = new Map<string, { timer?: ReturnType<typeof setTimeout>, remainingMs: number, scheduledAt: number }>()
  let autoDismissPaused = false
  let seq = 0

  const visibleTasks = computed(() => items.value.filter(task => task.visible))
  const hasRunning = computed(() => items.value.some(task => task.state.status === 'running'))

  function clearDelayTimer(id: string) {
    const timer = delayTimers.get(id)
    if (timer !== undefined) {
      clearTimeout(timer)
      delayTimers.delete(id)
    }
  }

  function clearDismissTimer(id: string) {
    const entry = dismissTimers.get(id)
    if (entry) {
      if (entry.timer !== undefined)
        clearTimeout(entry.timer)
      dismissTimers.delete(id)
    }
  }

  function clearTaskTimers(id: string) {
    clearDelayTimer(id)
    clearDismissTimer(id)
  }

  function resetExpandedIfEmpty() {
    if (visibleTasks.value.length === 0)
      expanded.value = false
  }

  function updateTask(id: string, updater: (task: BackgroundTaskItem) => BackgroundTaskItem | null): boolean {
    const index = items.value.findIndex(task => task.id === id)
    if (index === -1)
      return false
    const current = items.value[index]!
    const next = updater(current)
    if (next === null)
      return false
    const copy = items.value.slice()
    copy[index] = next
    items.value = copy
    return true
  }

  function dismiss(id: string) {
    clearTaskTimers(id)
    const next = items.value.filter(task => task.id !== id)
    if (next.length !== items.value.length) {
      items.value = next
      resetExpandedIfEmpty()
    }
  }

  function scheduleDismiss(id: string, ms: number) {
    clearDismissTimer(id)
    if (ms <= 0)
      return
    if (autoDismissPaused) {
      dismissTimers.set(id, { remainingMs: ms, scheduledAt: now() })
      return
    }
    const timer = setTimeout(() => {
      dismissTimers.delete(id)
      dismiss(id)
    }, ms)
    dismissTimers.set(id, { timer, remainingMs: ms, scheduledAt: now() })
  }

  function setAutoDismissPaused(paused: boolean) {
    if (autoDismissPaused === paused)
      return
    autoDismissPaused = paused
    const current = now()
    if (paused) {
      for (const [id, entry] of dismissTimers.entries()) {
        if (entry.timer !== undefined) {
          clearTimeout(entry.timer)
          const elapsed = Math.max(0, current - entry.scheduledAt)
          dismissTimers.set(id, {
            remainingMs: Math.max(1500, entry.remainingMs - elapsed),
            scheduledAt: current,
          })
        }
      }
      return
    }
    for (const [id, entry] of [...dismissTimers.entries()]) {
      if (entry.timer === undefined)
        scheduleDismiss(id, entry.remainingMs)
    }
  }

  function create(spec: BackgroundTaskSpec): BackgroundTaskHandle {
    const id = `bg-task-${++seq}`
    const delayShowMs = Math.max(0, spec.delayShowMs ?? 0)
    const initialTask: BackgroundTaskItem = {
      id,
      kind: spec.kind,
      title: spec.title,
      visible: delayShowMs === 0,
      startedAt: now(),
      state: {
        status: 'running',
        progress: normalizeProgress(spec.initialProgress ?? { type: 'indeterminate' }),
        ...(spec.stage !== undefined ? { stage: spec.stage } : {}),
        ...(spec.cancel ? { cancel: spec.cancel } : {}),
      },
    }

    items.value = [initialTask, ...items.value]

    if (delayShowMs > 0) {
      const timer = setTimeout(() => {
        delayTimers.delete(id)
        updateTask(id, (task) => {
          if (task.state.status !== 'running' || task.visible)
            return null
          return { ...task, visible: true }
        })
      }, delayShowMs)
      delayTimers.set(id, timer)
    }

    const handle: BackgroundTaskHandle = {
      id,

      setTitle(title: string) {
        updateTask(id, (task) => {
          if (task.state.status !== 'running' || task.title === title)
            return null
          return { ...task, title }
        })
      },

      setProgress(progress: BackgroundTaskProgress, stage?: string) {
        updateTask(id, (task) => {
          if (task.state.status !== 'running')
            return null
          return {
            ...task,
            state: {
              ...task.state,
              progress: normalizeProgress(progress),
              ...(stage !== undefined ? { stage } : {}),
            },
          }
        })
      },

      setStage(stage?: string) {
        updateTask(id, (task) => {
          if (task.state.status !== 'running')
            return null
          const nextState = { ...task.state }
          if (stage === undefined)
            delete nextState.stage
          else
            nextState.stage = stage
          return { ...task, state: nextState }
        })
      },

      succeed(summary: string, succeedOptions?: BackgroundTaskSucceedOptions) {
        const current = items.value.find(task => task.id === id)
        if (!current || current.state.status !== 'running')
          return
        clearDelayTimer(id)
        if (!current.visible) {
          dismiss(id)
          return
        }
        const autoDismissMs = succeedOptions?.autoDismissMs ?? defaultAutoDismissMs
        const updated = updateTask(id, (task) => {
          if (task.state.status !== 'running')
            return null
          return {
            ...task,
            finishedAt: now(),
            state: {
              status: 'succeeded',
              summary,
              ...(succeedOptions?.action ? { action: succeedOptions.action } : {}),
              autoDismissMs,
            },
          }
        })
        if (updated && autoDismissMs > 0)
          scheduleDismiss(id, autoDismissMs)
      },

      partial(summary: string, partialOptions?: BackgroundTaskPartialOptions) {
        clearDelayTimer(id)
        updateTask(id, (task) => {
          if (task.state.status !== 'running')
            return null
          return {
            ...task,
            visible: true,
            finishedAt: now(),
            state: {
              status: 'partial',
              summary,
              ...(partialOptions?.detail !== undefined ? { detail: partialOptions.detail } : {}),
              ...(partialOptions?.action ? { action: partialOptions.action } : {}),
            },
          }
        })
      },

      fail(error: unknown, failOptions?: BackgroundTaskFailOptions) {
        clearDelayTimer(id)
        const retry = failOptions?.retry ?? spec.onRetry
        const message = formatBackgroundTaskError(error)
        updateTask(id, (task) => {
          if (task.state.status !== 'running')
            return null
          return {
            ...task,
            visible: true,
            finishedAt: now(),
            state: {
              status: 'failed',
              message,
              ...(retry ? { retry } : {}),
              ...(failOptions?.action ? { action: failOptions.action } : {}),
            },
          }
        })
      },

      cancel(summary?: string) {
        const current = items.value.find(task => task.id === id)
        if (!current || current.state.status !== 'running')
          return
        clearDelayTimer(id)
        if (!current.visible) {
          dismiss(id)
          return
        }
        const updated = updateTask(id, (task) => {
          if (task.state.status !== 'running')
            return null
          return {
            ...task,
            finishedAt: now(),
            state: {
              status: 'cancelled',
              ...(summary !== undefined ? { summary } : {}),
            },
          }
        })
        if (updated && defaultCancelledDismissMs > 0)
          scheduleDismiss(id, defaultCancelledDismissMs)
      },

      dismiss() {
        dismiss(id)
      },
    }

    return handle
  }

  async function run<T>(
    spec: BackgroundTaskSpec,
    executor: (handle: BackgroundTaskHandle) => Promise<T>,
    runOptions?: BackgroundTaskRunOptions,
  ): Promise<T | undefined> {
    const handle = create(spec)
    try {
      return await executor(handle)
    }
    catch (error) {
      handle.fail(error, { retry: spec.onRetry })
      if (runOptions?.rethrow)
        throw error
      return undefined
    }
  }

  function clearFinished() {
    const remaining: BackgroundTaskItem[] = []
    for (const task of items.value) {
      if (task.state.status === 'running') {
        remaining.push(task)
      }
      else {
        clearTaskTimers(task.id)
      }
    }
    if (remaining.length !== items.value.length) {
      items.value = remaining
      resetExpandedIfEmpty()
    }
  }

  function clearAll() {
    for (const timer of delayTimers.values())
      clearTimeout(timer)
    for (const entry of dismissTimers.values()) {
      if (entry.timer !== undefined)
        clearTimeout(entry.timer)
    }
    delayTimers.clear()
    dismissTimers.clear()
    autoDismissPaused = false
    items.value = []
    expanded.value = false
  }

  return {
    tasks: readonly(items),
    visibleTasks,
    hasRunning,
    expanded,
    create,
    run,
    dismiss,
    clearFinished,
    clearAll,
    setAutoDismissPaused,
  }
}
