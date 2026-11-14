import type { ThumbnailDebugSnapshot, ThumbnailSampleState } from '../../types'
import { expect, within } from 'storybook/test'
import preview from '../../../../../.storybook/preview'
import ThumbnailDebugRuler from './ThumbnailDebugRuler'

const sampleStates = ['idle', 'predicted', 'prefetching', 'background', 'foreground', 'cancelling', 'cached', 'failed'] satisfies ThumbnailSampleState[]
const snapshot: ThumbnailDebugSnapshot = {
  duration: 640,
  samples: Array.from({ length: 32 }, (_, index) => ({ time: index * 20 + 10, state: sampleStates[Math.floor(index / 4)]! })),
  prediction: { first: 90, last: 350, center: 230 },
}

const meta = preview.meta({
  title: 'UI/XPlayer/ThumbnailDebugRuler',
  component: ThumbnailDebugRuler,
  tags: ['autodocs', 'test'],
  args: { snapshot },
  parameters: {
    controls: { disable: true },
    docs: { description: { component: '预览图采样点的只读调试刻度。刻度对应实际采样时间，颜色与高度区分状态，底带独立标出预测范围。' } },
  },
  render: args => ({
    components: { ThumbnailDebugRuler },
    setup: () => ({ args }),
    template: '<div class="w-full max-w-3xl bg-black p-4"><ThumbnailDebugRuler v-bind="args" /></div>',
  }),
})

export const Default = meta.story({ name: '采样状态' })

Default.test('不同采样状态有文字图例，窄屏中完整呈现', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  try {
    for (const width of [960, 320]) {
      await page.viewport(width, 740)
      const ruler = within(canvasElement).getByRole('group', { name: '预览图采样刻度' })
      const canvas = within(ruler)
      await expect(canvas.getByText('32 个采样点')).toBeVisible()
      for (const label of ['未请求', '预测待取', '预测生成', '全片生成', '前台生成', '取消中', '已缓存', '失败'])
        await expect(canvas.getByText(`${label} 4`, { exact: true })).toBeVisible()
      await expect(ruler.scrollWidth).toBeLessThanOrEqual(ruler.clientWidth)
      const ticks = ruler.querySelectorAll<HTMLElement>('[data-app-thumbnail-sample]')
      await expect(ticks).toHaveLength(32)
      const bounds = ruler.getBoundingClientRect()
      for (const tick of ticks) {
        const mark = tick.getBoundingClientRect()
        await expect(mark.left).toBeGreaterThanOrEqual(bounds.left)
        await expect(mark.right).toBeLessThanOrEqual(bounds.right)
      }
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

export const FractionalTimes = Default.extend({
  name: '小数采样时间',
  args: {
    snapshot: {
      duration: 1001,
      samples: Array.from({ length: 160 }, (_, index) => ({ time: (index + 0.5) * (1001 / 160), state: 'idle' })),
      prediction: { first: 297.171875, last: 697.5718749999999, center: 497.371875 },
    },
  },
})

FractionalTimes.test('小数时间只显示必要精度，窄屏中摘要不溢出', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  try {
    await page.viewport(320, 740)
    const ruler = within(canvasElement).getByRole('group', { name: '预览图采样刻度' })
    await expect(within(ruler).getByText('预测 297.17～697.57s · 中心 497.37s')).toBeVisible()
    await expect(ruler.scrollWidth).toBeLessThanOrEqual(ruler.clientWidth)
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})
