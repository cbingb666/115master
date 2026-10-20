import { Button } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { nextTick, onBeforeUnmount, ref } from 'vue'
import { router } from '@/app/router'
import { useGlobalSearch } from '@/hooks/useGlobalSearch'
import preview from '../../../.storybook/preview'
import GlobalSearchDialog from './GlobalSearchDialog'

const meta = preview.meta({
  title: 'App/GlobalSearchDialog',
  component: GlobalSearchDialog,
  tags: ['autodocs', 'test'],
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        component: '全局搜索弹窗使用嵌入式搜索输入，保留最近搜索、输入法与键盘提交；场景只替换导航边界，不请求真实文件列表。',
      },
    },
  },
  render: () => ({
    components: { Button, GlobalSearchDialog },
    setup() {
      const search = useGlobalSearch()
      const submitted = ref('尚未搜索')
      const key = '115Master_search_history'
      const saved = {
        show: search.show.value,
        word: search.word.value,
        history: search.history.value,
        idx: search.idx.value,
        storage: localStorage.getItem(key),
        push: router.push,
      }
      search.close()
      search.change('')
      search.history.value = ['旅行照片', '会议记录']
      router.push = async (target) => {
        const keyword = typeof target === 'string' ? '' : target.query?.keyword
        submitted.value = `已搜索：${String(keyword ?? '')}`
      }
      onBeforeUnmount(() => {
        router.push = saved.push
        search.show.value = saved.show
        search.change(saved.word)
        search.history.value = saved.history
        void nextTick(() => {
          if (search.history.value !== saved.history || search.word.value !== saved.word)
            return
          search.idx.value = saved.idx
          if (saved.storage === null) {
            localStorage.removeItem(key)
            return
          }
          localStorage.setItem(key, saved.storage)
        })
      })
      return { open: search.open, submitted }
    },
    template: `
      <div class="grid gap-4">
        <Button class="justify-self-start" @click="open">打开全局搜索</Button>
        <output aria-label="搜索提交" data-app-global-search-result>{{ submitted }}</output>
        <GlobalSearchDialog />
      </div>
    `,
  }),
})

export const Default = meta.story({ name: '嵌入式搜索' })

Default.test('focuses and clears search while preserving composition before Enter submission', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  const result = canvas.getByRole('status', { name: '搜索提交' })
  await userEvent.click(canvas.getByRole('button', { name: '打开全局搜索' }))
  const dialog = await body.findByRole('dialog', { name: '全局搜索' })
  const input = within(dialog).getByRole('textbox', { name: '搜索文件' })
  await waitFor(() => expect(input).toHaveFocus())
  await waitFor(() => expect(within(dialog).getByRole('button', { name: '旅行照片' })).toBeVisible())
  await userEvent.type(input, '旅行')
  await userEvent.click(within(dialog).getByRole('button', { name: '清除' }))
  await expect(input).toHaveValue('')
  await userEvent.click(input)
  input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
  await userEvent.type(input, '报告')
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true }))
  await expect(dialog).toBeVisible()
  await expect(result).toHaveTextContent('尚未搜索')
  input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '报告' }))
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument())
  await expect(result).toHaveTextContent('已搜索：报告')
})

Default.test('selects recent searches with the keyboard', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '打开全局搜索' }))
  const dialog = await body.findByRole('dialog', { name: '全局搜索' })
  await waitFor(() => expect(within(dialog).getByRole('textbox', { name: '搜索文件' })).toHaveFocus())
  await userEvent.keyboard('{ArrowDown}{Enter}')
  await waitFor(() => expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument())
  await expect(canvas.getByRole('status', { name: '搜索提交' })).toHaveTextContent('已搜索：旅行照片')
})
