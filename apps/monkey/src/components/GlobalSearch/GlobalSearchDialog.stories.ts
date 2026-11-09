import type { CDPSession } from '@vitest/browser-playwright'
import { Button, createModalService, ModalHost } from '@115master/ui'
import { createPinia, disposePinia } from 'pinia'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { createApp, h, onBeforeUnmount, onMounted, ref } from 'vue'
import { router } from '@/app/router'
import { useGlobalSearch } from '@/hooks/useGlobalSearch'
import { useTagStore } from '@/store/tagList'
import { userSettings } from '@/utils/userSettings'
import preview from '../../../.storybook/preview'
import GlobalSearchDialog from './GlobalSearchDialog'

const meta = preview.type<{ args: { history: string[] } }>().meta({
  title: 'App/GlobalSearchDialog',
  component: GlobalSearchDialog,
  tags: ['autodocs', 'test'],
  args: { history: ['旅行照片', '会议记录'] },
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        component: 'Ctrl/Cmd+K 唤起全局搜索，Ctrl/Cmd+Shift+K 唤起当前目录搜索（含子目录）；无目录上下文时使用全局范围。命令面板式搜索：@type:video、@tags:标签、@date:2026-10、@ext:mkv、@scope:current，输入后按 Enter 添加筛选。星标请使用侧栏入口；无关键词搜索需包含标签或创建日期。输入 @ 可补全命令；Tab 补全命令与值。#标签名支持多选，Space 或点选切换，Enter 应用草稿。前缀可跟在文件关键词后的空格之后，标签组合为 AND，场景只替换服务与导航边界。',
      },
    },
  },
  render: args => ({
    components: { Button },
    setup() {
      const container = ref<HTMLElement>()
      const pinia = createPinia()
      const tags = useTagStore(pinia)
      tags.tags = [
        { id: 'travel', name: '旅行', color: '', sort: 0 },
        { id: 'selected', name: '精选', color: '', sort: 1 },
      ]
      const modal = createModalService({
        messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '请填写内容' },
        onError: error => console.error(error),
      })
      const app = createApp({ render: () => h(ModalHost, { service: modal }, { default: () => h(GlobalSearchDialog) }) }).use(pinia)
      onMounted(() => app.mount(container.value!))
      const search = useGlobalSearch()
      const submitted = ref('尚未搜索')
      const saved = {
        show: search.show.value,
        word: search.word.value,
        history: search.history.value,
        filters: search.filters.value,
        route: router.currentRoute.value,
        limit: userSettings.value.searchHistoryLimit,
        push: router.push,
      }
      userSettings.value.searchHistoryLimit = Math.max(10, args.history.length)
      search.close()
      search.change('')
      search.history.value = args.history
      router.currentRoute.value = router.resolve('/drive/42') as typeof router.currentRoute.value
      router.push = async (target) => {
        const keyword = typeof target === 'string' ? '' : target.query?.keyword
        submitted.value = `已搜索：${String(keyword ?? '')} ${JSON.stringify(typeof target === 'string' ? target : target.query)}`
      }
      onBeforeUnmount(() => {
        app.unmount()
        disposePinia(pinia)
        router.push = saved.push
        router.currentRoute.value = saved.route
        search.show.value = saved.show
        search.change(saved.word)
        userSettings.value.searchHistoryLimit = saved.limit
        search.history.value = saved.history
        search.filters.value = saved.filters
      })
      return { open: search.open, submitted, container }
    },
    template: `
      <div class="grid gap-4">
        <Button class="justify-self-start" @click="open">打开全局搜索</Button>
        <output aria-label="搜索提交" data-app-global-search-result>{{ submitted }}</output>
        <div ref="container" />
      </div>
    `,
  }),
})

export const Default = meta.story({ name: '命令面板搜索' })

Default.test('shows filter and tag guidance only while the search input is focused', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '打开全局搜索' }))
  const dialog = await body.findByRole('dialog', { name: '全局搜索' })
  await waitFor(() => expect(dialog).toBeVisible())
  const input = within(dialog).getByRole('combobox', { name: '搜索文件' })
  const focusedPlaceholder = '搜索文件，输入 @ 筛选或 # 选择标签'
  await waitFor(() => expect(input).toHaveFocus())
  await expect(input).toHaveAttribute('placeholder', focusedPlaceholder)
  within(dialog).getByRole('button', { name: '清空' }).focus()
  await expect(input).not.toHaveFocus()
  await expect(input).toHaveAttribute('placeholder', '搜索文件')
  await expect(dialog).toBeVisible()
  await userEvent.click(input)
  await expect(input).toHaveAttribute('placeholder', focusedPlaceholder)
  await userEvent.type(input, '旅行')
  await expect(input).toHaveValue('旅行')
  await userEvent.click(within(dialog).getByRole('button', { name: '清除输入' }))
  await expect(input).toHaveFocus()
  await expect(input).toHaveValue('')
  await expect(input).toHaveAttribute('placeholder', focusedPlaceholder)
  await userEvent.type(input, '@')
  await expect(input).toHaveAttribute('placeholder', '输入筛选命令…')
  await userEvent.keyboard('{Escape}')
  await userEvent.type(input, '#')
  await expect(input).toHaveAttribute('placeholder', '搜索标签')
})

Default.test('focuses and clears search while preserving composition before Enter submission', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  const result = canvas.getByRole('status', { name: '搜索提交' })
  await userEvent.click(canvas.getByRole('button', { name: '打开全局搜索' }))
  const dialog = await body.findByRole('dialog', { name: '全局搜索' })
  const input = within(dialog).getByRole('combobox', { name: '搜索文件' })
  await waitFor(() => expect(input).toHaveFocus())
  await waitFor(() => expect(within(dialog).getByRole('option', { name: '旅行照片' })).toBeVisible())
  await userEvent.type(input, '旅行')
  await userEvent.click(within(dialog).getByRole('button', { name: '清除输入' }))
  await expect(input).toHaveValue('')
  await userEvent.click(input)
  input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))
  await expect(dialog).toBeVisible()
  await userEvent.type(input, '报告')
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true }))
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, isComposing: true }))
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, isComposing: true }))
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
  await waitFor(() => expect(within(dialog).getByRole('combobox', { name: '搜索文件' })).toHaveFocus())
  await userEvent.keyboard('{ArrowDown}{Enter}')
  await waitFor(() => expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument())
  await expect(canvas.getByRole('status', { name: '搜索提交' })).toHaveTextContent('已搜索：旅行照片')
})

Default.test('keeps cleared input inactive until a recent search is deliberately selected', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '打开全局搜索' }))
  const dialog = await body.findByRole('dialog', { name: '全局搜索' })
  const input = within(dialog).getByRole('combobox', { name: '搜索文件' })
  await userEvent.type(input, '旅行')
  await userEvent.click(within(dialog).getByRole('button', { name: '清除输入' }))
  await expect(input).toHaveFocus()
  await expect(input).not.toHaveAttribute('aria-activedescendant')
  await userEvent.keyboard('{Enter}')
  await expect(dialog).toBeVisible()
  await expect(canvas.getByRole('status', { name: '搜索提交' })).toHaveTextContent('尚未搜索')
  await userEvent.keyboard('{ArrowDown}{Enter}')
  await waitFor(() => expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument())
  await expect(canvas.getByRole('status', { name: '搜索提交' })).toHaveTextContent('已搜索：旅行照片')
})

Default.test('confirms the tag draft with Enter without changing the highlighted selection', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '打开全局搜索' }))
  const dialog = await body.findByRole('dialog', { name: '全局搜索' })
  const input = within(dialog).getByRole('combobox', { name: '搜索文件' })
  await userEvent.type(input, '报告 #')
  await userEvent.keyboard('  {Enter}')
  await expect(input).toHaveValue('报告')
  await expect(within(dialog).queryByRole('button', { name: /^移除标签/ })).not.toBeInTheDocument()
  await userEvent.type(input, ' #')
  await userEvent.click(within(dialog).getByRole('option', { name: '精选' }))
  await userEvent.type(input, '不存在')
  await expect(within(dialog).queryAllByRole('option')).toHaveLength(0)
  await userEvent.keyboard('{Enter}')
  await expect(input).toHaveValue('报告')
  await expect(within(dialog).getByRole('button', { name: '移除标签：精选' })).toBeVisible()
})

Default.test('returns from filter modes on touch while preserving the keyword and discarding tag drafts', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  try {
    await page.viewport(390, 844)
    await userEvent.click(canvas.getByRole('button', { name: '打开全局搜索' }))
    const dialog = await body.findByRole('dialog', { name: '全局搜索' })
    const input = within(dialog).getByRole('combobox', { name: '搜索文件' })
    await userEvent.type(input, '报告 @')
    const back = within(dialog).getByRole('button', { name: '返回搜索' })
    await waitFor(() => expect(back).toBeVisible())
    await expect(back.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    await expect(within(dialog).getByRole('option', { name: '文件类型' }).getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    await userEvent.click(back)
    await expect(input).toHaveValue('报告')
    await expect(input).toHaveFocus()
    await userEvent.type(input, ' #')
    await userEvent.click(within(dialog).getByRole('option', { name: '旅行' }))
    await userEvent.click(within(dialog).getByRole('button', { name: '返回搜索' }))
    await expect(input).toHaveValue('报告')
    await expect(within(dialog).queryByRole('button', { name: /^移除标签/ })).not.toBeInTheDocument()
    await expect(within(dialog).getByRole('button', { name: '清除输入' }).getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    await expect(within(dialog).getByRole('button', { name: '搜索范围：全部文件' }).getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    await userEvent.click(within(dialog).getByRole('button', { name: '清除输入' }))
    await expect(within(dialog).getByRole('button', { name: '清空' }).getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    await expect(within(dialog).getByRole('button', { name: '删除搜索记录：旅行照片' }).getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    await userEvent.type(input, '#')
    await userEvent.click(within(dialog).getByRole('option', { name: '旅行' }))
    await expect(within(dialog).getByRole('button', { name: '应用标签' }).getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    await userEvent.click(within(dialog).getByRole('button', { name: '应用标签' }))
    await expect(within(dialog).getByRole('button', { name: '移除标签：旅行' }).getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    await userEvent.type(input, '报告')
    await expect(within(dialog).getByRole('button', { name: '搜索' }).getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

Default.test('provides touch actions and targets on a wide touch screen without keyboard hints', async ({ canvasElement }) => {
  const { cdp, page } = await import('vitest/browser')
  const session = cdp() as CDPSession
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const coarse = matchMedia('(pointer: coarse)').matches
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  try {
    await page.viewport(1024, 768)
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: true })
    await waitFor(() => expect(matchMedia('(pointer: coarse)').matches).toBe(true))
    await userEvent.click(canvas.getByRole('button', { name: '打开全局搜索' }))
    const dialog = await body.findByRole('dialog', { name: '全局搜索' })
    const input = within(dialog).getByRole('combobox', { name: '搜索文件' })
    await userEvent.type(input, '报告 @')
    const back = within(dialog).getByRole('button', { name: '返回搜索' })
    await waitFor(() => expect(back).toBeVisible())
    await waitFor(() => expect(back.getBoundingClientRect().height).toBeGreaterThanOrEqual(44))
    await expect(within(dialog).getByRole('option', { name: '文件类型' }).getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    await expect(within(dialog).queryByLabelText('Tab')).not.toBeInTheDocument()
    await expect(within(dialog).queryByLabelText('Escape')).not.toBeInTheDocument()
    await userEvent.click(back)
    await expect(input).toHaveValue('报告')
    await expect(within(dialog).getByRole('button', { name: '清除输入' }).getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    await expect(within(dialog).getByRole('button', { name: '搜索范围：全部文件' }).getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    await userEvent.type(input, ' #')
    await userEvent.click(within(dialog).getByRole('option', { name: '旅行' }))
    await expect(within(dialog).getByRole('button', { name: '应用标签' }).getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    await userEvent.click(within(dialog).getByRole('button', { name: '应用标签' }))
    await expect(within(dialog).getByRole('button', { name: '移除标签：旅行' }).getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    const submit = within(dialog).getByRole('button', { name: '搜索' })
    await expect(submit.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    await userEvent.click(submit)
    await waitFor(() => expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument())
    await expect(canvas.getByRole('status', { name: '搜索提交' })).toHaveTextContent('已搜索：报告')
  }
  finally {
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: coarse })
    await page.viewport(viewport.width, viewport.height)
  }
})

Default.test('clears obsolete validation when a filter is removed and leaves an empty search inactive', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '打开全局搜索' }))
  const dialog = await body.findByRole('dialog', { name: '全局搜索' })
  const input = within(dialog).getByRole('combobox', { name: '搜索文件' })
  await userEvent.type(input, '@type:video')
  await userEvent.keyboard('{Enter}{Enter}')
  await expect(within(dialog).getByRole('alert')).toHaveTextContent('请补充搜索关键词')
  await expect(input).toHaveAttribute('aria-invalid', 'true')
  await userEvent.click(within(dialog).getByRole('button', { name: '移除类型：视频' }))
  await expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
  await expect(input).toHaveAttribute('aria-invalid', 'false')
  await expect(input).not.toHaveAttribute('aria-activedescendant')
  await expect(input).toHaveFocus()
  await userEvent.keyboard('{Enter}')
  await expect(dialog).toBeVisible()
  await expect(canvas.getByRole('status', { name: '搜索提交' })).toHaveTextContent('尚未搜索')
})

Default.test('keeps removed tags out of the draft when applying tag changes', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '打开全局搜索' }))
  const dialog = await body.findByRole('dialog', { name: '全局搜索' })
  const input = within(dialog).getByRole('combobox', { name: '搜索文件' })
  await userEvent.type(input, '报告 #')
  await userEvent.click(within(dialog).getByRole('option', { name: '旅行' }))
  await userEvent.click(within(dialog).getByRole('button', { name: '应用标签' }))
  await userEvent.type(input, ' #')
  await expect(within(dialog).getByRole('option', { name: '旅行' })).toHaveAttribute('aria-selected', 'true')
  await userEvent.click(within(dialog).getByRole('button', { name: '移除标签：旅行' }))
  await expect(within(dialog).getByRole('option', { name: '旅行' })).toHaveAttribute('aria-selected', 'false')
  await userEvent.click(within(dialog).getByRole('button', { name: '应用标签' }))
  await expect(within(dialog).queryByRole('button', { name: /^移除标签/ })).not.toBeInTheDocument()
})

Default.test('describes an applied command value independently from the active suggestion', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '打开全局搜索' }))
  const dialog = await body.findByRole('dialog', { name: '全局搜索' })
  const input = within(dialog).getByRole('combobox', { name: '搜索文件' })
  await userEvent.type(input, '报告 @type:video')
  await userEvent.keyboard('{Enter}')
  await userEvent.type(input, ' @type:')
  const applied = within(dialog).getByRole('option', { name: '视频' })
  await expect(applied).toHaveAccessibleDescription('已应用')
  await expect(applied).toHaveAttribute('aria-selected', 'false')
  await expect(within(dialog).getByRole('option', { name: '全部' })).toHaveAttribute('aria-selected', 'true')
  await expect(within(dialog).getByRole('option', { name: '全部' })).not.toHaveAccessibleDescription('已应用')
})

Default.test('collapses cleared history and restores input focus until there is a search action', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  const result = canvas.getByRole('status', { name: '搜索提交' })
  await userEvent.click(canvas.getByRole('button', { name: '打开全局搜索' }))
  const dialog = await body.findByRole('dialog', { name: '全局搜索' })
  const input = within(dialog).getByRole('combobox', { name: '搜索文件' })
  await waitFor(() => expect(dialog).toBeVisible())
  await userEvent.click(within(dialog).getByRole('button', { name: '清空' }))
  await expect(input).toHaveAttribute('aria-expanded', 'false')
  await expect(input).toHaveFocus()
  await expect(within(dialog).queryByRole('listbox')).not.toBeInTheDocument()
  await expect(within(dialog).queryByText('输入文件名开始搜索，或添加筛选')).not.toBeInTheDocument()
  await expect(within(dialog).queryByText('选择', { exact: true })).not.toBeInTheDocument()
  await expect(within(dialog).queryByLabelText('Enter')).not.toBeInTheDocument()
  await userEvent.click(within(dialog).getByRole('button', { name: '搜索' }))
  await expect(dialog).toBeVisible()
  await expect(result).toHaveTextContent('尚未搜索')
  await userEvent.click(input)
  await userEvent.keyboard('{Enter}')
  await expect(dialog).toBeVisible()
  await expect(result).toHaveTextContent('尚未搜索')
  await userEvent.type(input, '@')
  await expect(input).toHaveAttribute('aria-expanded', 'true')
  await expect(within(dialog).getByRole('option', { name: '文件类型' })).toBeVisible()
  await userEvent.keyboard('{Escape}')
  await expect(input).toHaveAttribute('aria-expanded', 'false')
  await userEvent.type(input, '报告')
  await expect(within(dialog).queryByLabelText('Enter')).not.toBeInTheDocument()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument())
  await expect(result).toHaveTextContent('已搜索：报告')
})

Default.test('adds filters through @ and returns to the keyword with Escape', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '打开全局搜索' }))
  const dialog = await body.findByRole('dialog', { name: '全局搜索' })
  const input = within(dialog).getByRole('combobox', { name: '搜索文件' })
  await userEvent.type(input, '旅行')
  await expect(within(dialog).queryByRole('button', { name: '添加筛选' })).not.toBeInTheDocument()
  await userEvent.type(input, ' @type:')
  await userEvent.type(input, '视频')
  await userEvent.keyboard('{Enter}')
  await expect(input).toHaveValue('旅行')
  await expect(within(dialog).getByRole('button', { name: '移除类型：视频' })).toBeVisible()
  await userEvent.type(input, ' @')
  await userEvent.keyboard('{Escape}')
  await expect(input).toHaveValue('旅行')
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument())
  await expect(canvas.getByRole('status', { name: '搜索提交' })).toHaveTextContent('已搜索：旅行')
  await expect(canvas.getByRole('status', { name: '搜索提交' })).toHaveTextContent('"type":"4"')
})

Default.test('combines tags with Space and validates a custom date before submitting', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '打开全局搜索' }))
  const dialog = await body.findByRole('dialog', { name: '全局搜索' })
  const input = within(dialog).getByRole('combobox', { name: '搜索文件' })
  await userEvent.type(input, '#')
  await userEvent.keyboard(' {ArrowDown} {Enter}')
  await expect(input).toHaveValue('')
  await waitFor(() => expect(within(dialog).getByRole('button', { name: '移除标签：旅行、精选' })).toBeVisible())
  await userEvent.type(input, '@date:')
  await userEvent.type(input, '2026-02-31')
  await userEvent.keyboard('{Enter}')
  await expect(within(dialog).getByRole('alert')).toHaveTextContent('请输入有效的日期')
  await expect(input).toHaveAttribute('aria-invalid', 'true')
  await userEvent.clear(input)
  await expect(input).toHaveValue('@')
  await userEvent.type(input, 'date:2024-02-29')
  await userEvent.keyboard('{Enter}')
  await expect(within(dialog).getByRole('button', { name: '移除创建日期：2024-02-29' })).toBeVisible()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument())
  const result = canvas.getByRole('status', { name: '搜索提交' })
  await expect(result).toHaveTextContent('"tags":"selected,travel"')
  await expect(result).toHaveTextContent('"date":"2024-02-29"')
})

Default.test('filters concrete choices with @keyword even after selecting a different type', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '打开全局搜索' }))
  const dialog = await body.findByRole('dialog', { name: '全局搜索' })
  const input = within(dialog).getByRole('combobox', { name: '搜索文件' })
  await userEvent.type(input, '旅行 @视频')
  await expect(within(dialog).getAllByRole('option')).toHaveLength(1)
  await waitFor(() => expect(within(dialog).getByRole('option', { name: '视频' })).toBeVisible())
  await userEvent.keyboard('{Enter}')
  await expect(input).toHaveValue('旅行')
  await userEvent.type(input, ' @压缩包')
  await expect(within(dialog).getAllByRole('option')).toHaveLength(1)
  await userEvent.keyboard('{Enter}')
  await expect(within(dialog).getByRole('button', { name: '移除类型：压缩包' })).toBeVisible()
  await userEvent.type(input, ' @mkv')
  await expect(within(dialog).getByRole('option', { name: '.mkv' })).toBeVisible()
  await userEvent.keyboard('{Enter}')
  await expect(input).toHaveValue('旅行')
  await expect(within(dialog).getByRole('button', { name: '移除扩展名：.mkv' })).toBeVisible()
  await userEvent.type(input, ' @不存在的条件')
  await expect(within(dialog).queryAllByRole('option')).toHaveLength(0)
  await userEvent.keyboard('{Enter}{Escape}')
  await expect(input).toHaveValue('旅行')
})

Default.test('adds matching #tags while preserving the keyword and cancels back to search', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '打开全局搜索' }))
  const dialog = await body.findByRole('dialog', { name: '全局搜索' })
  const input = within(dialog).getByRole('combobox', { name: '搜索文件' })
  await userEvent.type(input, '报告 #精')
  await expect(input).toHaveValue('#精')
  await expect(within(dialog).getAllByRole('option')).toHaveLength(1)
  await waitFor(() => expect(within(dialog).getByRole('option', { name: '精选' })).toBeVisible())
  await userEvent.keyboard(' {Enter}')
  await expect(input).toHaveValue('报告')
  await expect(within(dialog).getByRole('button', { name: '移除标签：精选' })).toBeVisible()
  await userEvent.type(input, ' #旅行')
  await userEvent.keyboard(' {Escape}')
  await expect(input).toHaveValue('报告')
  await expect(within(dialog).getByRole('button', { name: '移除标签：精选' })).toBeVisible()
  await expect(within(dialog).queryByRole('button', { name: '关闭搜索' })).not.toBeInTheDocument()
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument())
})

Default.test('supports Ctrl+K and Cmd+K and discards unconfirmed tag changes on Escape', async ({ canvasElement }) => {
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.keyboard('{Control>}k{/Control}')
  const dialog = await body.findByRole('dialog', { name: '全局搜索' })
  const input = within(dialog).getByRole('combobox', { name: '搜索文件' })
  await userEvent.type(input, '#')
  await userEvent.keyboard(' {Escape}')
  await expect(input).toHaveValue('')
  await expect(within(dialog).queryByRole('button', { name: /^移除标签/ })).not.toBeInTheDocument()
  await userEvent.keyboard('{Meta>}k{/Meta}')
  await waitFor(() => expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument())
})

Default.test('opens directory and global search with separate keyboard shortcuts', async ({ canvasElement }) => {
  const body = within(canvasElement.ownerDocument.body)
  for (const modifier of ['Control', 'Meta']) {
    await userEvent.keyboard(`{${modifier}>}{Shift>}k{/Shift}{/${modifier}}`)
    const local = await body.findByRole('dialog', { name: '全局搜索' })
    await waitFor(() => expect(within(local).getByRole('button', { name: '搜索范围：当前目录' })).toBeVisible())
    await userEvent.click(within(local).getByRole('button', { name: '搜索范围：当前目录' }))
    await userEvent.click(await within(local).findByRole('option', { name: '全部文件' }))
    await expect(within(local).getByRole('button', { name: '搜索范围：全部文件' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument())
    await userEvent.keyboard(`{${modifier}>}k{/${modifier}}`)
    const global = await body.findByRole('dialog', { name: '全局搜索' })
    await waitFor(() => expect(within(global).getByRole('combobox', { name: '搜索文件' })).toHaveFocus())
    await waitFor(() => expect(within(global).getByRole('button', { name: '搜索范围：全部文件' })).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument())
  }
})

Default.test('completes @commands and applies typed values while preserving the keyword', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '打开全局搜索' }))
  const dialog = await body.findByRole('dialog', { name: '全局搜索' })
  const input = within(dialog).getByRole('combobox', { name: '搜索文件' })
  await userEvent.type(input, '旅行 @')
  await waitFor(() => expect(within(dialog).getByRole('option', { name: '标签' })).toBeVisible())
  await expect(within(dialog).queryByRole('option', { name: '@stars' })).not.toBeInTheDocument()
  await expect(within(dialog).queryByRole('button', { name: '返回上一级' })).not.toBeInTheDocument()
  await expect(within(dialog).queryByText('添加筛选', { exact: true })).not.toBeInTheDocument()
  await userEvent.type(input, 'ty')
  await expect(within(dialog).getAllByRole('option')).toHaveLength(1)
  await waitFor(() => expect(within(dialog).getByRole('option', { name: '文件类型' })).toBeVisible())
  await userEvent.keyboard('{Tab}')
  await expect(input).toHaveValue('@type:')
  await userEvent.type(input, 'vi')
  await userEvent.keyboard('{Tab}')
  await expect(input).toHaveValue('@type:video')
  await expect(within(dialog).queryByRole('button', { name: '移除类型：视频' })).not.toBeInTheDocument()
  await expect(within(dialog).getByRole('option', { name: '视频' })).toBeVisible()
  await userEvent.keyboard('{Enter}')
  await expect(input).toHaveValue('旅行')
  await expect(within(dialog).getByRole('button', { name: '移除类型：视频' })).toBeVisible()
  for (const [command, chip] of [
    ['@tags:精选', '移除标签：精选'],
    ['@tags:旅行', '移除标签：精选、旅行'],
    ['@ext:mkv', '移除扩展名：.mkv'],
    ['@date:2024-02-29', '移除创建日期：2024-02-29'],

  ]) {
    await userEvent.type(input, ` ${command}`)
    await userEvent.keyboard('{Enter}')
    await expect(input).toHaveValue('旅行')
    await expect(within(dialog).getByRole('button', { name: chip })).toBeVisible()
  }
  await userEvent.type(input, ' @scope:current')
  await userEvent.keyboard('{Enter}')
  await expect(within(dialog).getByRole('button', { name: '搜索范围：当前目录' })).toBeVisible()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument())
  const result = canvas.getByRole('status', { name: '搜索提交' })
  await expect(result).toHaveTextContent('已搜索：旅行')
  await expect(result).toHaveTextContent('"type":"4"')
  await expect(result).toHaveTextContent('"tags":"selected,travel"')
  await expect(result).toHaveTextContent('"suffix":"mkv"')
  await expect(result).toHaveTextContent('"date":"2024-02-29"')
})

Default.test('keeps invalid commands editable and distinguishes literal @ text from commands', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '打开全局搜索' }))
  const dialog = await body.findByRole('dialog', { name: '全局搜索' })
  const input = within(dialog).getByRole('combobox', { name: '搜索文件' })
  await userEvent.type(input, 'name@example.com >视频')
  await expect(input).toHaveValue('name@example.com >视频')
  await expect(within(dialog).queryAllByRole('option')).toHaveLength(0)
  await userEvent.type(input, ' @type:unknown')
  await expect(within(dialog).queryAllByRole('option')).toHaveLength(0)
  await userEvent.keyboard('{Enter}')
  await expect(input).toHaveValue('@type:unknown')
  await expect(canvas.getByRole('status', { name: '搜索提交' })).toHaveTextContent('尚未搜索')
  await userEvent.keyboard('{Escape}')
  await expect(input).toHaveValue('name@example.com >视频')
  await userEvent.type(input, ' @date:2026-02-31')
  await userEvent.keyboard('{Enter}')
  await expect(within(dialog).getByRole('alert')).toHaveTextContent('请输入有效的日期')
  await userEvent.keyboard('{Escape}')
  await expect(input).toHaveValue('name@example.com >视频')
  await userEvent.type(input, ' @tags:不存在')
  await expect(within(dialog).queryAllByRole('option')).toHaveLength(0)
  await userEvent.keyboard('{Escape}')
  for (const command of ['@star', '@stars', '@starts', '@stars:false']) {
    await userEvent.type(input, ` ${command}`)
    await expect(within(dialog).queryAllByRole('option')).toHaveLength(0)
    await userEvent.keyboard('{Enter}')
    await expect(input).toHaveValue(command)
    await expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
    await expect(within(dialog).queryByRole('button', { name: '移除星标：仅星标' })).not.toBeInTheDocument()
    await expect(canvas.getByRole('status', { name: '搜索提交' })).toHaveTextContent('尚未搜索')
    await userEvent.keyboard('{Escape}')
  }
})

Default.test('deletes history inline and with Shift+Delete without submitting or consuming text deletion', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '打开全局搜索' }))
  const dialog = await body.findByRole('dialog', { name: '全局搜索' })
  const input = within(dialog).getByRole('combobox', { name: '搜索文件' })
  await userEvent.hover(within(dialog).getByRole('option', { name: '旅行照片' }))
  await userEvent.click(within(dialog).getByRole('button', { name: '删除搜索记录：旅行照片' }))
  await expect(within(dialog).queryByRole('option', { name: '旅行照片' })).not.toBeInTheDocument()
  await expect(input).toHaveFocus()
  await expect(canvas.getByRole('status', { name: '搜索提交' })).toHaveTextContent('尚未搜索')
  await expect(within(dialog).queryByRole('button', { name: '删除此记录' })).not.toBeInTheDocument()
  await userEvent.type(input, '会议')
  await userEvent.keyboard('{ArrowDown}{Home}{Delete}')
  await expect(input).toHaveValue('议')
  await expect(within(dialog).getByRole('option', { name: '会议记录' })).toBeVisible()
  await userEvent.keyboard('{ArrowDown}{Shift>}{Delete}{/Shift}')
  await expect(within(dialog).queryByRole('option', { name: '会议记录' })).not.toBeInTheDocument()
  await expect(input).toHaveValue('议')
  await expect(dialog).toBeVisible()
})

Default.test('submits a keyword directly when no history suggestions match', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '打开全局搜索' }))
  const dialog = await body.findByRole('dialog', { name: '全局搜索' })
  const input = within(dialog).getByRole('combobox', { name: '搜索文件' })
  await userEvent.type(input, '123')
  await expect(within(dialog).queryAllByRole('option')).toHaveLength(0)
  await expect(input).toHaveAttribute('aria-expanded', 'false')
  await expect(within(dialog).queryByText('选择', { exact: true })).not.toBeInTheDocument()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(body.queryByRole('dialog', { name: '全局搜索' })).not.toBeInTheDocument())
  await expect(canvas.getByRole('status', { name: '搜索提交' })).toHaveTextContent('已搜索：123')
})

export const LongHistory = Default.extend({
  name: '较多搜索历史',
  args: { history: Array.from({ length: 60 }, (_, index) => `搜索记录 ${index + 1}`) },
})

LongHistory.test('scrolls only the candidate list while keeping the input and actions fixed', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const body = within(canvasElement.ownerDocument.body)
  try {
    for (const size of [{ width: 1024, height: 480 }, { width: 1024, height: 240 }, { width: 390, height: 600 }]) {
      await page.viewport(size.width, size.height)
      await userEvent.click(within(canvasElement).getByRole('button', { name: '打开全局搜索' }))
      const dialog = await body.findByRole('dialog', { name: '全局搜索' })
      const canvas = within(dialog)
      const input = canvas.getByRole('combobox', { name: '搜索文件' })
      const clear = canvas.getByRole('button', { name: '清空' })
      const scope = canvas.getByRole('button', { name: '搜索范围：全部文件' })
      const listbox = canvas.getByRole('listbox', { name: '搜索候选项' })
      await waitFor(() => expect(dialog.getAnimations({ subtree: true }).some(animation => animation.playState === 'running')).toBe(false))
      const fixed = [input, clear, scope].map(element => element.getBoundingClientRect().top)
      const last = canvas.getByRole('option', { name: /^搜索记录 60$/ })
      last.scrollIntoView({ block: 'nearest' })
      scope.focus()
      await waitFor(() => {
        const box = last.getBoundingClientRect()
        expect(last.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))).toBe(true)
        for (const [index, element] of [input, clear, scope].entries())
          expect(element.getBoundingClientRect().top).toBeCloseTo(fixed[index], 1)
      })
      // Scrolling a candidate must leave every surrounding surface at its original offset.
      for (let parent = listbox.parentElement?.parentElement; parent && parent !== dialog; parent = parent.parentElement)
        expect(parent.scrollTop).toBe(0)
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(body.queryByRole('dialog')).not.toBeInTheDocument())
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})
