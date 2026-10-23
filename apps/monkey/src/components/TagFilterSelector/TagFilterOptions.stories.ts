import { createPinia, disposePinia } from 'pinia'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { createApp, h, onBeforeUnmount, onMounted, ref } from 'vue'
import { useTagStore } from '@/store/tagList'
import preview from '../../../.storybook/preview'
import TagFilterOptions from './TagFilterOptions'

const meta = preview.meta({
  title: 'App/TagFilterOptions',
  component: TagFilterOptions,
  tags: ['autodocs', 'test'],
  parameters: { controls: { disable: true } },
})

export const Overflow = meta.story({
  name: '沉浸式长列表',
  render: () => ({
    setup() {
      const container = ref<HTMLElement>()
      const selected = ref('尚未应用')
      const pinia = createPinia()
      useTagStore(pinia).tags = Array.from({ length: 20 }, (_, index) => ({
        id: String(index + 1),
        name: `标签 ${index + 1}`,
        color: '#2670FC',
        sort: index,
      }))
      const app = createApp({
        render: () => h(TagFilterOptions, {
          value: [],
          onApply: ids => selected.value = ids.join(','),
          onCancel: () => selected.value = '已取消',
        }),
      }).use(pinia)
      onMounted(() => app.mount(container.value!))
      onBeforeUnmount(() => {
        app.unmount()
        disposePinia(pinia)
      })
      return { container, selected }
    },
    template: `
      <main aria-label="Tag filter overflow" class="mx-auto max-w-96">
        <div ref="container" class="ui-surface-floating overflow-hidden rounded-2xl sm:rounded-xl" />
        <output class="sr-only" aria-live="polite">{{ selected }}</output>
      </main>
    `,
  }),
})

Overflow.test('keeps full width overlays and reaches both list ends', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const panel = await canvas.findByRole('region', { name: '标签' })
  const list = canvas.getByRole('list')
  const scroll = list.parentElement!
  const header = canvas.getByRole('textbox', { name: '搜索标签' }).parentElement!.parentElement!
  const apply = canvas.getByRole('button', { name: '应用筛选' })
  const footer = apply.parentElement!.parentElement!

  await waitFor(() => {
    expect(scroll.scrollHeight).toBeGreaterThan(scroll.clientHeight)
    expect(header.getBoundingClientRect().right).toBeCloseTo(panel.getBoundingClientRect().right, 0)
    expect(footer.getBoundingClientRect().right).toBeCloseTo(panel.getBoundingClientRect().right, 0)
    const track = getComputedStyle(scroll, '::-webkit-scrollbar-track')
    expect(scroll.getBoundingClientRect().top + Number.parseFloat(track.marginTop)).toBeGreaterThanOrEqual(header.getBoundingClientRect().bottom)
    expect(scroll.getBoundingClientRect().bottom - Number.parseFloat(track.marginBottom)).toBeLessThanOrEqual(footer.getBoundingClientRect().top)
  })
  const first = canvas.getByRole('checkbox', { name: '标签 1' })
  const last = canvas.getByRole('checkbox', { name: '标签 20' })
  await expect(first.getBoundingClientRect().top).toBeGreaterThanOrEqual(header.getBoundingClientRect().bottom)
  scroll.scrollTop = scroll.scrollHeight
  await waitFor(() => expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(footer.getBoundingClientRect().top))
  await userEvent.click(last)
  await userEvent.click(apply)
  await expect(canvas.getByRole('status')).toHaveTextContent('20')
  await userEvent.type(canvas.getByRole('textbox', { name: '搜索标签' }), '标签 20')
  await waitFor(() => {
    expect(scroll.scrollHeight).toBe(scroll.clientHeight)
    expect(last.getBoundingClientRect().top).toBeGreaterThanOrEqual(header.getBoundingClientRect().bottom)
    expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(footer.getBoundingClientRect().top)
  })
})
