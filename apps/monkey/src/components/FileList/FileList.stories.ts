import type { Share } from '@115master/drive115'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { nextTick, ref } from 'vue'
import preview from '../../../.storybook/preview'
import FileList from './FileList'

const items = Array.from({ length: 80 }, (_, index) => ({ fc: 1, fid: String(index), n: `文件 ${index + 1}` } as Share.Entity.FilesItem))

const meta = preview.meta({
  title: 'App/FileList',
  component: FileList,
  tags: ['autodocs', 'test'],
  args: { items },
  parameters: {
    docs: { description: { component: '文件列表的虚拟视口；可使用独立滚动容器保留历史页面，返回时保留条目与滚动位置，不自动加载更多。' } },
  },
  render: args => ({
    components: { FileList },
    setup() {
      const scroll = ref<HTMLElement>()
      return { args, scroll, getScrollElement: () => scroll.value }
    },
    template: `
      <section ref="scroll" aria-label="文件浏览" class="h-96 overflow-auto">
        <FileList v-bind="args" :get-scroll-element="getScrollElement">
          <template #item="{ item }"><article role="listitem" :aria-label="item.n" class="flex h-16 items-center px-4">{{ item.n }}</article></template>
        </FileList>
      </section>
    `,
  }),
})

export const Default = meta.story({})

export const Retained = meta.story({
  name: '保留历史页面',
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { FileList },
    setup() {
      const scroll = ref<HTMLElement>()
      const active = ref(true)
      const more = ref(false)
      const loaded = ref(0)
      return {
        items,
        scroll,
        active,
        more,
        loaded,
        getScrollElement: () => scroll.value,
        load: () => {
          loaded.value += 1
          more.value = false
        },
      }
    },
    template: `
      <div class="space-y-4">
        <div class="flex flex-wrap items-center gap-3">
          <button type="button" class="btn" @click="active = !active">{{ active ? '离开列表' : '返回列表' }}</button>
          <button type="button" class="btn" @click="more = true">接收后台分页状态</button>
          <output aria-label="加载次数">已加载 {{ loaded }} 次</output>
          <output aria-label="分页状态">{{ more ? '仍有下一页' : '已到末页' }}</output>
        </div>
        <section ref="scroll" aria-label="历史文件浏览" class="h-96 overflow-auto" :class="{ invisible: !active }" :inert="!active">
          <FileList :items="items" :active="active" :get-scroll-element="getScrollElement" infinite :has-more="more" :on-load-more="load">
            <template #item="{ item }"><article role="listitem" :aria-label="item.n" class="flex h-16 items-center px-4">{{ item.n }}</article></template>
          </FileList>
        </section>
      </div>
    `,
  }),
})

Retained.test('returns to the same rows and scroll position without loading another page', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const scroll = canvas.getByRole('region', { name: '历史文件浏览' })
  await waitFor(() => expect(canvas.getByRole('listitem', { name: '文件 1' })).toBeVisible())
  scroll.scrollTop = scroll.scrollHeight
  scroll.dispatchEvent(new Event('scroll'))
  await waitFor(() => expect(canvas.getByRole('listitem', { name: '文件 80' })).toBeVisible())
  await expect(scroll.scrollTop).toBeGreaterThan(32)
  const item = canvas.getByRole('listitem', { name: '文件 80' })
  const offset = scroll.scrollTop

  await userEvent.click(canvas.getByRole('button', { name: '离开列表' }))
  await userEvent.click(canvas.getByRole('button', { name: '接收后台分页状态' }))
  await expect(canvas.getByLabelText('分页状态')).toHaveTextContent('仍有下一页')
  await nextTick()
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  await expect(canvas.getByLabelText('加载次数')).toHaveTextContent('已加载 0 次')

  await userEvent.click(canvas.getByRole('button', { name: '返回列表' }))
  scroll.dispatchEvent(new Event('scroll'))
  await nextTick()
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  await expect(canvas.getByRole('listitem', { name: '文件 80' })).toBe(item)
  await expect(scroll.scrollTop).toBe(offset)
  await expect(canvas.getByLabelText('加载次数')).toHaveTextContent('已加载 0 次')

  scroll.scrollTop = offset - 32
  await expect(scroll.scrollTop).toBe(offset - 32)
  await expect(scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight).toBeLessThan(480)
  scroll.dispatchEvent(new Event('scroll'))
  await waitFor(() => expect(canvas.getByLabelText('加载次数')).toHaveTextContent('已加载 1 次'))
})
