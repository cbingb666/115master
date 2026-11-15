import { expect, waitFor, within } from 'storybook/test'
import preview from '../../../.storybook/preview'
import FileName from './index'

const meta = preview.meta({
  title: 'App/FileName',
  component: FileName,
  args: { name: '旅行记录-春季山间徒步与沿途风景合集.mp4' },
  tags: ['autodocs', 'test'],
  render: args => ({
    components: { FileName },
    setup: () => ({ args }),
    template: '<div class="w-56"><FileName v-bind="args" /></div>',
  }),
})

export const Default = meta.story({})

export const Overflow = meta.story({
  name: '窄容器与多行文件名',
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { FileName },
    setup: () => ({
      files: [
        { name: '旅行记录-春季山间徒步与沿途风景合集.mp4', end: '景合集.mp4' },
        { name: '旅行记录-春季山间徒步与沿途风景合集', end: '景合集' },
        { name: '旅行🏖🌅🚶.mp4', end: '🏖🌅🚶.mp4' },
        { name: 'a.mp4', end: 'a.mp4' },
        { name: '旅行记录-春季山间徒步与沿途风景合集', end: '景合集', directory: true },
        { name: '旅行记录.2026年春季资料归档', end: '料归档', directory: true },
      ],
      lines: [1, 2, 4],
    }),
    template: `
      <div class="flex flex-wrap items-start gap-8 text-sm leading-5">
        <section v-for="width in ['w-32', 'w-56', 'w-96']" :key="width" :class="width" class="space-y-4" aria-label="文件名缩略">
          <div v-for="line in lines" :key="line" class="space-y-2">
            <FileName v-for="file in files" :key="file.name + !!file.directory" :name="file.name" :directory="file.directory" :lines="line" :data-app-filename-ending="file.end" />
          </div>
        </section>
      </div>
    `,
  }),
})

Overflow.test('缩略时保留开头、末尾字符和扩展名且不溢出容器', async ({ canvasElement }) => {
  for (const name of canvasElement.querySelectorAll<HTMLElement>('[data-app-filename-ending]')) {
    await waitFor(async () => {
      const ending = within(name).queryByText(name.dataset.appFilenameEnding!, { exact: true })
      const bounds = name.getBoundingClientRect()
      await expect(name.textContent).toBe(name.title)
      await expect(name).toHaveAttribute('aria-label', name.title)
      if (ending) {
        const tail = ending.getBoundingClientRect()
        await expect(tail.right).toBeLessThanOrEqual(bounds.right + 1)
        await expect(tail.left).toBeGreaterThanOrEqual(bounds.left)
      }
      else {
        await expect(name.firstElementChild!.scrollHeight).toBeLessThanOrEqual(name.firstElementChild!.clientHeight)
      }
      await expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth + 1)
      if (name.title !== name.dataset.appFilenameEnding)
        await expect(name.firstElementChild!.getBoundingClientRect().width).toBeGreaterThan(20)
    })
  }
})
