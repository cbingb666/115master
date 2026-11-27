import type { ComputedRef, Ref } from 'vue'

export type BackgroundTaskKind = 'move' | 'improve' | 'delete' | 'tag' | 'extract' | 'custom'

export type BackgroundTaskProgress
  = | { type: 'indeterminate' }
    | { type: 'percent', percent: number }
    | { type: 'count', completed: number, total: number }
    | { type: 'steps', current: number, steps: readonly string[], stepPercent?: number }

export interface BackgroundTaskAction {
  label: string
  tone?: 'primary' | 'danger' | 'default'
  onClick: () => void | Promise<void>
}

export type BackgroundTaskState
  = | {
    status: 'running'
    progress: BackgroundTaskProgress
    stage?: string
    cancel?: () => void
  }
  | {
    status: 'succeeded'
    summary: string
    action?: BackgroundTaskAction
    autoDismissMs?: number
  }
  | {
    status: 'partial'
    summary: string
    detail?: string
    action?: BackgroundTaskAction
  }
  | {
    status: 'failed'
    message: string
    retry?: () => void | Promise<void>
    action?: BackgroundTaskAction
  }
  | {
    status: 'cancelled'
    summary?: string
  }

export interface BackgroundTaskItem {
  id: string
  kind: BackgroundTaskKind
  title: string
  visible: boolean
  startedAt: number
  finishedAt?: number
  state: BackgroundTaskState
}

export interface BackgroundTaskSpec {
  kind: BackgroundTaskKind
  title: string
  initialProgress?: BackgroundTaskProgress
  stage?: string
  delayShowMs?: number
  cancel?: () => void
  onRetry?: () => void | Promise<void>
}

export interface BackgroundTaskSucceedOptions {
  action?: BackgroundTaskAction
  autoDismissMs?: number
}

export interface BackgroundTaskPartialOptions {
  detail?: string
  action?: BackgroundTaskAction
}

export interface BackgroundTaskFailOptions {
  retry?: () => void | Promise<void>
  action?: BackgroundTaskAction
}

export interface BackgroundTaskRunOptions {
  rethrow?: boolean
}

export interface BackgroundTaskHandle {
  readonly id: string
  setTitle: (title: string) => void
  setProgress: (progress: BackgroundTaskProgress, stage?: string) => void
  setStage: (stage?: string) => void
  succeed: (summary: string, options?: BackgroundTaskSucceedOptions) => void
  partial: (summary: string, options?: BackgroundTaskPartialOptions) => void
  fail: (error: unknown, options?: BackgroundTaskFailOptions) => void
  cancel: (summary?: string) => void
  dismiss: () => void
}

export interface BackgroundTaskStoreOptions {
  now?: () => number
  defaultAutoDismissMs?: number
  defaultCancelledDismissMs?: number
}

export interface BackgroundTaskStore {
  tasks: Readonly<Ref<readonly BackgroundTaskItem[]>>
  visibleTasks: ComputedRef<readonly BackgroundTaskItem[]>
  hasRunning: ComputedRef<boolean>
  expanded: Ref<boolean>
  create: (spec: BackgroundTaskSpec) => BackgroundTaskHandle
  run: <T>(
    spec: BackgroundTaskSpec,
    executor: (handle: BackgroundTaskHandle) => Promise<T>,
    options?: BackgroundTaskRunOptions,
  ) => Promise<T | undefined>
  dismiss: (id: string) => void
  clearFinished: () => void
  clearAll: () => void
  setAutoDismissPaused: (paused: boolean) => void
}
