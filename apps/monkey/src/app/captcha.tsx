import type { ModalHandle } from '@115master/ui'
import type { App, PropType } from 'vue'
import { bindMotionRoot, Button, Dialog, Loading, ModalHost, PopupHost, Skeleton, Tooltip, useReducedMotion } from '@115master/ui'
import {
  computed,
  createApp,
  defineComponent,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue'
import { appModal } from '@/app/modal'
import { I, Icon } from '@/icons'
import mainStyles from '@/styles/main.css?inline'
import { appLogger } from '@/utils/logger'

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

const candidates = Array.from({ length: 10 }, (_, index) => index)
const candidateColumns = 5
const candidateSize = 50
const selectionSpring = {
  type: 'spring',
  visualDuration: 0.42,
  bounce: 0.28,
} as const
let active: Promise<boolean> | undefined
let lastNonce = 0

const WithoutMotion = defineComponent({
  props: { id: String, reducedMotion: String },
  setup: (_, { slots }) => () => slots.default?.(),
})

const StaticMotionDiv = defineComponent({
  props: { layoutId: String, transition: Object },
  emits: ['layoutAnimationStart', 'layoutAnimationComplete'],
  setup: (_, { slots }) => () => <div>{slots.default?.()}</div>,
})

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

function renderCandidate(image: HTMLImageElement, index: number, label?: string) {
  return (
    <canvas
      class="block size-full"
      width={candidateSize}
      height={candidateSize}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : 'true'}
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
    tooltipTo: {
      type: Object as PropType<HTMLElement>,
      default: undefined,
    },
  },

  emits: {
    cancel: () => true,
    verified: () => true,
  },

  setup(props, { emit }) {
    const motionPreference = useReducedMotion()
    const animation = shallowRef<typeof import('motion-v')>()
    let loadedAnimation: typeof animation.value
    void import('motion-v').then((runtime) => {
      loadedAnimation = runtime
    }, (error: unknown) => appLogger.warn('加载验证码动画失败:', error))
    const reducedMotion = computed(() => !animation.value || motionPreference.value)
    const challenge = shallowRef<{ sign: string, prompt: HTMLImageElement, sheet: HTMLImageElement }>()
    const selected = ref<number[]>([])
    const flying = ref<number[]>([])
    const traveling = ref<number[]>([])
    const challengeNonce = ref(nonce())
    const loading = ref(true)
    const submitting = ref(false)
    const error = ref('')
    let controller: AbortController | undefined

    async function refresh(notice = '') {
      controller?.abort()
      controller = new AbortController()
      const { signal } = controller
      selected.value = []
      flying.value = []
      traveling.value = []
      challenge.value = undefined
      error.value = notice
      loading.value = true
      const round = nonce()
      challengeNonce.value = round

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
        prompt.className = 'pointer-events-none block size-full rounded-xl object-contain'
        animation.value = loadedAnimation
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

    function select(index: number) {
      if (
        loading.value
        || submitting.value
        || !challenge.value
        || selected.value.length >= 4
        || selected.value.includes(index)
      ) {
        return
      }

      const values = [...selected.value, index]
      flying.value = reducedMotion.value ? [] : values
      traveling.value = reducedMotion.value ? [] : [...traveling.value, index]
      selected.value = values
      error.value = ''
    }

    function remove(order: number) {
      if (submitting.value)
        return
      const value = selected.value[order]
      const values = selected.value.filter((_, index) => index !== order)
      flying.value = reducedMotion.value ? [] : values
      traveling.value = reducedMotion.value ? [] : traveling.value.filter(index => index !== value)
      selected.value = values
      error.value = ''
    }

    function settle(index: number) {
      flying.value = flying.value.filter(value => value !== index)
      traveling.value = traveling.value.filter(value => value !== index)
    }

    function toggle(index: number) {
      const order = selected.value.indexOf(index)
      if (order < 0) {
        select(index)
        return
      }
      remove(order)
    }

    function removeAll() {
      if (!selected.value.length)
        return
      selected.value = []
      flying.value = []
      traveling.value = []
      error.value = ''
    }

    async function submit() {
      const current = challenge.value
      if (!current) {
        error.value = '请先加载验证码'
        return
      }
      if (selected.value.length !== 4) {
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

    watch(reducedMotion, (reduced) => {
      if (reduced) {
        flying.value = []
        traveling.value = []
      }
    }, { flush: 'sync' })

    onMounted(() => void refresh())
    onBeforeUnmount(() => controller?.abort())

    return () => {
      const current = challenge.value
      const MotionConfig = animation.value?.MotionConfig ?? WithoutMotion
      const LayoutGroup = animation.value?.LayoutGroup ?? WithoutMotion
      const MotionDiv = animation.value?.motion.div ?? StaticMotionDiv
      return (
        <div class="flex flex-col pb-1 select-none focus:outline-none" tabindex={-1} data-app-captcha-challenge>
          <MotionConfig reducedMotion={reducedMotion.value ? 'always' : 'never'}>
            <LayoutGroup id={`captcha-${challengeNonce.value}`}>
              {current
                ? (
                    <>
                      <div class="mx-auto w-full max-w-[480px]">
                        <Tooltip content="换一组" placement="top" to={props.tooltipTo}>
                          <button
                            type="button"
                            class="focus-visible:ring-primary/30 flex aspect-[72/23] w-full cursor-pointer items-center justify-center rounded-xl border-0 p-0 focus-visible:ring-2 focus-visible:outline-none disabled:cursor-wait"
                            aria-label="换一组验证码"
                            data-captcha-prompt
                            disabled={loading.value || submitting.value}
                            onClick={() => void refresh()}
                          >
                            <span
                              class="block size-full"
                              ref={(element) => {
                                if (element instanceof HTMLElement && current.prompt.parentNode !== element)
                                  element.append(current.prompt)
                              }}
                            />
                          </button>
                        </Tooltip>
                      </div>
                      <div class="flex flex-col">
                        <div class="order-2 mx-auto mt-5 grid w-full max-w-[480px] grid-cols-5 gap-3" role="group" aria-label="验证码候选文字">
                          {candidates.map((index) => {
                            const chosen = selected.value.includes(index)
                            const travelingToSelection = traveling.value.includes(index)
                            return (
                              <button
                                key={index}
                                type="button"
                                class={[
                                  'focus-visible:ring-primary/30 relative grid aspect-square place-items-center rounded-lg border p-0 transition-[background-color,border-color,opacity] focus-visible:ring-2 focus-visible:outline-none enabled:cursor-pointer disabled:cursor-not-allowed',
                                  chosen
                                    ? 'border-base-content/10 bg-primary/30'
                                    : 'border-base-content/15 enabled:hover:border-base-content/30 bg-transparent',
                                  selected.value.length >= 4 && !chosen && 'opacity-40',
                                ]}
                                disabled={
                                  submitting.value
                                  || (!chosen && selected.value.length >= 4)
                                }
                                title={`${chosen ? '撤回' : '选择'}候选文字 ${index + 1}`}
                                aria-label={`${chosen ? '撤回' : '选择'}候选文字 ${index + 1}`}
                                data-captcha-candidate={index}
                                onClick={() => toggle(index)}
                              >
                                {chosen && (
                                  <div
                                    class="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
                                    aria-hidden="true"
                                    data-captcha-chosen-image={index}
                                  >
                                    {renderCandidate(current.sheet, index)}
                                    <span class="bg-primary/15 absolute inset-0" data-captcha-chosen-mask />
                                  </div>
                                )}
                                <MotionDiv
                                  class="relative z-10 size-full overflow-hidden"
                                  layoutId={reducedMotion.value ? undefined : `character-${index}`}
                                  transition={animation.value ? selectionSpring : undefined}
                                  style={{
                                    borderRadius: 8,
                                    visibility: chosen && !travelingToSelection ? 'hidden' : undefined,
                                  }}
                                  data-captcha-motion-source={index}
                                  data-captcha-layout-id={`character-${index}`}
                                >
                                  {renderCandidate(current.sheet, index)}
                                </MotionDiv>
                              </button>
                            )
                          })}
                        </div>
                        <div
                          class={[
                            'bg-base-content/5 relative order-1 mx-auto mt-5 flex h-20 w-full max-w-[480px] items-center justify-center gap-3 rounded-xl py-3 pl-3',
                            selected.value.length ? 'pr-16' : 'pr-3',
                          ]}
                          role="group"
                          aria-label="已选文字"
                          aria-live="polite"
                          data-captcha-selection
                        >
                          {!selected.value.length && (
                            <span
                              class="text-base-content/45 text-center text-sm leading-6"
                              data-captcha-placeholder
                            >
                              <span class="block">请观察图片提示，并按顺序点击上方对应文字。</span>
                              <span class="text-base-content/35 block" data-captcha-placeholder-hint>
                                点击上方图片，换一张
                              </span>
                            </span>
                          )}
                          {selected.value.map((index, order) => {
                            const moving = flying.value.includes(index)
                            return (
                              <div
                                key={index}
                                class={[
                                  'group relative size-12 cursor-pointer rounded-lg border bg-transparent p-0 sm:size-14',
                                  moving
                                    ? 'border-transparent'
                                    : 'border-base-content/15 hover:border-error/35 focus-within:border-error/35 transition-colors',
                                ]}
                                data-captcha-selected={order}
                                data-captcha-flying={moving ? 'true' : undefined}
                                onClick={() => remove(order)}
                              >
                                <MotionDiv
                                  class={[
                                    'size-full overflow-hidden transition-opacity',
                                    !moving && 'group-focus-within:opacity-15 group-hover:opacity-15',
                                  ]}
                                  layoutId={reducedMotion.value ? undefined : `character-${index}`}
                                  transition={animation.value ? selectionSpring : undefined}
                                  style={{ borderRadius: 8 }}
                                  onLayoutAnimationStart={() => {
                                    if (!reducedMotion.value && !flying.value.includes(index))
                                      flying.value = [...flying.value, index]
                                  }}
                                  onLayoutAnimationComplete={() => settle(index)}
                                  data-captcha-motion-target={index}
                                  data-captcha-layout-id={`character-${index}`}
                                >
                                  {renderCandidate(current.sheet, index, `已选择文字 ${order + 1}`)}
                                </MotionDiv>
                                <Button
                                  color="error"
                                  size="sm"
                                  shape="circle"
                                  class={[
                                    'absolute top-1/2 left-1/2 z-10 -translate-x-1/2 -translate-y-1/2 opacity-0 transition-opacity',
                                    moving
                                      ? 'pointer-events-none'
                                      : 'group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100',
                                  ]}
                                  title={`删除已选择文字 ${order + 1}`}
                                  aria-label={`删除已选择文字 ${order + 1}`}
                                  tabindex={moving ? -1 : undefined}
                                  data-captcha-selected-remove
                                  onClick={(event) => {
                                    event.stopPropagation()
                                    remove(order)
                                  }}
                                >
                                  <Icon name={I.CLOSE} size="sm" />
                                </Button>
                              </div>
                            )
                          })}
                          {!!selected.value.length && (
                            <Button
                              variant="ghost"
                              size="md"
                              shape="square"
                              color="error"
                              class="absolute right-3"
                              title="删除全部已选文字"
                              aria-label="删除全部已选文字"
                              data-captcha-remove-all
                              disabled={submitting.value}
                              onClick={removeAll}
                            >
                              <Icon name={I.BACKSPACE} size="md" />
                            </Button>
                          )}
                        </div>
                      </div>
                    </>
                  )
                : (
                    <div
                      class="relative mx-auto w-full max-w-[480px]"
                      data-captcha-loading-layout
                    >
                      <Skeleton class="aspect-[72/23] w-full rounded-xl" data-captcha-loading-prompt />
                      <Skeleton class="mt-5 h-20 w-full rounded-xl" data-captcha-loading-selection />
                      <div class="mt-5 grid grid-cols-5 gap-3" data-captcha-loading-candidates>
                        {candidates.map(index => (
                          <Skeleton key={index} class="aspect-square rounded-lg" />
                        ))}
                      </div>
                      <div class="absolute inset-0 grid place-items-center">
                        {loading.value
                          ? (
                              <div class="ui-surface-floating rounded-full px-4 py-2">
                                <Loading variant="spinner" size="sm" layout="inline" tone="primary" label="正在加载验证码…" />
                              </div>
                            )
                          : <Button color="neutral" size="sm" onClick={() => void refresh()}>重试</Button>}
                      </div>
                    </div>
                  )}

              {error.value && (
                <p class="text-error mx-auto mt-5 w-full max-w-[480px] text-sm" role="alert">{error.value}</p>
              )}

              <div class="mx-auto mt-4 grid w-full max-w-[480px] grid-cols-2 gap-3">
                <Button
                  color="neutral"
                  disabled={submitting.value}
                  onClick={() => emit('cancel')}
                >
                  稍后
                </Button>
                <Button
                  color="primary"
                  loading={submitting.value}
                  disabled={loading.value || !current || selected.value.length !== 4}
                  onClick={() => void submit()}
                >
                  确认
                </Button>
              </div>
            </LayoutGroup>
          </MotionConfig>
        </div>
      )
    }
  },
})

function masterDialog(api: CaptchaApi) {
  let verified = false
  const holder: { handle?: ModalHandle } = {}

  const handle = appModal.open({
    title: '人机验证',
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
    size: 'md',
    closeOnBackdrop: false,
    history: true,
  })
  holder.handle = handle

  return handle.closed.then(() => verified)
}

function standaloneTheme() {
  const value = document.documentElement.getAttribute('data-theme')
  if (value === 'light' || value === 'dark')
    return value
  return globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function standaloneDialog(api: CaptchaApi) {
  return new Promise<boolean>((resolve) => {
    const host = document.createElement('div')
    host.dataset.appCaptcha = 'host'
    const shadow = host.attachShadow({ mode: 'open' })
    const style = document.createElement('style')
    const root = document.createElement('div')
    style.textContent = mainStyles
    root.dataset.theme = standaloneTheme()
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
        <PopupHost>
          <ModalHost>
            <Dialog
              open
              title="人机验证"
              initialFocus="[data-app-captcha-challenge]"
              size="md"
              closeOnBackdrop={false}
              onClose={() => settle(false)}
            >
              {{
                default: () => (
                  <CaptchaChallenge
                    api={api}
                    tooltipTo={root}
                    onCancel={() => settle(false)}
                    onVerified={() => settle(true)}
                  />
                ),
              }}
            </Dialog>
          </ModalHost>
        </PopupHost>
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
