import type { MotionPreference } from '@115master/ui'
import { bindMotionRoot, Button, Dialog, Progress, setMotionPreference, useReducedMotion } from '@115master/ui'
import loadingStyles from 'daisyui/components/loading/object.js'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { onBeforeUnmount, onMounted, ref } from 'vue'
import preview from '../../.storybook/preview'

const motions = [
  {
    name: 'standard',
    label: 'Standard',
    detail: '颜色、透明度与轻量状态变化',
    token: 'var(--ui-ease-standard)',
  },
  {
    name: 'enter',
    label: 'Enter',
    detail: '元素出现或进入后的自然减速',
    token: 'var(--ui-ease-enter)',
  },
  {
    name: 'exit',
    label: 'Exit',
    detail: '元素离开或消失前的持续加速',
    token: 'var(--ui-ease-exit)',
  },
  {
    name: 'move',
    label: 'Move',
    detail: '位置、尺寸与布局的结构性几何变化',
    token: 'var(--ui-ease-move)',
  },
  {
    name: 'settle',
    label: 'Settle',
    detail: '进度或跟随值快速抵达稳定终点',
    token: 'var(--ui-ease-settle)',
  },
  {
    name: 'snap',
    label: 'Snap',
    detail: '吸附落位时允许轻微越界回弹',
    token: 'var(--ui-ease-snap)',
  },
  {
    name: 'linear',
    label: 'Linear',
    detail: '滚动时间线、旋转与连续匀速过程',
    token: 'var(--ui-ease-linear)',
  },
] as const

function originalLoadingMask(selector: string, mode: 'standard' | 'reduce') {
  const rule = Object.values(loadingStyles[selector] ?? {}).find(value => value['mask-image'])
  const mask = mode === 'standard'
    ? rule?.['@media (prefers-reduced-motion: no-preference)']?.['mask-image']
    : rule?.['mask-image']
  if (!mask)
    throw new Error(`Original daisyUI loading mask was not found for ${selector} in ${mode} mode`)
  return decodeURIComponent(mask)
}

function fixture() {
  const active = ref(false)
  const toggle = () => active.value = !active.value

  return { active, toggle }
}

const meta = preview.meta({
  title: 'Foundations/Motion',
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        component:
          'Motion Token 是由 `--ui-ease-*` 暴露的语义 timing-function 词汇，用于按状态变化、进入、退出、结构移动、收敛、吸附或匀速等交互意图选择曲线。持续时间、延迟和编排仍由使用场景决定；不要依赖数学曲线族或硬编码 cubic-bezier，并在减少动态效果时移除路径插值但保留最终结果。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Comparison = meta.story({
  name: '语义曲线对比',
  parameters: {
    docs: {
      description: {
        story: '回答相同距离与时长下，各语义 Motion Token 的节奏有何不同。父 Canvas 保持在起点，只有用户操作或附着测试会触发移动。',
      },
    },
  },
  render: () => ({
    components: { Button },
    setup: () => ({ ...fixture(), motions }),
    template: `
      <main
        aria-labelledby="ui-motion-comparison-title"
        class="min-h-screen bg-base-100 p-[clamp(1rem,4vw,2rem)] text-base-content"
      >
        <div class="mx-auto grid w-full max-w-6xl gap-6">
        <header class="flex flex-wrap items-end justify-between gap-6 rounded-box border border-base-300 bg-base-200 p-[clamp(1.25rem,4vw,1.75rem)] max-md:items-stretch">
          <div class="min-w-[min(100%,18rem)]">
            <p class="m-0 mb-2 text-xs font-bold uppercase tracking-[0.08em] text-base-content/70">Foundations Motion</p>
            <h1 id="ui-motion-comparison-title" class="m-0 text-[clamp(1.75rem,5vw,3rem)] leading-none">语义曲线对比</h1>
            <p class="m-0 mt-3 max-w-2xl leading-[1.6] text-base-content/75">所有轨道使用相同距离与 800ms 时长，仅 timing function 不同。</p>
          </div>
          <div class="flex flex-wrap items-center gap-3 max-md:items-stretch">
            <Button
              :aria-pressed="active"
              color="primary"
              @click="toggle"
            >
              {{ active ? '返回起点' : '移至终点' }}
            </Button>
            <span class="inline-flex min-h-10 items-center gap-1.5 rounded-field border border-base-300 bg-base-100 px-3 text-[0.8125rem] text-base-content/75">
              当前位置
              <output class="font-bold tabular-nums text-base-content"
                aria-label="曲线对比当前位置"
                aria-live="polite"
                data-ui-motion-position
              >
                {{ active ? '终点' : '起点' }}
              </output>
            </span>
          </div>
        </header>

        <ul class="m-0 grid list-none gap-3 p-0" aria-label="Motion Token 语义列表">
          <li
            v-for="motion in motions"
            :key="motion.name"
            class="grid grid-cols-[minmax(12rem,0.75fr)_minmax(16rem,1.25fr)] items-center gap-6 rounded-box border border-base-300 bg-base-100 p-4 max-md:grid-cols-1 max-md:gap-4"
            :style="{ '--ui-motion-ease': motion.token }"
          >
            <div class="grid min-w-0 grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-1">
              <strong class="text-base">{{ motion.label }}</strong>
              <code class="w-fit justify-self-start rounded-field border border-base-300 bg-base-200 px-1.5 py-0.5 text-xs font-semibold text-base-content">--ui-ease-{{ motion.name }}</code>
              <span class="col-span-2 text-[0.8125rem] leading-6 text-base-content/70">{{ motion.detail }}</span>
            </div>
            <div class="relative h-14 rounded-full bg-base-200 shadow-[inset_0_0_0_var(--border)_var(--color-base-300)]" aria-hidden="true">
              <span class="absolute inset-y-1.5 start-1.5 w-11 rounded-full border border-dashed border-primary/60" />
              <span class="absolute inset-y-1.5 end-1.5 w-11 rounded-full border border-dashed border-primary/60" />
              <span
                class="absolute start-1.5 top-1.5 grid size-11 place-items-center rounded-full bg-primary font-extrabold text-primary-content shadow-[0_0.5rem_1.25rem_color-mix(in_oklab,var(--color-primary)_30%,transparent)] transition-[inset-inline-start] duration-800 motion-reduce:duration-0 [transition-timing-function:var(--ui-motion-ease)]"
                :class="{ 'start-[calc(100%-3.125rem)]': active }"
              >{{ motion.name.slice(0, 1).toUpperCase() }}</span>
            </div>
          </li>
        </ul>
        </div>
      </main>
    `,
  }),
})

export const MagneticSnap = meta.story({
  name: '磁贴吸附',
  parameters: {
    docs: {
      description: {
        story: '回答何时使用 Snap：它只适合允许轻微越界回弹的吸附落位；普通位置或布局变化应使用 Move。',
      },
    },
  },
  render: () => ({
    components: { Button },
    setup: fixture,
    template: `
      <main
        aria-labelledby="ui-motion-snap-title"
        class="min-h-screen bg-base-100 p-[clamp(1rem,4vw,2rem)] text-base-content"
      >
        <div class="mx-auto grid w-full max-w-6xl gap-6">
        <header class="flex flex-wrap items-end justify-between gap-6 rounded-box border border-base-300 bg-base-200 p-[clamp(1.25rem,4vw,1.75rem)] max-md:items-stretch">
          <div class="min-w-[min(100%,18rem)]">
            <p class="m-0 mb-2 text-xs font-bold uppercase tracking-[0.08em] text-base-content/70">--ui-ease-snap</p>
            <h1 id="ui-motion-snap-title" class="m-0 text-[clamp(1.75rem,5vw,3rem)] leading-none">磁贴吸附</h1>
            <p class="m-0 mt-3 max-w-2xl leading-[1.6] text-base-content/75">磁贴接近目标后略微越界，再回落到唯一的吸附位置。</p>
          </div>
          <div class="flex flex-wrap items-center gap-3 max-md:items-stretch">
            <Button
              :aria-pressed="active"
              color="primary"
              @click="toggle"
            >
              {{ active ? '返回起点' : '吸附到目标' }}
            </Button>
            <span class="inline-flex min-h-10 items-center gap-1.5 rounded-field border border-base-300 bg-base-100 px-3 text-[0.8125rem] text-base-content/75">
              当前位置
              <output class="font-bold tabular-nums text-base-content"
                aria-label="磁贴当前位置"
                aria-live="polite"
                data-ui-motion-snap-position
              >
                {{ active ? '吸附目标' : '起点' }}
              </output>
            </span>
          </div>
        </header>

        <section class="relative min-h-[22rem] overflow-hidden rounded-box border border-base-300 bg-linear-to-br from-primary/10 to-secondary/10 shadow-[inset_0_0_3rem_color-mix(in_oklab,var(--color-primary)_8%,transparent)] max-md:min-h-72" aria-label="吸附演示区域">
          <div class="absolute start-8 top-1/2 grid size-32 -translate-y-1/2 place-items-end justify-center rounded-box border-2 border-dashed border-primary/60 bg-primary/10 pb-3 text-xs font-bold text-base-content/70 max-md:start-4 max-md:size-22">
            <span>起点</span>
          </div>
          <div class="absolute end-8 top-1/2 grid size-32 -translate-y-1/2 place-items-end justify-center rounded-box border-2 border-dashed border-primary/60 bg-primary/10 pb-3 text-xs font-bold text-base-content/70 max-md:end-4 max-md:size-22">
            <span>吸附目标</span>
          </div>
          <div
            class="absolute start-10 top-1/2 grid size-28 -translate-y-1/2 place-items-center rounded-box border border-white/35 bg-linear-to-br from-primary to-secondary text-2xl font-black text-primary-content shadow-[0_1.25rem_3rem_color-mix(in_oklab,var(--color-primary)_28%,transparent),inset_0_1px_0_color-mix(in_oklab,white_42%,transparent)] transition-[inset-inline-start] duration-560 motion-reduce:duration-0 [transition-timing-function:var(--ui-ease-snap)] max-md:start-[1.375rem] max-md:size-19 max-md:text-base"
            :class="{ 'start-[calc(100%-9.5rem)] max-md:start-[calc(100%-6.125rem)]': active }"
            aria-hidden="true"
          >
            <span>115</span>
          </div>
        </section>
        </div>
      </main>
    `,
  }),
})

export const ReducedMotion = meta.story({
  name: '减少动态效果',
  parameters: {
    docs: {
      description: {
        story: '回答减少动态效果时保留什么：路径插值立即完成，但触发方式、最终位置与可读状态反馈保持不变。Storybook reduced-motion 项目会渲染并验证降级分支。',
      },
    },
  },
  render: () => ({
    components: { Button },
    setup() {
      return {
        ...fixture(),
        reduced: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      }
    },
    template: `
      <main
        aria-labelledby="ui-motion-reduced-title"
        class="min-h-screen bg-base-100 p-[clamp(1rem,4vw,2rem)] text-base-content"
      >
        <div class="mx-auto grid w-full max-w-6xl gap-6">
        <header class="flex flex-wrap items-end justify-between gap-6 rounded-box border border-base-300 bg-base-200 p-[clamp(1.25rem,4vw,1.75rem)] max-md:items-stretch">
          <div class="min-w-[min(100%,18rem)]">
            <p class="m-0 mb-2 text-xs font-bold uppercase tracking-[0.08em] text-base-content/70">prefers-reduced-motion</p>
            <h1 id="ui-motion-reduced-title" class="m-0 text-[clamp(1.75rem,5vw,3rem)] leading-none">减少动态效果</h1>
            <p class="m-0 mt-3 max-w-2xl leading-[1.6] text-base-content/75">偏好只改变抵达终点的路径，不改变操作及其结果。</p>
          </div>
          <div class="flex flex-wrap items-center gap-3 max-md:items-stretch">
            <span class="inline-flex min-h-10 items-center gap-1.5 rounded-field border border-primary/35 bg-primary/10 px-3 text-[0.8125rem] text-base-content/75">
              当前偏好
              <output class="font-bold tabular-nums text-base-content" aria-label="当前动态效果偏好" data-ui-motion-preference>
                {{ reduced ? '减少动态效果' : '完整动态效果' }}
              </output>
            </span>
            <Button
              :aria-pressed="active"
              color="primary"
              @click="toggle"
            >
              {{ active ? '返回起点' : '移至终点' }}
            </Button>
            <span class="inline-flex min-h-10 items-center gap-1.5 rounded-field border border-base-300 bg-base-100 px-3 text-[0.8125rem] text-base-content/75">
              当前位置
              <output class="font-bold tabular-nums text-base-content"
                aria-label="降级演示当前位置"
                aria-live="polite"
                data-ui-motion-reduced-position
              >
                {{ active ? '终点' : '起点' }}
              </output>
            </span>
          </div>
        </header>

        <section class="grid gap-4 rounded-box border border-base-300 bg-base-100 p-[clamp(1.25rem,5vw,3rem)] max-md:p-4" aria-label="动态效果降级演示">
          <div class="relative h-20 rounded-full bg-base-200 shadow-[inset_0_0_0_var(--border)_var(--color-base-300)]" aria-hidden="true">
            <span class="absolute inset-y-2.5 start-2.5 w-15 rounded-full border border-dashed border-primary/60" />
            <span class="absolute inset-y-2.5 end-2.5 w-15 rounded-full border border-dashed border-primary/60" />
            <span
              class="absolute start-2.5 top-2.5 grid size-15 place-items-center rounded-full bg-neutral text-sm font-extrabold text-neutral-content transition-[inset-inline-start] duration-640 motion-reduce:duration-0 [transition-timing-function:var(--ui-ease-move)]"
              :class="{ 'start-[calc(100%-4.375rem)]': active }"
              data-ui-motion-reduced-tile
            >115</span>
          </div>
          <p class="m-0 text-center text-sm leading-6 text-base-content/75">完整动态效果使用 Move 完成结构位移；减少动态效果时直接呈现相同终点。</p>
        </section>
        </div>
      </main>
    `,
  }),
})

export const PreferenceOverride = meta.story({
  name: '用户动画偏好',
  render: () => ({
    components: { Button, Dialog, Progress },
    setup() {
      const preference = ref<MotionPreference>('system')
      const reduced = useReducedMotion()
      const boundary = ref<HTMLElement>()
      const active = ref(true)
      const open = ref(false)
      const phase = ref('closed')
      let dispose: (() => void) | undefined
      setMotionPreference('system')
      onMounted(() => {
        if (boundary.value)
          dispose = bindMotionRoot(boundary.value)
      })
      onBeforeUnmount(() => {
        dispose?.()
        setMotionPreference('system')
      })
      function choose(value: MotionPreference) {
        preference.value = value
        setMotionPreference(value)
      }
      return { active, boundary, choose, open, phase, preference, reduced }
    },
    template: `
      <main class="min-h-screen bg-base-100 p-6 text-base-content">
        <h1 class="text-xl font-bold">用户动画偏好</h1>
        <div class="my-4 flex flex-wrap gap-3">
          <Button :aria-pressed="preference === 'system'" @click="choose('system')">跟随系统</Button>
          <Button :aria-pressed="preference === 'reduce'" @click="choose('reduce')">减少动画</Button>
          <Button :aria-pressed="preference === 'standard'" @click="choose('standard')">标准动画</Button>
        </div>
        <p>当前效果：<output aria-live="polite" aria-label="当前动画效果">{{ reduced ? '减少动画' : '标准动画' }}</output></p>
        <section ref="boundary" aria-label="动画偏好作用域" class="mt-6 rounded-box bg-base-200 p-4 transition-transform duration-640 motion-reduce:duration-0">
          <p class="transition-transform duration-640 motion-reduce:duration-0" data-ui-motion-sample>界面变化保留相同结果。</p>
        </section>
        <section aria-label="加载状态" :aria-busy="active" class="relative my-6 rounded-box bg-base-200 p-6">
          <Progress :active="active" placement="container" />
          <template v-if="active">
            <span aria-hidden="true" class="loading loading-spinner me-3" data-ui-motion-spinner />
            <span aria-hidden="true" class="loading loading-dots me-3" data-ui-motion-dots />
            <span aria-hidden="true" class="loading loading-ring me-3" data-ui-motion-ring />
            <span aria-hidden="true" class="skeleton me-3 inline-block h-4 w-20" data-ui-motion-skeleton />
            <progress aria-label="等待进度" max="100" class="progress progress-primary my-3" />
          </template>
          <progress aria-label="已完成进度" value="40" max="100" class="progress progress-primary my-3" />
          <Button @click="active = !active">{{ active ? '结束加载' : '开始加载' }}</Button>
        </section>
        <Button @click="open = true">打开偏好示例弹窗</Button>
        <output aria-label="弹窗状态" class="ms-3">{{ phase }}</output>
        <Dialog :open="open" label="偏好示例" @update:open="open = $event" @opened="phase = 'opened'" @closed="phase = 'closed'">
          <div class="p-6"><Button @click="open = false">关闭偏好示例弹窗</Button></div>
        </Dialog>
      </main>
    `,
  }),
})

PreferenceOverride.test('applies explicit choices to CSS, loading feedback and modal focus across system preferences', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const boundary = canvas.getByRole('region', { name: '动画偏好作用域' })
  const sample = canvasElement.querySelector<HTMLElement>('[data-ui-motion-sample]')
  const spinner = canvasElement.querySelector<HTMLElement>('[data-ui-motion-spinner]')
  const dots = canvasElement.querySelector<HTMLElement>('[data-ui-motion-dots]')
  const ring = canvasElement.querySelector<HTMLElement>('[data-ui-motion-ring]')
  const skeleton = canvasElement.querySelector<HTMLElement>('[data-ui-motion-skeleton]')
  const progress = canvas.getByRole('progressbar', { name: '等待进度' })
  const completedProgress = canvas.getByRole('progressbar', { name: '已完成进度' })
  const bar = () => canvasElement.querySelector<HTMLElement>('[data-ui-progress-bar]')
  if (!sample || !spinner || !dots || !ring || !skeleton || !bar())
    throw new Error('Motion preference preview did not render its CSS and loading examples')
  const loadingSamples = [
    { element: spinner, selector: '.loading-spinner' },
    { element: dots, selector: '.loading-dots' },
    { element: ring, selector: '.loading-ring' },
  ]

  await userEvent.click(canvas.getByRole('button', { name: '标准动画' }))
  for (const { element, selector } of loadingSamples)
    await expect(decodeURIComponent(getComputedStyle(element).maskImage)).toBe(originalLoadingMask(selector, 'standard'))

  await userEvent.click(canvas.getByRole('button', { name: '减少动画' }))
  await expect(canvas.getByLabelText('当前动画效果')).toHaveTextContent('减少动画')
  await expect(boundary).toHaveAttribute('data-ui-motion', 'reduce')
  await expect(getComputedStyle(boundary).transitionDuration).toBe('0s')
  await expect(getComputedStyle(sample).transitionDuration).toBe('0s')
  for (const { element, selector } of loadingSamples) {
    await expect(decodeURIComponent(getComputedStyle(element).maskImage)).toBe(originalLoadingMask(selector, 'reduce'))
    await expect(decodeURIComponent(getComputedStyle(element).maskImage)).toContain('animate')
  }
  await expect(getComputedStyle(skeleton, '::after').animationName).toBe('ui-skeleton-sweep')
  await expect(getComputedStyle(progress).animationName).toBe('ui-loading-pulse')
  await expect(progress).toBeVisible()
  await expect(completedProgress).toHaveAttribute('value', '40')
  await expect(getComputedStyle(completedProgress).animationName).toBe('none')
  const reducedBar = bar()
  if (!reducedBar)
    throw new Error('Loading progress disappeared before the task finished')
  await expect(getComputedStyle(reducedBar).animationName).toBe('none')
  for (const element of [progress, skeleton])
    await expect(element.getAnimations({ subtree: true }).some(animation => animation.playState === 'running')).toBe(true)
  const initialReducedPosition = reducedBar.style.transform
  await waitFor(() => expect(reducedBar.style.transform).not.toBe(initialReducedPosition))
  await expect(bar()).toBeVisible()

  const trigger = canvas.getByRole('button', { name: '打开偏好示例弹窗' })
  await userEvent.click(trigger)
  const dialog = await canvas.findByRole('dialog', { name: '偏好示例' })
  await expect(canvas.getByLabelText('弹窗状态')).toHaveTextContent('opened')
  await userEvent.click(within(dialog).getByRole('button', { name: '关闭偏好示例弹窗' }))
  await expect(canvas.getByLabelText('弹窗状态')).toHaveTextContent('closed')
  await expect(trigger).toHaveFocus()

  await userEvent.click(canvas.getByRole('button', { name: '标准动画' }))
  await expect(canvas.getByLabelText('当前动画效果')).toHaveTextContent('标准动画')
  await expect(boundary).toHaveAttribute('data-ui-motion', 'standard')
  await expect(Number.parseFloat(getComputedStyle(boundary).transitionDuration)).toBeGreaterThan(0)
  await expect(Number.parseFloat(getComputedStyle(sample).transitionDuration)).toBeGreaterThan(0)
  for (const { element, selector } of loadingSamples)
    await expect(decodeURIComponent(getComputedStyle(element).maskImage)).toBe(originalLoadingMask(selector, 'standard'))
  await expect(getComputedStyle(skeleton, '::after').animationName).toBe('ui-skeleton-sweep')
  await expect(getComputedStyle(progress).animationName).toBe('progress')
  await expect(getComputedStyle(completedProgress).animationName).toBe('none')
  const initial = bar()?.style.transform
  await waitFor(() => expect(bar()?.style.transform).not.toBe(initial))
  await userEvent.click(canvas.getByRole('button', { name: '结束加载' }))
  await waitFor(() => expect(bar()).not.toBeInTheDocument())
  await expect(spinner).not.toBeInTheDocument()
  await expect(dots).not.toBeInTheDocument()
  await expect(ring).not.toBeInTheDocument()
  await expect(progress).not.toBeInTheDocument()
})
