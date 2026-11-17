import type { OfflineCategory, OfflineMutation, OfflinePage, OfflineRead, OfflineTask } from './useOfflineTasks'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { defineComponent, h, shallowRef, toRaw, watch } from 'vue'
import preview from '../../../.storybook/preview'
import OfflineTaskPanel from './OfflineTaskPanel'

function task(input: Pick<OfflineTask, 'hash' | 'name' | 'status' | 'move'> & Partial<OfflineTask>): OfflineTask {
  return {
    displayStatus: null,
    statusText: null,
    displayPercent: null,
    directoryId: '42',
    size: 1073741824,
    percent: 38,
    rate: 2097152,
    sourceUrl: `magnet:?xt=urn:btih:${input.hash}`,
    addTime: 1700000000,
    updateTime: 1700000100,
    peers: 5,
    leftTime: -1,
    ...input,
  }
}

const active = task({ hash: 'sample-active', name: '山野四季.mp4', status: 1, move: 0 })
const finding = task({ hash: 'sample-finding', name: '开源素材.zip', status: 4, move: 0, percent: 0, rate: 0, peers: 0 })
const activeSecond = task({ hash: 'sample-active-two', name: '第二页进行中任务.zip', status: 1, move: 0 })
const complete = task({ hash: 'sample-complete', name: '海岸线素材.zip', status: 2, move: 1, percent: 100, rate: 0 })
const partial = task({ hash: 'sample-partial', name: '城市速写.zip', status: 2, move: 2, percent: 100, rate: 0 })
const completeSecond = task({ hash: 'sample-page-two', name: '第二页已保存文件.zip', status: 2, move: 1, percent: 100, rate: 0 })
const failed = task({ hash: 'sample-failed', name: '环境音.flac', status: -1, move: 0, percent: 17, rate: 0 })
const displayFailure = task({ hash: 'display-failure', name: '展示状态失败示例', status: 2, move: -1, displayStatus: 'failed', statusText: '示例失败说明', percent: 100, displayPercent: 99 })
const forbidden = task({ hash: 'display-forbidden', name: '展示状态受限示例', status: -1, move: 0, displayStatus: 'forbidden', statusText: '示例受限说明', percent: 100, displayPercent: 99 })
const unknown = task({ hash: 'sample-unknown', name: '待确认任务.zip', status: 9, move: 8, percent: null, rate: null })
const unknownTransfer = task({ hash: 'sample-transfer-unknown', name: '转存待确认.zip', status: 2, move: 9, percent: 100, rate: 0 })

const activePage: OfflinePage = { category: 'active', page: 1, pageCount: 2, count: 3, tasks: [active, finding] }
const failedPage: OfflinePage = { category: 'failed', page: 1, pageCount: 1, count: 3, tasks: [failed, displayFailure, forbidden] }
const categoryIds: OfflineCategory[] = ['active', 'completed', 'failed', 'all']
const labels: Record<OfflineCategory, string> = { active: '进行中', completed: '已完成', failed: '已失败', all: '全部' }

function catalog(): Record<OfflineCategory, OfflinePage[]> {
  const responses: Record<OfflineCategory, OfflinePage[]> = {
    active: [activePage, { category: 'active', page: 2, pageCount: 2, count: 3, tasks: [activeSecond] }],
    completed: [
      { category: 'completed', page: 1, pageCount: 2, count: 3, tasks: [complete, partial] },
      { category: 'completed', page: 2, pageCount: 2, count: 3, tasks: [completeSecond] },
    ],
    failed: [failedPage],
    all: [
      { category: 'all', page: 1, pageCount: 2, count: 11, tasks: [active, finding, failed, displayFailure, forbidden, unknown] },
      { category: 'all', page: 2, pageCount: 2, count: 11, tasks: [activeSecond, complete, partial, completeSecond, unknownTransfer] },
    ],
  }
  return structuredClone(responses)
}

type PanelProps = InstanceType<typeof OfflineTaskPanel>['$props']

function fixture(args: PanelProps, report = false) {
  return defineComponent({
    setup() {
      const responses = catalog()
      const category = shallowRef(args.category)
      const read = shallowRef<OfflineRead>(args.read)
      const outcome = shallowRef('尚未操作')

      function install(state: OfflineRead) {
        const snapshot = state.kind === 'ready' ? state.page : state.kind === 'idle' ? null : state.previous
        if (snapshot) {
          const pages = responses[snapshot.category]
          responses[snapshot.category] = [...pages.filter(item => item.page !== snapshot.page), structuredClone(toRaw(snapshot))].sort((a, b) => a.page - b.page)
        }
      }
      install(args.read)
      watch(() => args.read, (state) => {
        install(state)
        read.value = state
      })
      watch(() => args.category, (value) => {
        category.value = value
        read.value = { kind: 'ready', page: structuredClone(responses[value][0]) }
      })

      function accept(value: OfflineCategory, number: number) {
        const response = responses[value].find(item => item.page === number)
        if (!response)
          throw new Error('Story 未提供此分类页')
        category.value = value
        read.value = { kind: 'ready', page: structuredClone(response) }
      }

      async function choose(value: OfflineCategory) {
        await args.onCategory(value)
        accept(value, 1)
        outcome.value = `已加载${labels[value]}第 1 页`
      }

      async function goToPage(number: number) {
        await args.onPage(number)
        accept(category.value, number)
        outcome.value = `已加载${labels[category.value]}第 ${number} 页`
      }

      async function remove(snapshot: OfflinePage, hashes: readonly string[]) {
        if (!await args.onRemove(snapshot, hashes))
          return false
        for (const value of categoryIds) {
          const removed = responses[value].flatMap(item => item.tasks).filter(item => hashes.includes(item.hash)).length
          responses[value] = responses[value].map(item => ({
            ...item,
            count: item.count === null ? null : item.count - removed,
            tasks: item.tasks.filter(task => !hashes.includes(task.hash)),
          }))
        }
        accept(category.value, snapshot.page)
        outcome.value = `已移除 ${hashes.length} 条任务，其他分页未改变`
        return true
      }

      return () => h('div', { class: 'mx-auto flex h-[44rem] max-h-[calc(100dvh-4rem)] min-h-0 w-full max-w-lg flex-col' }, [
        h(OfflineTaskPanel, {
          ...args,
          category: category.value,
          read: read.value,
          onCategory: choose,
          onPage: goToPage,
          onRemove: remove,
        }),
        report && h('output', { 'aria-label': '任务操作结果', 'class': 'ui-text-muted mt-3 block text-xs' }, outcome.value),
      ])
    },
  })
}

const defaults = {
  category: 'active' satisfies OfflineCategory,
  read: { kind: 'ready', page: activePage } satisfies OfflineRead,
  mutation: { kind: 'idle' } satisfies OfflineMutation,
  busy: false,
  notice: '',
  onRefresh: fn(async () => {}),
  onCreate: fn(),
  onClose: fn(),
  onCategory: fn(async (_category: OfflineCategory) => {}),
  onPage: fn(async (_page: number) => {}),
  onRemove: fn(async (_snapshot: OfflinePage, _hashes: readonly string[]) => true),
} satisfies PanelProps

const meta = preview.meta({
  title: 'App/OfflineTaskPanel',
  component: OfflineTaskPanel,
  tags: ['autodocs', 'test'],
  parameters: {
    docs: { description: { component: '离线任务中心。分类通过服务端查询，各自分页并显示当前分类的总数；批量移除仅作用于当前分类当前页并保留网盘文件。' } },
  },
  args: defaults,
  render: args => fixture(args),
})

export const Default = meta.story({ name: '进行中的第一页' })

Default.test('刷新图标紧邻标题右侧，新建和关闭位于右侧', async ({ canvasElement, args }) => {
  const canvas = within(canvasElement)
  const header = within(canvas.getByRole('banner'))
  const title = header.getByRole('heading', { name: '离线任务', level: 2 })
  const create = header.getByRole('button', { name: '新建下载' })
  const refresh = header.getByRole('button', { name: '刷新' })
  const close = header.getByRole('button', { name: '收起离线任务' })
  const bounds = [title, refresh, create, close].map(item => item.getBoundingClientRect())
  for (let index = 1; index < bounds.length; index++) {
    await expect(bounds[index - 1].right).toBeLessThanOrEqual(bounds[index].left)
    await expect(Math.abs((bounds[index].top + bounds[index].bottom) / 2 - (bounds[0].top + bounds[0].bottom) / 2)).toBeLessThan(2)
  }
  await expect(bounds[1].left - bounds[0].right).toBeLessThanOrEqual(8)
  await expect(bounds[1].height).toBe(bounds[3].height)
  await expect(bounds[2].height).toBe(bounds[3].height)
  await expect(refresh.textContent?.trim()).toBe('')
  await expect(canvas.getAllByRole('tab').map(tab => tab.textContent?.trim())).toEqual(['全部', '进行中', '已完成', '已失败'])
  await expect(canvas.queryByRole('heading', { name: '任务列表' })).not.toBeInTheDocument()
  await userEvent.click(create)
  await expect(args.onCreate).toHaveBeenCalledOnce()
  await userEvent.click(refresh)
  await expect(args.onRefresh).toHaveBeenCalledOnce()
  await userEvent.click(close)
  await expect(args.onClose).toHaveBeenCalledOnce()
})
export const Loading = meta.story({
  name: '首次加载',
  args: { read: { kind: 'loading', requestedPage: 1, previous: null }, busy: true },
})
export const Refreshing = meta.story({
  name: '刷新列表',
  args: { read: { kind: 'loading', requestedPage: 1, previous: activePage }, busy: true },
})
Refreshing.test('刷新列表时仍可新建下载', async ({ canvasElement, args }) => {
  const canvas = within(canvasElement)
  const create = canvas.getByRole('button', { name: '新建下载' })
  await expect(create).toBeEnabled()
  await expect(canvas.getByRole('button', { name: '刷新' })).toBeDisabled()
  await userEvent.click(create)
  await expect(args.onCreate).toHaveBeenCalledOnce()
})
export const Empty = meta.story({
  name: '当前分类没有任务',
  args: { read: { kind: 'ready', page: { category: 'active', page: 1, pageCount: 1, count: 0, tasks: [] } } },
})
export const Failed = meta.story({
  name: '加载失败',
  args: { read: { kind: 'error', requestedPage: 1, previous: null, message: '未能加载任务列表，请重试。', stale: false } },
})
export const RefreshFailed = meta.story({
  name: '刷新失败时保留原页',
  args: { read: { kind: 'error', requestedPage: 2, previous: activePage, message: '第 2 页加载失败，仍显示第 1 页。', stale: false } },
})
export const RemovalUncertain = meta.story({
  name: '移除结果待核对',
  args: { mutation: { kind: 'error', message: '移除结果尚未确认。', uncertain: true } },
})
export const Stale = meta.story({
  name: '移除后列表尚未更新',
  args: { read: { kind: 'error', requestedPage: 1, previous: activePage, message: '移除已完成，但任务列表刷新失败。', stale: true } },
})
export const Unknown = meta.story({
  name: '全部内的未知状态',
  args: {
    category: 'all',
    read: { kind: 'ready', page: { category: 'all', page: 1, pageCount: 1, count: 2, tasks: [unknown, unknownTransfer] } },
  },
})
export const DisplayStatus = meta.story({
  name: '接口展示状态与原始阶段不同',
  args: { category: 'failed', read: { kind: 'ready', page: failedPage } },
})

DisplayStatus.test('失败分类展示接口说明和原始进度，并保留原始完成阶段的失败行操作', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByRole('tab', { name: '已失败', exact: true })).toHaveAttribute('aria-selected', 'true')
  const failure = within(canvas.getByRole('article', { name: '展示状态失败示例' }))
  await expect(failure.getByText('示例失败说明')).toBeVisible()
  await expect(failure.queryByText('下载已完成')).not.toBeInTheDocument()
  await expect(failure.getByRole('button', { name: /^移除$/ })).toBeEnabled()
  await userEvent.click(failure.getByRole('button', { name: '查看详情' }))
  await waitFor(() => expect(canvas.getByText('99%', { exact: true })).toBeVisible())
  await userEvent.click(canvas.getByText('技术信息', { exact: true }))
  await expect(canvas.getByText('percentDone', { exact: true })).toBeVisible()
  await expect(canvas.getByText('100', { exact: true })).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '返回离线任务' }))
  await waitFor(() => expect(canvas.queryByRole('region', { name: '任务详情' })).not.toBeInTheDocument())
  await expect(canvas.getByText('展示状态受限示例')).toBeVisible()
})

export const LongContent = meta.story({
  name: '长名称与缺失字段',
  args: {
    read: {
      kind: 'ready',
      page: {
        category: 'active',
        page: 1,
        pageCount: null,
        count: null,
        tasks: [task({
          hash: 'sample-long',
          name: '山野四季与城市速写的原始素材及项目文件合集_包含长文件名与多语言说明_2026_完整归档版本.zip',
          status: 1,
          move: 0,
          directoryId: null,
          size: null,
          percent: null,
          rate: null,
          peers: null,
          addTime: null,
          updateTime: null,
          sourceUrl: null,
        })],
      },
    },
  },
})
export const Overflow = meta.story({
  name: '长列表的详情返回',
  args: {
    read: {
      kind: 'ready',
      page: {
        category: 'active',
        page: 1,
        pageCount: 1,
        count: 20,
        tasks: Array.from({ length: 20 }, (_, index) => task({ hash: `sample-scroll-${index}`, name: `滚动示例${index}.zip`, status: 1, move: 0 })),
      },
    },
  },
})
Overflow.test('starts details at the top and restores the list scroll and focus on back', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const scroller = canvas.getByRole('tabpanel').closest<HTMLElement>('.ui-navigation-stack__content')
  if (!scroller)
    throw new Error('Missing task window scroll container')
  const last = canvas.getByRole('button', { name: '滚动示例19.zip' })
  last.scrollIntoView()
  const position = scroller.scrollTop
  expect(position).toBeGreaterThan(0)
  await userEvent.click(last)
  await waitFor(() => expect(canvas.getByRole('heading', { name: '任务详情' })).toBeVisible())
  await expect(canvas.queryByRole('navigation', { name: '离线任务分页' })).not.toBeInTheDocument()
  await waitFor(() => expect(scroller.scrollTop).toBe(0))
  await userEvent.click(canvas.getByRole('button', { name: '返回离线任务' }))
  await waitFor(() => expect(canvas.getByRole('button', { name: '滚动示例19.zip' })).toHaveFocus())
  await waitFor(() => expect(Math.abs(scroller.scrollTop - position)).toBeLessThan(2))
  await expect(canvas.getByRole('navigation', { name: '离线任务分页' })).toBeVisible()
})

Overflow.test('pins tabs in place and keeps pagination at the bottom while scrolling', async ({ canvasElement }) => {
  const { page: browser } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  try {
    for (const [width, height] of [[1024, 820], [390, 420]]) {
      await browser.viewport(width, height)
      const tabs = canvas.getByRole('tablist', { name: '任务状态' })
      const footer = canvas.getByRole('navigation', { name: '离线任务分页' })
      const scroller = canvas.getByRole('tabpanel').closest<HTMLElement>('.ui-navigation-stack__content')
      if (!scroller)
        throw new Error('Missing task window scroll container')
      scroller.scrollTop = 0
      await waitFor(() => expect(scroller.scrollTop).toBe(0))
      const top = tabs.getBoundingClientRect().top
      const bottom = footer.getBoundingClientRect().bottom
      expect(bottom).toBeLessThanOrEqual(window.innerHeight)
      expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight)
      scroller.scrollTop = scroller.scrollHeight
      await waitFor(() => expect(scroller.scrollTop).toBeGreaterThan(0))
      await waitFor(() => expect(Math.abs(tabs.getBoundingClientRect().top - top)).toBeLessThan(1))
      expect(Math.abs(footer.getBoundingClientRect().bottom - bottom)).toBeLessThan(1)
      expect(canvas.getByRole('article', { name: '滚动示例19.zip' }).getBoundingClientRect().bottom).toBeLessThanOrEqual(footer.getBoundingClientRect().top)
      for (let ancestor = scroller.parentElement; ancestor; ancestor = ancestor.parentElement)
        expect(ancestor.scrollTop).toBe(0)
    }
  }
  finally {
    await browser.viewport(viewport.width, viewport.height)
  }
})

export const Behavior = meta.story({
  name: '服务端分类分页与移除交互',
  parameters: { controls: { disable: true } },
  render: args => fixture(args, true),
})

Behavior.test('分类查询能获取混合当前页之外的已完成任务，并独立分页', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('tab', { name: /^全部/ }))
  await expect(canvas.queryByText('海岸线素材.zip')).not.toBeInTheDocument()
  await expect(canvas.getByRole('tab', { name: '全部', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(canvas.getByRole('tab', { name: '已完成' })).toBeVisible()
  await userEvent.click(canvas.getByRole('tab', { name: '已完成' }))
  await expect(canvas.getByText('海岸线素材.zip')).toBeVisible()
  await expect(canvas.getByText('城市速写.zip')).toBeVisible()
  await expect(canvas.getByRole('tab', { name: '已完成', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(canvas.getAllByRole('article')).toHaveLength(2)
  await expect(canvas.getByRole('tab', { name: '已失败' })).toBeVisible()
  await expect(canvas.getByLabelText('任务操作结果')).toHaveTextContent('已加载已完成第 1 页')
  await userEvent.click(canvas.getByRole('button', { name: '下一页' }))
  await expect(canvas.getByText('第二页已保存文件.zip')).toBeVisible()
  await expect(canvas.getByRole('tab', { name: '已完成', exact: true })).toHaveAttribute('aria-selected', 'true')
})

Behavior.test('分类切换回到该分类第一页，页码和结果不沿用上一分类', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: '下一页' }))
  await expect(canvas.getByText('第二页进行中任务.zip')).toBeVisible()
  await userEvent.click(canvas.getByRole('tab', { name: /^已完成/ }))
  await expect(canvas.getByText('海岸线素材.zip')).toBeVisible()
  await expect(canvas.queryByText('第二页已保存文件.zip')).not.toBeInTheDocument()
  await expect(canvas.getByRole('button', { name: '上一页' })).toBeDisabled()
})

Behavior.test('returns from task details to the same category and page', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('tab', { name: /^已完成/ }))
  await expect(canvas.getByText('城市速写.zip')).toBeVisible()
  await expect(canvas.getByText('部分转存')).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: /^城市速写.zip$/ }))
  await waitFor(() => expect(canvas.getByRole('heading', { name: '任务详情' })).toBeVisible())
  await userEvent.click(canvas.getByText('技术信息', { exact: true }))
  await waitFor(() => expect(canvas.getByText('sample-partial', { exact: true })).toBeVisible())
  await userEvent.click(canvas.getByRole('button', { name: /返回.*离线任务/ }))
  await waitFor(() => expect(canvas.queryByRole('region', { name: '任务详情' })).not.toBeInTheDocument())
  await expect(canvas.getByRole('tab', { name: '已完成', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(canvas.getByRole('button', { name: /^城市速写.zip$/ })).toBeVisible()
})

Behavior.test('moves between server categories with the keyboard', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const active = canvas.getByRole('tab', { name: /^进行中/ })
  active.focus()
  await userEvent.keyboard('{ArrowRight}')
  const completed = canvas.getByRole('tab', { name: /^已完成/ })
  await expect(completed).toHaveFocus()
  await waitFor(() => expect(completed).toHaveAttribute('aria-selected', 'true'))
  await userEvent.keyboard('{End}')
  await expect(canvas.getByRole('tab', { name: /^已失败/ })).toHaveFocus()
  await userEvent.keyboard('{Home}')
  await expect(canvas.getByRole('tab', { name: /^全部/ })).toHaveFocus()
})

Behavior.test('returns to the list after removing the task shown in details', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '山野四季.mp4' }))
  await waitFor(() => expect(canvas.getByRole('heading', { name: '任务详情' })).toBeVisible())
  await userEvent.click(canvas.getByRole('button', { name: '移除任务' }))
  const dialog = within(await body.findByRole('dialog', { name: '移除离线任务' }))
  await waitFor(() => expect(dialog.getByRole('button', { name: '确认移除' })).toBeVisible())
  await userEvent.click(dialog.getByRole('button', { name: '确认移除' }))
  await waitFor(() => expect(canvas.queryByRole('region', { name: '任务详情' })).not.toBeInTheDocument())
  await expect(canvas.queryByRole('button', { name: '山野四季.mp4' })).not.toBeInTheDocument()
  await expect(canvas.getByLabelText('任务操作结果')).toHaveTextContent('已移除 1 条任务')
})

Behavior.test('removes only transferred tasks on the current category page after confirmation', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('tab', { name: /^已完成/ }))
  await userEvent.click(canvas.getByRole('button', { name: '移除本页已转存任务' }))
  const confirmation = within(await body.findByRole('dialog'))
  await waitFor(() => expect(confirmation.getByText(/文件.*保留|保留.*文件/)).toBeVisible())
  await userEvent.click(confirmation.getByRole('button', { name: '取消' }))
  await waitFor(() => expect(body.queryByRole('dialog')).not.toBeInTheDocument())
  await expect(canvas.getByLabelText('任务操作结果')).toHaveTextContent('已加载已完成第 1 页')
  await expect(canvas.getByText('海岸线素材.zip')).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '移除本页已转存任务' }))
  const confirmed = within(await body.findByRole('dialog'))
  await userEvent.click(confirmed.getByRole('button', { name: /确认移除/ }))
  await waitFor(() => expect(canvas.getByLabelText('任务操作结果')).toHaveTextContent('已移除 1 条任务，其他分页未改变'))
  await expect(canvas.queryByText('海岸线素材.zip')).not.toBeInTheDocument()
  await expect(canvas.getByText('城市速写.zip')).toBeVisible()
  await expect(canvas.getByRole('tab', { name: '已完成', exact: true })).toHaveAttribute('aria-selected', 'true')
  await userEvent.click(canvas.getByRole('button', { name: '下一页' }))
  await expect(canvas.getByText('第二页已保存文件.zip')).toBeVisible()
})

Unknown.test('keeps unknown states visible in the all category without a completed cleanup action', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByRole('tab', { name: '全部', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(canvas.getByText('待确认任务.zip')).toBeVisible()
  await expect(canvas.getByText('转存待确认.zip')).toBeVisible()
  await expect(canvas.queryByRole('button', { name: '移除本页已转存任务' })).not.toBeInTheDocument()
})

RemovalUncertain.test('requires checking uncertain removal results before another removal', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByRole('alert')).toHaveTextContent('移除结果尚未确认')
  await expect(canvas.getByRole('button', { name: '刷新并核对' })).toBeEnabled()
  for (const remove of canvas.getAllByRole('button', { name: '移除' }))
    await expect(remove).toBeDisabled()
  await expect(canvas.getByRole('button', { name: '刷新' })).toBeEnabled()
  await userEvent.click(canvas.getByRole('button', { name: '山野四季.mp4' }))
  await waitFor(() => expect(canvas.getByRole('heading', { name: '任务详情' })).toBeVisible())
  const details = within(canvas.getByRole('region', { name: '任务详情' }))
  await expect(details.getByRole('alert')).toHaveTextContent('移除结果尚未确认')
  await expect(details.getByRole('button', { name: '刷新并核对' })).toBeEnabled()
  await expect(details.getByRole('button', { name: '移除任务' })).toBeDisabled()
})

Stale.test('does not offer another removal from an unrefreshed task snapshot', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByRole('alert')).toHaveTextContent('列表尚未更新，请刷新后核对。')
  for (const remove of canvas.getAllByRole('button', { name: '移除' }))
    await expect(remove).toBeDisabled()
  await expect(canvas.getByText('山野四季.mp4')).toBeVisible()
})

LongContent.test('keeps long names and missing metadata usable on a narrow screen', async ({ canvasElement }) => {
  const { page: browser } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  try {
    await browser.viewport(360, 800)
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('tab', { name: /^进行中/ })).toBeVisible()
    await expect(canvas.getByRole('button', { name: /查看详情/ })).toBeVisible()
    await expect(canvas.getByText(/总页数暂不可用/)).toBeVisible()
    await expect(canvas.getByRole('button', { name: '下一页' })).toBeDisabled()
    expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth)
  }
  finally {
    await browser.viewport(viewport.width, viewport.height)
  }
})
