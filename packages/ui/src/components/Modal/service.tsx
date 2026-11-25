import type {
  InjectionKey,
  VNodeChild,
} from 'vue'
import type { ButtonColor } from '../Button/Button'
import type {
  DialogCloseReason,
  DialogMaterial,
  DialogSize,
} from '../Dialog/Dialog'
import type { DrawerPlacement, DrawerSize } from '../Drawer/Drawer'
import type { ModalInitialFocus } from './ModalRoot'
import {
  inject,
  nextTick,
  onBeforeUnmount,
  provide,
  shallowReactive,
  useId,
} from 'vue'
import { Button } from '../Button/Button'
import { filled } from '../content'
import { Dialog } from '../Dialog/Dialog'
import { Drawer } from '../Drawer/Drawer'
import { Input } from '../Input/Input'
import { Textarea } from '../Textarea/Textarea'

export type DialogRenderable = VNodeChild | (() => VNodeChild)
export type DialogConfirmHandler = () => void | false | Promise<void | false>
export type DialogPromptConfirmHandler
  = (value: string) => void | false | Promise<void | false>

export interface ModalServiceMessages {
  confirm: DialogRenderable
  cancel: DialogRenderable
  inputLabel: DialogRenderable
  requiredError: DialogRenderable
}

export interface ModalServiceOptions {
  messages: ModalServiceMessages
  onError: (error: unknown) => void
}

export interface DialogOptions {
  title?: DialogRenderable
  label?: string
  /** Content displayed alongside the title. */
  headerActions?: DialogRenderable
  content?: DialogRenderable
  /** Leading footer content rendered before the standard cancel and confirm actions. */
  actions?: DialogRenderable
  confirmText?: DialogRenderable
  /** Semantic color of the confirm action. Defaults to primary. */
  confirmColor?: ButtonColor
  cancelText?: DialogRenderable
  messages?: Partial<ModalServiceMessages>
  showConfirm?: boolean
  showCancel?: boolean
  confirmOnEnter?: boolean
  size?: DialogSize
  material?: DialogMaterial
  /** Fades the fixed header and footer into the content. Defaults to true. */
  immersive?: boolean
  /** Automatically reserves content space; disable for layouts that own their spacing. */
  inset?: boolean
  /** Keeps the previous native modal visible and inert behind this Dialog. */
  keepPreviousVisible?: boolean
  closeOnEscape?: boolean
  closeOnBackdrop?: boolean
  closeOnSwipe?: boolean
  initialFocus?: ModalInitialFocus
  onCancel?: () => void
  onOpened?: () => void
  onError?: (error: unknown) => void
}

export interface DialogAlertOptions extends DialogOptions {
  onConfirm?: DialogConfirmHandler
}

export interface DialogConfirmOptions extends DialogOptions {
  onConfirm?: DialogConfirmHandler
}

export interface DialogPromptOptions extends DialogOptions {
  defaultValue?: string
  placeholder?: string
  inputType?: 'text' | 'password' | 'email' | 'number' | 'textarea'
  multiline?: boolean
  rows?: number
  required?: boolean
  maxLength?: number
  inputLabel?: DialogRenderable
  /** Classes applied to the complete Input or Textarea field surface. */
  inputClass?: string
  requiredError?: DialogRenderable
  onConfirm?: DialogPromptConfirmHandler
}

export interface DialogOpenOptions extends DialogOptions {
  surface?: 'dialog'
  onConfirm?: DialogConfirmHandler
}

export interface DrawerOpenOptions {
  surface: 'drawer'
  label: string
  content?: DialogRenderable
  placement?: DrawerPlacement
  size?: DrawerSize
  overlayHandle?: boolean
  /** Keeps the previous native modal visible and inert behind this Drawer. */
  keepPreviousVisible?: boolean
  closeOnEscape?: boolean
  closeOnBackdrop?: boolean
  closeOnSwipe?: boolean
  initialFocus?: ModalInitialFocus
  onOpened?: () => void
  onError?: (error: unknown) => void
}

export type ModalOpenOptions = DialogOpenOptions | DrawerOpenOptions

const runtimeKey: unique symbol = Symbol('uiModalRuntime')

export interface ModalOutcome {
  reason: DialogCloseReason
}

export interface ModalHandle {
  close: () => void
  destroy: () => void
  closed: Promise<ModalOutcome>
}

export interface ModalService {
  readonly [runtimeKey]: unknown
  alert: (options: DialogAlertOptions) => Promise<void>
  confirm: (options: DialogConfirmOptions) => Promise<boolean>
  prompt: (options: DialogPromptOptions) => Promise<string | null>
  open: (options: ModalOpenOptions) => ModalHandle
  closeAll: () => void
}

type DialogKind = 'alert' | 'confirm' | 'prompt' | 'custom' | 'drawer'
type DialogEntryOptions
  = | DialogAlertOptions
    | DialogConfirmOptions
    | DialogPromptOptions
    | ModalOpenOptions

interface DialogEntry {
  id: number
  kind: DialogKind
  options: DialogEntryOptions
  open: boolean
  pending: boolean
  invalid: boolean
  opened: boolean
  closing: boolean
  done: boolean
  reported: boolean
  value: string
  confirmedValue?: string
  outcome?: ModalOutcome
  resolve: (outcome: ModalOutcome) => void
  reject: (error: unknown) => void
  closed: Promise<ModalOutcome>
}

interface ModalRuntime {
  messages: ModalServiceMessages
  onError: (error: unknown) => void
  entries: DialogEntry[]
  hosts: number
  next: number
  open: (kind: DialogKind, options: DialogEntryOptions) => DialogEntry
  finish: (entry: DialogEntry, reason: DialogCloseReason, immediate?: boolean) => void
  fail: (entry: DialogEntry, error: unknown) => void
  failAll: (error: unknown) => void
}

const key: InjectionKey<ModalService> = Symbol('uiModalService')

function present(value: DialogRenderable | undefined) {
  if (value === undefined || value === null || value === false)
    return false
  return typeof value !== 'string' || value.trim().length > 0
}

function error(message: string) {
  return new Error(message)
}

function rejected(error: unknown): ModalHandle {
  const closed = Promise.reject<ModalOutcome>(error)

  void closed.catch(() => undefined)

  return {
    closed,
    close: () => undefined,
    destroy: () => undefined,
  }
}

function internal(service: ModalService) {
  const runtime = service[runtimeKey]

  return runtime && typeof runtime === 'object'
    ? runtime as ModalRuntime
    : undefined
}

function report(runtime: ModalRuntime, entry: DialogEntry, cause: unknown) {
  const handler = entry.options.onError ?? runtime.onError

  try {
    handler(cause)
  }
  catch {
    // The original caller-owned failure remains the service outcome.
  }
}

function fault(runtime: ModalRuntime, entry: DialogEntry, cause: unknown) {
  if (entry.reported || entry.done)
    return

  entry.reported = true
  entry.open = false
  report(runtime, entry, cause)
  queueMicrotask(() => runtime.fail(entry, cause))
}

function validate(runtime: ModalRuntime, kind: DialogKind, options: DialogEntryOptions) {
  if (kind === 'drawer') {
    if (!options.label?.trim())
      throw error('Drawer options require an accessible label.')
    return
  }
  const dialog = options as DialogOptions

  if (!present(dialog.title) && !dialog.label?.trim())
    throw error('Dialog options require a title or accessible label.')

  if (kind !== 'prompt')
    return

  const prompt = options as DialogPromptOptions
  const messages = { ...runtime.messages, ...prompt.messages }

  if (!present(prompt.inputLabel ?? messages.inputLabel))
    throw error('Prompt options require an accessible input label.')
  if (prompt.required && !present(prompt.requiredError ?? messages.requiredError))
    throw error('Required Prompt options require an accessible error message.')
}

function createRuntime(options: ModalServiceOptions): ModalRuntime {
  const entries = shallowReactive<DialogEntry[]>([])
  const runtime: ModalRuntime = {
    messages: options.messages,
    onError: options.onError,
    entries,
    hosts: 0,
    next: 0,
    open: () => {
      throw error('Modal service is not ready.')
    },
    finish: () => undefined,
    fail: () => undefined,
    failAll: () => undefined,
  }

  function remove(entry: DialogEntry) {
    const index = entries.indexOf(entry)

    if (index !== -1)
      entries.splice(index, 1)
  }

  function fail(entry: DialogEntry, cause: unknown) {
    if (entry.done)
      return
    entry.done = true
    entry.open = false
    remove(entry)
    entry.reject(cause)
  }

  function finish(entry: DialogEntry, reason: DialogCloseReason, immediate = false) {
    if (entry.done || entry.closing)
      return

    entry.closing = true
    entry.outcome = { reason }
    entry.open = false

    if (!immediate && entry.opened)
      return

    entry.done = true
    remove(entry)
    entry.resolve(entry.outcome)
  }

  function open(kind: DialogKind, entryOptions: DialogEntryOptions) {
    if (runtime.hosts === 0)
      throw error('Modal service requires a mounted ModalHost.')
    validate(runtime, kind, entryOptions)

    let resolve!: (outcome: ModalOutcome) => void
    let reject!: (cause: unknown) => void
    const closed = new Promise<ModalOutcome>((onResolve, onReject) => {
      resolve = onResolve
      reject = onReject
    })
    const entry = shallowReactive<DialogEntry>({
      id: ++runtime.next,
      kind,
      options: entryOptions,
      open: true,
      pending: false,
      invalid: false,
      opened: false,
      closing: false,
      done: false,
      reported: false,
      value: kind === 'prompt'
        ? (entryOptions as DialogPromptOptions).defaultValue ?? ''
        : '',
      resolve,
      reject,
      closed,
    })

    void closed.catch(() => undefined)
    entries.push(entry)
    return entry
  }

  runtime.open = open
  runtime.finish = finish
  runtime.fail = fail
  runtime.failAll = (cause) => {
    ;[...entries].reverse().forEach(entry => fail(entry, cause))
  }

  return runtime
}

function handle(runtime: ModalRuntime, entry: DialogEntry): ModalHandle {
  return {
    closed: entry.closed,
    close: () => runtime.finish(entry, 'programmatic'),
    destroy: () => runtime.finish(entry, 'destroy', true),
  }
}

/**
 * Creates one application-, Story-, or test-owned Modal service instance.
 * The instance has no Host or DOM assumptions until a ModalHost renders it.
 */
export function createModalService(options: ModalServiceOptions): ModalService {
  if (!options?.messages)
    throw error('createModalService requires a Dialog message set.')
  if (typeof options.onError !== 'function')
    throw error('createModalService requires an onError handler.')

  const fields = ['confirm', 'cancel', 'inputLabel', 'requiredError'] as const

  if (fields.some(field => !present(options.messages[field])))
    throw error('Dialog message set requires confirm, cancel, inputLabel, and requiredError.')

  const runtime = createRuntime(options)
  const service: ModalService = {
    [runtimeKey]: runtime,
    alert: (alertOptions) => {
      try {
        return runtime.open('alert', alertOptions).closed.then(() => undefined)
      }
      catch (cause) {
        return Promise.reject(cause)
      }
    },
    confirm: (confirmOptions) => {
      try {
        return runtime.open('confirm', confirmOptions).closed.then(
          outcome => outcome.reason === 'confirm',
        )
      }
      catch (cause) {
        return Promise.reject(cause)
      }
    },
    prompt: (promptOptions) => {
      try {
        const entry = runtime.open('prompt', promptOptions)

        return entry.closed.then(
          outcome => outcome.reason === 'confirm' ? entry.confirmedValue ?? entry.value : null,
        )
      }
      catch (cause) {
        return Promise.reject(cause)
      }
    },
    open: (openOptions) => {
      try {
        const entry = runtime.open(openOptions.surface === 'drawer' ? 'drawer' : 'custom', openOptions)
        return handle(runtime, entry)
      }
      catch (cause) {
        return rejected(cause)
      }
    },
    closeAll: () => {
      const entries = [...runtime.entries].reverse()

      const close = (index: number) => {
        const entry = entries[index]

        if (!entry)
          return
        runtime.finish(entry, 'close-all')
        void entry.closed.then(
          () => close(index + 1),
          () => close(index + 1),
        )
      }

      close(0)
    },
  }

  return service
}

export function useModal(): ModalService {
  const service = inject(key)

  if (!service)
    throw error('useModal requires an ancestor ModalHost with a service.')
  return service
}

function message(runtime: ModalRuntime, entry: DialogEntry, field: keyof ModalServiceMessages) {
  return (entry.options as DialogOptions).messages?.[field] ?? runtime.messages[field]
}

function render(runtime: ModalRuntime, entry: DialogEntry, value: DialogRenderable | undefined) {
  try {
    return typeof value === 'function' ? value() : value
  }
  catch (cause) {
    fault(runtime, entry, cause)
    return null
  }
}

function cancel(runtime: ModalRuntime, entry: DialogEntry, reason: DialogCloseReason) {
  if (entry.pending || entry.done || entry.closing)
    return

  if (reason === 'cancel') {
    try {
      ;(entry.options as DialogOptions).onCancel?.()
    }
    catch (cause) {
      report(runtime, entry, cause)
    }
  }
  runtime.finish(entry, reason)
}

async function confirm(runtime: ModalRuntime, entry: DialogEntry) {
  if (entry.pending || entry.done || entry.closing)
    return

  const prompt = entry.kind === 'prompt'
    ? entry.options as DialogPromptOptions
    : undefined

  if (prompt?.required && !entry.value.trim()) {
    entry.invalid = true
    return
  }

  entry.invalid = false
  entry.pending = true
  const submittedValue = prompt ? entry.value : undefined
  const target = typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
    ? document.activeElement
    : undefined

  try {
    const result = prompt
      ? await prompt.onConfirm?.(submittedValue ?? '')
      : await (entry.options as DialogAlertOptions | DialogConfirmOptions | DialogOpenOptions).onConfirm?.()

    if (result === false)
      return
    if (prompt)
      entry.confirmedValue = submittedValue
    runtime.finish(entry, 'confirm')
  }
  catch (cause) {
    report(runtime, entry, cause)
  }
  finally {
    entry.pending = false
    if (!entry.closing && runtime.entries[runtime.entries.length - 1] === entry) {
      void nextTick(() => {
        if (target?.isConnected && !target.matches(':disabled'))
          target.focus({ preventScroll: true })
      })
    }
  }
}

function enter(
  runtime: ModalRuntime,
  entry: DialogEntry,
  showConfirm: boolean,
  top: boolean,
  event: KeyboardEvent,
) {
  if (
    event.key !== 'Enter'
    || event.defaultPrevented
    || event.isComposing
    || !top
    || entry.pending
    || !showConfirm
    || (entry.options as DialogOptions).confirmOnEnter === false
  ) {
    return
  }

  const target = event.target

  if (target instanceof HTMLElement && (target.matches('textarea') || target.isContentEditable))
    return

  event.preventDefault()
  event.stopPropagation()
  void confirm(runtime, entry)
}

export interface ModalServiceHostState {
  id: string
  runtime: ModalRuntime
}

/** Provides one service instance from its owning ModalHost setup. */
export function useModalServiceHost(service: ModalService | undefined) {
  if (!service)
    return undefined
  const runtime = internal(service)

  if (!runtime)
    throw error('ModalHost received an invalid Modal service.')
  if (runtime.hosts > 0)
    throw error('A Modal service can only be mounted by one ModalHost.')

  runtime.hosts += 1
  provide(key, service)

  onBeforeUnmount(() => {
    runtime.hosts -= 1
    runtime.failAll(error('ModalHost was unmounted before its entries settled.'))
  })

  return {
    id: `ui-modal-host-${useId()}`,
    runtime,
  } satisfies ModalServiceHostState
}

/** Renders command entries inside their owning ModalHost. */
export function renderModalEntries(state: ModalServiceHostState | undefined) {
  if (!state)
    return null
  const runtime = state.runtime
  const id = state.id

  return runtime.entries.map((entry, index) => {
    const top = index === runtime.entries.length - 1
    const drawer = entry.kind === 'drawer'
      ? entry.options as DrawerOpenOptions
      : undefined

    if (drawer) {
      const content = present(drawer.content)

      return (
        <Drawer
          key={entry.id}
          open={entry.open}
          keepPreviousVisible={drawer.keepPreviousVisible}
          label={drawer.label}
          placement={drawer.placement}
          size={drawer.size}
          overlayHandle={drawer.overlayHandle}
          closeOnEscape={top && (drawer.closeOnEscape ?? true)}
          closeOnBackdrop={top && (drawer.closeOnBackdrop ?? true)}
          closeOnSwipe={top && (drawer.closeOnSwipe ?? true)}
          initialFocus={drawer.initialFocus}
          onClose={reason => cancel(runtime, entry, reason)}
          onOpened={() => {
            entry.opened = true
            try {
              drawer.onOpened?.()
            }
            catch (cause) {
              report(runtime, entry, cause)
            }
          }}
          onClosed={() => {
            if (!entry.outcome || entry.done)
              return
            entry.done = true
            const position = runtime.entries.indexOf(entry)
            if (position !== -1)
              runtime.entries.splice(position, 1)
            entry.resolve(entry.outcome)
          }}
        >
          {content ? render(runtime, entry, drawer.content) : undefined}
        </Drawer>
      )
    }

    const options = entry.options as DialogAlertOptions | DialogConfirmOptions | DialogPromptOptions | DialogOpenOptions
    const immersive = options.immersive ?? true
    const prompt = entry.kind === 'prompt'
      ? options as DialogPromptOptions
      : undefined
    const multiline = prompt?.multiline || prompt?.inputType === 'textarea'
    const inputId = `${id}-${entry.id}-input`
    const errorId = `${id}-${entry.id}-error`
    const inputLabel = prompt
      ? prompt.inputLabel ?? message(runtime, entry, 'inputLabel')
      : undefined
    const requiredError = prompt
      ? prompt.requiredError ?? message(runtime, entry, 'requiredError')
      : undefined
    const confirmText = options.confirmText ?? message(runtime, entry, 'confirm')
    const cancelText = options.cancelText ?? message(runtime, entry, 'cancel')
    const showConfirm = options.showConfirm ?? true
    const showCancel = options.showCancel ?? entry.kind !== 'alert'
    const closeOnEscape = top && !entry.pending && (options.closeOnEscape ?? true)
    const closeOnBackdrop = top && !entry.pending && (options.closeOnBackdrop ?? true)
    const closeOnSwipe = top && !entry.pending && (options.closeOnSwipe ?? true)
    const title = present(options.title)
      ? render(runtime, entry, options.title)
      : undefined
    const content = present(entry.options.content)
    const actions = present(options.actions)
    const inputLabelNode = prompt
      ? render(runtime, entry, inputLabel)
      : undefined
    const requiredErrorNode = prompt?.required
      ? render(runtime, entry, requiredError)
      : undefined
    const confirmNode = showConfirm
      ? render(runtime, entry, confirmText)
      : undefined
    const cancelNode = showCancel
      ? render(runtime, entry, cancelText)
      : undefined

    if (present(options.title) && !filled(title) && !options.label?.trim()) {
      fault(
        runtime,
        entry,
        error('Dialog options require a title that renders accessible content or an accessible label.'),
      )
    }
    if (prompt && !filled(inputLabelNode)) {
      fault(
        runtime,
        entry,
        error('Prompt options require an input label that renders accessible content.'),
      )
    }
    if (prompt?.required && !filled(requiredErrorNode)) {
      fault(
        runtime,
        entry,
        error('Required Prompt options require an error message that renders accessible content.'),
      )
    }
    if (showConfirm && !filled(confirmNode)) {
      fault(
        runtime,
        entry,
        error('Dialog confirm text must render accessible content.'),
      )
    }
    if (showCancel && !filled(cancelNode)) {
      fault(
        runtime,
        entry,
        error('Dialog cancel text must render accessible content.'),
      )
    }

    return (
      <Dialog
        key={entry.id}
        open={entry.open}
        keepPreviousVisible={options.keepPreviousVisible}
        label={options.label}
        size={options.size}
        material={options.material}
        immersive={immersive}
        inset={options.inset}
        closeOnEscape={closeOnEscape}
        closeOnBackdrop={closeOnBackdrop}
        closeOnSwipe={closeOnSwipe}
        initialFocus={prompt ? `#${inputId}` : options.initialFocus}
        onClose={reason => cancel(runtime, entry, reason)}
        onKeydown={event => enter(runtime, entry, showConfirm, top, event)}
        onOpened={() => {
          entry.opened = true
          try {
            options.onOpened?.()
          }
          catch (cause) {
            report(runtime, entry, cause)
          }
        }}
        onClosed={() => {
          if (!entry.outcome || entry.done)
            return
          entry.done = true
          const position = runtime.entries.indexOf(entry)
          if (position !== -1)
            runtime.entries.splice(position, 1)
          entry.resolve(entry.outcome)
        }}
      >
        {{
          title: present(options.title)
            ? () => title
            : undefined,
          headerActions: present(options.headerActions)
            ? () => render(runtime, entry, options.headerActions)
            : undefined,
          default: () => (
            <>
              {content ? render(runtime, entry, entry.options.content) : undefined}
              {prompt && (
                <div>
                  <label for={inputId} class="sr-only">
                    {inputLabelNode}
                  </label>
                  {multiline
                    ? (
                        <Textarea
                          id={inputId}
                          class={['w-full', prompt.inputClass]}
                          value={entry.value}
                          rows={prompt.rows ?? 3}
                          maxlength={prompt.maxLength}
                          placeholder={prompt.placeholder}
                          required={prompt.required}
                          aria-invalid={entry.invalid || undefined}
                          aria-describedby={entry.invalid ? errorId : undefined}
                          onInput={(event) => {
                            entry.value = (event.currentTarget as HTMLTextAreaElement).value
                            entry.invalid = false
                          }}
                          onKeydown={(event) => {
                            if (
                              event.key !== 'Enter'
                              || event.isComposing
                              || (!event.ctrlKey && !event.metaKey)
                              || !showConfirm
                              || options.confirmOnEnter === false
                            ) {
                              return
                            }
                            event.preventDefault()
                            event.stopPropagation()
                            void confirm(runtime, entry)
                          }}
                        />
                      )
                    : (
                        <Input
                          id={inputId}
                          class={['w-full', prompt.inputClass]}
                          type={prompt.inputType ?? 'text'}
                          value={entry.value}
                          maxlength={prompt.maxLength}
                          placeholder={prompt.placeholder}
                          required={prompt.required}
                          aria-invalid={entry.invalid || undefined}
                          aria-describedby={entry.invalid ? errorId : undefined}
                          onInput={(event) => {
                            entry.value = (event.currentTarget as HTMLInputElement).value
                            entry.invalid = false
                          }}
                        />
                      )}
                  {entry.invalid && (
                    <p id={errorId} class="text-error mt-2 text-sm" role="alert">
                      {requiredErrorNode}
                    </p>
                  )}
                </div>
              )}
            </>
          ),
          actions: actions || showConfirm || showCancel
            ? () => (
                <>
                  {actions ? render(runtime, entry, options.actions) : undefined}
                  {showCancel && (
                    <Button
                      class="sm:rounded-lg"
                      variant="ghost"
                      disabled={!top || entry.pending}
                      onClick={() => cancel(runtime, entry, 'cancel')}
                    >
                      {cancelNode}
                    </Button>
                  )}
                  {showConfirm && (
                    <Button
                      class="sm:rounded-lg"
                      color={options.confirmColor ?? 'primary'}
                      variant="solid"
                      data-ui-dialog-confirm=""
                      disabled={!top}
                      loading={entry.pending}
                      onClick={() => void confirm(runtime, entry)}
                    >
                      {confirmNode}
                    </Button>
                  )}
                </>
              )
            : undefined,
        }}
      </Dialog>
    )
  })
}
