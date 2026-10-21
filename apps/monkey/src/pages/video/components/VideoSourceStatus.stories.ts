import { expect, userEvent, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../../.storybook/preview'
import VideoSourceStatus from './VideoSourceStatus.vue'

const meta = preview.meta({
  title: 'App/VideoSourceStatus',
  component: VideoSourceStatus,
  tags: ['autodocs', 'test'],
  args: { errors: [], available: false, loading: false },
  render: args => ({
    components: { VideoSourceStatus },
    setup: () => ({ args }),
    template: '<div class="p-4"><VideoSourceStatus v-bind="args" /></div>',
  }),
})

export const Default = meta.story({ name: '无错误' })
export const Fallback = meta.story({
  name: '原画失败但 HLS 可用',
  args: { available: true, errors: ['原画授权失败，请检查浏览器和油猴版本后重试'] },
})
export const Retry = meta.story({
  name: '加载失败后重试',
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { VideoSourceStatus },
    setup() {
      const errors = ref(['原画授权失败', '获取视频流失败'])
      const retry = () => {
        errors.value = []
      }
      return { errors, retry }
    },
    template: '<div class="p-4"><VideoSourceStatus :errors="errors" :available="false" :loading="false" @retry="retry" /><output>{{ errors.length ? "等待重试" : "已重新加载" }}</output></div>',
  }),
})

Retry.test('offers recovery when no source is available', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByRole('alert')).toHaveTextContent('无法加载视频')
  await userEvent.click(canvas.getByRole('button', { name: '重新加载视频源' }))
  await expect(canvas.queryByRole('alert')).toBeNull()
  await expect(canvas.getByText('已重新加载')).toBeVisible()
})
