import { Button, Progress } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../.storybook/preview'

const meta = preview.meta({
  title: 'UI/Progress',
  component: Progress,
  args: {
    active: true,
  },
  render: args => ({
    components: { Progress },
    setup: () => ({ args }),
    template: `
      <section class="min-h-28 bg-base-100 p-6" aria-label="Progress preview">
        <Progress v-bind="args" />
        <p class="text-sm text-base-content/70">Content stays in place below the viewport indicator.</p>
      </section>
    `,
  }),
  parameters: {
    docs: {
      description: {
        component:
          'Progress 默认固定在视口顶缘，也可定位在最近的定位容器顶部。它不占据布局，也不替调用方声明内容区域的 busy 状态。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({
  name: '进行中',
})

export const Inactive = meta.story({
  name: '已结束',
  args: {
    active: false,
  },
})

export const Toggle = meta.story({
  name: '完成与重启',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Button, Progress },
    setup() {
      const active = ref(true)
      return { active }
    },
    template: `
      <section aria-label="Progress lifecycle" class="flex min-h-28 items-center gap-3 bg-base-100 p-6">
        <Progress :active="active" />
        <Button color="primary" @click="active = !active">
          {{ active ? 'Finish progress' : 'Start progress' }}
        </Button>
        <span class="text-sm text-base-content/70">
          State:
          <output aria-live="polite" data-ui-progress-state>{{ active ? 'active' : 'inactive' }}</output>
        </span>
      </section>
    `,
  }),
})

Toggle.test('finishes and restarts the visual loading indicator', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const state = canvasElement.querySelector<HTMLOutputElement>('[data-ui-progress-state]')
  const progress = () => canvasElement.querySelector<HTMLElement>('[data-ui-progress]')

  if (!state)
    throw new Error('Progress lifecycle story did not render its observable state')

  await expect(progress()).toBeInTheDocument()
  await expect(progress()).toHaveAttribute('aria-hidden', 'true')

  await userEvent.click(canvas.getByRole('button', { name: 'Finish progress' }))
  await expect(state).toHaveTextContent('inactive')
  await waitFor(async () => {
    await expect(progress()).not.toBeInTheDocument()
  })

  await userEvent.click(canvas.getByRole('button', { name: 'Start progress' }))
  await expect(state).toHaveTextContent('active')
  await expect(progress()).toBeInTheDocument()
})

export const Container = meta.story({
  name: '容器内进度',
  render: () => ({
    components: { Progress },
    template: `
      <section aria-label="局部加载区域" class="relative isolate mt-12 h-28 w-64 overflow-hidden bg-base-200 p-4">
        <Progress placement="container" />
        <p>加载中的内容区域</p>
      </section>
    `,
  }),
})

Container.test('keeps the indicator at the container top', async ({ canvasElement }) => {
  const container = within(canvasElement).getByRole('region', { name: '局部加载区域' })
  const progress = container.querySelector<HTMLElement>('[data-ui-progress]')!
  await expect(progress).toBeInTheDocument()
  await expect(progress.getBoundingClientRect().top).toBeCloseTo(container.getBoundingClientRect().top, 0)
  await expect(progress.getBoundingClientRect().width).toBeCloseTo(container.getBoundingClientRect().width, 0)
})
