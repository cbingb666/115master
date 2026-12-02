import type { ModalHandle } from '@115master/ui'
import type { App, PropType } from 'vue'
import { bindMotionRoot, Button, Dialog, Loading, ModalHost, Skeleton } from '@115master/ui'
import {
  createApp,
  defineComponent,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  Transition,
} from 'vue'
import { appModal } from '@/app/modal'
import { I, Icon } from '@/icons'
import mainStyles from '@/styles/main.css?inline'
import { resolveStandaloneTheme } from '@/utils/theme'

interface CaptchaResult {
  state: boolean
  message: string
}

/** 911 安全验证所需的最小 API 能力。 */
export interface CaptchaApi {
  getCaptchaSign: (signal?: AbortSignal) => Promise<string>
  getCaptchaImage: (
    type: 'prompt' | 'single' | 'all',
    id?: number,
    nonce?: number,
  ) => string
  verifyCaptcha: (captcha: { code: string, sign: string }) => Promise<CaptchaResult>
}

const captchaTitle = '人机验证'
const candidates = Array.from({ length: 10 }, (_, index) => index)
const candidateColumns = 5
const candidateSize = 50
const selectionSlots = [0, 1, 2, 3]
const promptFrameClass = 'aspect-[72/23] w-full overflow-hidden rounded-xl'
const selectionSlotClass = 'aspect-square w-full rounded-lg border'
let active: Promise<boolean> | undefined
let lastNonce = 0

function nonce() {
  lastNonce = Math.max(lastNonce + 1, Date.now())
  return lastNonce
}

function errorMessage(cause: unknown, fallback: string) {
  return cause instanceof Error && cause.message ? cause.message : fallback
}

async function loadImage(src: string, signal: AbortSignal, failureMessage: string) {
  const image = new Image()
  const abort = () => image.removeAttribute('src')
  image.draggable = false
  signal.addEventListener('abort', abort, { once: true })
  try {
    image.src = src
    await image.decode()
    return image
  }
  catch {
    throw new Error(failureMessage)
  }
  finally {
    signal.removeEventListener('abort', abort)
  }
}

function renderCandidate(image: HTMLImageElement, index: number) {
  return (
    <canvas
      class="block size-full"
      width={candidateSize}
      height={candidateSize}
      aria-hidden="true"
      ref={(element) => {
        if (!(element instanceof HTMLCanvasElement))
          return
        const x = (index % candidateColumns) * candidateSize
        const y = Math.floor(index / candidateColumns) * candidateSize
        element.getContext('2d')?.drawImage(image, x, y, candidateSize, candidateSize, 0, 0, candidateSize, candidateSize)
      }}
    />
  )
}

const CaptchaChallenge = defineComponent({
  name: 'CaptchaChallenge',

  props: {
    api: {
      type: Object as PropType<CaptchaApi>,
      required: true,
    },
  },

  emits: {
    cancel: () => true,
    verified: () => true,
  },

  setup(props, { emit }) {
    const challenge = shallowRef<{ sign: string, prompt: HTMLImageElement, sheet: HTMLImageElement }>()
    const selected = ref<number[]>([])
    const loading = ref(true)
    const submitting = ref(false)
    const error = ref('')
    let controller: AbortController | undefined

    async function refresh(notice = '') {
      controller?.abort()
      controller = new AbortController()
      const { signal } = controller
      selected.value = []
      challenge.value = undefined
      error.value = notice
      loading.value = true
      const round = nonce()

      try {
        const sign = await props.api.getCaptchaSign(signal)
        if (signal.aborted)
          return
        const prompt = await loadImage(props.api.getCaptchaImage('prompt', undefined, round), signal, '题图加载失败，请重试')
        if (signal.aborted)
          return
        /** 115 在加载题图时生成这一轮的候选文字。 */
        const sheet = await loadImage(props.api.getCaptchaImage('all', undefined, round), signal, '候选图加载失败，请重试')
        if (signal.aborted)
          return
        if (sheet.naturalWidth < candidateColumns * candidateSize || sheet.naturalHeight < 2 * candidateSize)
          throw new Error('候选图尺寸异常，请重试')
        prompt.alt = '验证码题目'
        prompt.className = 'block size-full object-contain'
        challenge.value = { sign, prompt, sheet }
      }
      catch (cause) {
        if (!signal.aborted)
          error.value = errorMessage(cause, '验证码加载失败，请重试')
      }
      finally {
        if (!signal.aborted)
          loading.value = false
      }
    }

    function remove(order: number) {
      if (submitting.value || selected.value[order] === undefined)
        return

      selected.value.splice(order, 1)
      error.value = ''
    }

    function toggle(index: number) {
      if (loading.value || submitting.value || !challenge.value)
        return

      const order = selected.value.indexOf(index)
      if (order >= 0) {
        remove(order)
        return
      }
      if (selected.value.length >= selectionSlots.length)
        return

      selected.value.push(index)
      error.value = ''
    }

    async function submit() {
      if (submitting.value)
        return

      const current = challenge.value
      if (!current) {
        error.value = '请先加载验证码'
        return
      }
      if (selected.value.length !== selectionSlots.length) {
        error.value = '请按提示顺序选择 4 个文字'
        return
      }

      submitting.value = true
      error.value = ''
      try {
        const result = await props.api.verifyCaptcha({
          code: selected.value.join(''),
          sign: current.sign,
        })
        if (result.state) {
          emit('verified')
          return
        }

        await refresh(result.message || '验证未通过，请重新选择')
      }
      catch (cause) {
        error.value = errorMessage(cause, '验证提交失败，请重试')
      }
      finally {
        submitting.value = false
      }
    }

    onMounted(() => void refresh())
    onBeforeUnmount(() => controller?.abort())

    return () => {
      const current = challenge.value
      const complete = selected.value.length === selectionSlots.length
      const loadFailed = !current && !loading.value

      return (
        <div
          class="flex flex-col gap-3 px-3.5 pt-2 pb-[max(0.875rem,env(safe-area-inset-bottom))] select-none focus:outline-none sm:gap-4 sm:p-6"
          tabindex={-1}
          data-app-captcha-challenge
        >
          <header class="flex flex-col gap-1">
            <div class="flex items-center justify-between gap-2">
              <h2 class="m-0 text-xl font-semibold">{captchaTitle}</h2>
              <Button
                variant="soft"
                size="sm"
                class="min-w-22"
                aria-label={loadFailed ? '重试加载验证码' : '换一组验证码'}
                disabled={loading.value || submitting.value}
                onClick={() => void refresh()}
              >
                <Icon name={I.RESET} size="sm" />
                {loadFailed ? '重试' : '换一组'}
              </Button>
            </div>
            <p class="ui-text-muted m-0 text-sm">按题图从左到右，依次选择 4 个字</p>
          </header>

          <div class="flex flex-col gap-2 sm:gap-2.5" data-captcha-loading-layout={current ? undefined : ''}>
            {current
              ? (
                  <div
                    key="prompt"
                    class={[promptFrameClass, 'border-base-content/12 border bg-white']}
                    data-captcha-prompt
                    ref={(element) => {
                      if (element instanceof HTMLElement && current.prompt.parentNode !== element)
                        element.append(current.prompt)
                    }}
                  />
                )
              : (
                  <div key="loading-prompt" class={['relative', promptFrameClass]}>
                    <Skeleton class={['size-full', !loading.value && 'animate-none']} data-captcha-loading-prompt />
                    {loading.value && (
                      <div class="absolute inset-0 grid place-items-center">
                        <div class="ui-surface-floating rounded-full px-4 py-2">
                          <Loading label="正在加载验证码…" />
                        </div>
                      </div>
                    )}
                  </div>
                )}

            <div
              class="grid grid-cols-5 gap-2 sm:gap-2.5"
              role={current ? 'group' : undefined}
              aria-label={current ? '验证码候选文字' : undefined}
              data-captcha-loading-candidates={current ? undefined : ''}
            >
              {current
                ? candidates.map((index) => {
                    const chosen = selected.value.includes(index)
                    return (
                      <button
                        key={index}
                        type="button"
                        class={[
                          'focus-visible:outline-primary aspect-square overflow-hidden rounded-xl border p-0 focus-visible:outline-2 focus-visible:outline-offset-2 enabled:cursor-pointer disabled:cursor-not-allowed motion-safe:transition-[border-color,box-shadow]',
                          chosen
                            ? 'border-primary ring-primary ring-1'
                            : 'border-base-content/20 enabled:hover:border-base-content/50',
                        ]}
                        disabled={submitting.value || (!chosen && complete)}
                        aria-label={`候选文字 ${index + 1}`}
                        aria-pressed={chosen}
                        data-captcha-candidate={index}
                        onClick={() => toggle(index)}
                      >
                        {renderCandidate(current.sheet, index)}
                      </button>
                    )
                  })
                : candidates.map(index => (
                    <Skeleton key={index} class={['aspect-square rounded-xl', !loading.value && 'animate-none']} />
                  ))}
            </div>
          </div>

          {error.value && <p class="text-error m-0 text-sm" role="alert">{error.value}</p>}

          <footer
            class="flex flex-col gap-2.5 border-t border-(--ui-surface-border) pt-3 sm:flex-row sm:items-center sm:justify-between"
            data-captcha-footer
          >
            <div
              class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-xl bg-(--ui-surface-subtle-bg) p-2 sm:w-80 sm:px-3"
              role="group"
              aria-label="已选文字"
              data-captcha-selection
            >
              <span class="ui-text-muted text-sm" aria-hidden="true">已选</span>
              <span class="sr-only" role="status">{`已选 ${selected.value.length} 个字，共 4 个`}</span>
              <div class="grid w-full max-w-44 grid-cols-4 gap-1.5 justify-self-center">
                {selectionSlots.map((order) => {
                  const index = selected.value[order]
                  return current && index !== undefined
                    ? (
                        <button
                          key={order}
                          type="button"
                          class={[
                            selectionSlotClass,
                            'border-primary/50 bg-base-100 enabled:hover:border-primary focus-visible:outline-primary p-0 focus-visible:outline-2 focus-visible:outline-offset-2 enabled:cursor-pointer',
                          ]}
                          aria-label={`删除已选择文字 ${order + 1}`}
                          data-captcha-selected={order}
                          disabled={submitting.value}
                          onClick={() => remove(order)}
                        >
                          <Transition
                            enterActiveClass="motion-safe:transition-[opacity,scale] motion-safe:duration-150 motion-safe:ease-(--ui-ease-enter)"
                            enterFromClass="motion-safe:scale-90 motion-safe:opacity-0"
                            appear
                            onLeave={(_element, done) => done()}
                          >
                            <span key={index} class="block size-full overflow-hidden rounded-[inherit]">
                              {renderCandidate(current.sheet, index)}
                            </span>
                          </Transition>
                        </button>
                      )
                    : (
                        <span
                          key={order}
                          class={[selectionSlotClass, 'ui-text-muted border-base-content/20 grid place-items-center border-dashed text-sm tabular-nums']}
                          aria-hidden="true"
                        >
                          {order + 1}
                        </span>
                      )
                })}
              </div>
              <Button
                variant="ghost"
                size="sm"
                aria-label="删除最后一个字"
                data-captcha-undo
                disabled={submitting.value || !selected.value.length}
                onClick={() => remove(selected.value.length - 1)}
              >
                <Icon name={I.BACKSPACE} size="sm" />
                删除
              </Button>
            </div>

            <div class="grid grid-cols-2 gap-2 sm:flex">
              <Button
                variant="ghost"
                disabled={submitting.value}
                onClick={() => emit('cancel')}
              >
                稍后
              </Button>
              <Button
                color="primary"
                class="min-w-24"
                loading={submitting.value}
                disabled={loading.value || !current || !complete}
                onClick={() => void submit()}
              >
                确认
              </Button>
            </div>
          </footer>
        </div>
      )
    }
  },
})

function masterDialog(api: CaptchaApi) {
  let verified = false
  const holder: { handle?: ModalHandle } = {}

  const handle = appModal.open({
    label: captchaTitle,
    initialFocus: '[data-app-captcha-challenge]',
    content: () => (
      <CaptchaChallenge
        api={api}
        onCancel={() => holder.handle?.close()}
        onVerified={() => {
          verified = true
          holder.handle?.close()
        }}
      />
    ),
    showConfirm: false,
    showCancel: false,
    confirmOnEnter: false,
    size: 'lg',
    immersive: false,
    inset: false,
    closeOnBackdrop: false,
    history: true,
  })
  holder.handle = handle

  return handle.closed.then(() => verified)
}

function standaloneDialog(api: CaptchaApi) {
  return new Promise<boolean>((resolve) => {
    const host = document.createElement('div')
    host.dataset.appCaptcha = 'host'
    const shadow = host.attachShadow({ mode: 'open' })
    const style = document.createElement('style')
    const root = document.createElement('div')
    style.textContent = mainStyles
    root.dataset.theme = resolveStandaloneTheme()
    shadow.append(style, root)
    document.body.append(host)
    const unbindMotion = bindMotionRoot(root)

    let app: App<Element> | undefined
    let settled = false

    const settle = (value: boolean) => {
      if (settled)
        return
      settled = true
      resolve(value)
      queueMicrotask(() => {
        app?.unmount()
        unbindMotion()
        host.remove()
      })
    }

    const StandaloneCaptcha = defineComponent({
      name: 'StandaloneCaptcha',
      setup: () => () => (
        <ModalHost>
          <Dialog
            open
            label={captchaTitle}
            initialFocus="[data-app-captcha-challenge]"
            size="lg"
            immersive={false}
            inset={false}
            closeOnBackdrop={false}
            onClose={() => settle(false)}
          >
            {{
              default: () => (
                <CaptchaChallenge
                  api={api}
                  onCancel={() => settle(false)}
                  onVerified={() => settle(true)}
                />
              ),
            }}
          </Dialog>
        </ModalHost>
      ),
    })

    app = createApp(StandaloneCaptcha)
    app.mount(root)
  })
}

/** 打开原生四字点选人机验证；同一时间只保留一个验证任务。 */
export function showCaptcha(api: CaptchaApi) {
  if (active)
    return active

  const pending = document.getElementById('my-app')
    ? masterDialog(api)
    : standaloneDialog(api)
  const settled = pending.finally(() => {
    if (active === settled)
      active = undefined
  })

  active = settled
  return settled
}
