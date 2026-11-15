import { expect, userEvent, waitFor, within } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import NextEpisodeCountdown from './NextEpisodeCountdown'

const meta = preview.meta({
  title: 'App/NextEpisodeCountdown',
  component: NextEpisodeCountdown,
  tags: ['autodocs', 'test'],
  args: { remaining: 5, duration: 5 },
  render: args => ({
    components: { NextEpisodeCountdown },
    setup: () => ({ args }),
    template: '<div class="relative h-48 w-full bg-[linear-gradient(120deg,#61717a_0%,#b08d61_50%,#354451_100%)] sm:h-96"><NextEpisodeCountdown v-bind="args" /></div>',
  }),
})

export const Default = meta.story()

Default.test('倒计时圆环连续变化且取消操作可见', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByRole('button', { name: '取消' })).toBeVisible()
  const ring = canvasElement.querySelector('.countdown-ring')!
  const start = getComputedStyle(ring).strokeDashoffset
  await waitFor(() => expect(getComputedStyle(ring).strokeDashoffset).not.toBe(start))
})

export const Autofocus = meta.story({ args: { autofocus: true } })

Autofocus.test('自动聚焦下一集按钮，键盘操作后保留焦点提示', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const next = canvas.getByRole('button', { name: '下一集' })
  await expect(next).toHaveFocus()
  await userEvent.tab({ shift: true })
  await expect(canvas.getByRole('button', { name: '取消' })).toHaveFocus()
  await userEvent.tab()
  await expect(next).toHaveFocus()
  await expect(getComputedStyle(next).outlineStyle).not.toBe('none')
})
