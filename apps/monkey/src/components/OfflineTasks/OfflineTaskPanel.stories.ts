import type { OfflineMutation, OfflinePage, OfflineRead, OfflineTask } from './useOfflineTasks'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { defineComponent, h, shallowRef } from 'vue'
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

const page: OfflinePage = {
  page: 1,
  pageCount: 3,
  count: 14,
  tasks: [
    task({ hash: 'sample-active', name: '山野四季.mp4', status: 1, move: 0 }),
    task({ hash: 'sample-finding', name: '开源素材.zip', status: 4, move: 0, percent: 0, rate: 0, peers: 0 }),
    task({ hash: 'sample-complete', name: '海岸线素材.zip', status: 2, move: 1, percent: 100, rate: 0 }),
    task({ hash: 'sample-partial', name: '城市速写.zip', status: 2, move: 2, percent: 100, rate: 0 }),
    task({ hash: 'sample-failed', name: '环境音.flac', status: -1, move: 0, percent: 17, rate: 0 }),
    task({ hash: 'sample-unknown', name: '待确认任务.zip', status: 9, move: 8, percent: null, rate: null }),
  ],
}

const secondPage: OfflinePage = {
  page: 2,
  pageCount: 3,
  count: 14,
  tasks: [
    task({ hash: 'sample-page-two', name: '第二页已保存文件.zip', status: 2, move: 1, percent: 100, rate: 0 }),
    task({ hash: 'sample-transfer-unknown', name: '转存待确认.zip', status: 2, move: 9, percent: 100, rate: 0 }),
  ],
}

const defaults = {
  read: { kind: 'ready', page } satisfies OfflineRead,
  mutation: { kind: 'idle' } satisfies OfflineMutation,
  busy: false,
  notice: '',
  onRefresh: fn(async () => {}),
  onPage: fn(async () => {}),
  onRemove: fn(async () => true),
}

const meta = preview.meta({
  title: 'App/OfflineTaskPanel',
  component: OfflineTaskPanel,
  tags: ['autodocs', 'test'],
  parameters: {
    docs: {
      description: {
        component: '离线下载任务中心，按当前页分类并查看下载和转存状态。分类数量只表示本页，移除操作保留网盘文件。',
      },
    },
  },
  args: defaults,
  render: args => defineComponent({
    setup: () => () => h('div', { class: 'mx-auto flex h-[44rem] min-h-0 w-full max-w-lg flex-col' }, [
      h(OfflineTaskPanel, args),
    ]),
  }),
})

export const Default = meta.story({ name: '本页任务', args: defaults })

export const Loading = meta.story({
  name: '首次加载',
  args: { ...defaults, read: { kind: 'loading', requestedPage: 1, previous: null }, busy: true },
})

export const Empty = meta.story({
  name: '没有任务',
  args: { ...defaults, read: { kind: 'ready', page: { page: 1, pageCount: 1, count: 0, tasks: [] } } },
})

export const Failed = meta.story({
  name: '加载失败',
  args: { ...defaults, read: { kind: 'error', requestedPage: 1, previous: null, message: '未能加载任务列表，请重试。', stale: false } },
})

export const RefreshFailed = meta.story({
  name: '刷新失败时保留原页',
  args: { ...defaults, read: { kind: 'error', requestedPage: 2, previous: page, message: '第 2 页加载失败，仍显示第 1 页。', stale: false } },
})

export const RemovalUncertain = meta.story({
  name: '移除结果待核对',
  args: { ...defaults, mutation: { kind: 'error', message: '移除结果尚未确认。', uncertain: true } },
})

export const Stale = meta.story({
  name: '移除后列表尚未更新',
  args: { ...defaults, read: { kind: 'error', requestedPage: 1, previous: page, message: '移除已完成，但任务列表刷新失败。', stale: true } },
})

export const Unknown = meta.story({
  name: '未知状态',
  args: { ...defaults, read: { kind: 'ready', page: secondPage } },
})

export const DisplayStatus = meta.story({
  name: '接口展示状态与原始阶段不同',
  args: {
    ...defaults,
    read: {
      kind: 'ready',
      page: {
        page: 1,
        pageCount: 1,
        count: 4,
        tasks: [
          task({ hash: 'display-failure', name: '展示状态失败示例', status: 2, move: -1, displayStatus: 'failed', statusText: '示例失败说明', percent: 100, displayPercent: 99 }),
          task({ hash: 'display-forbidden', name: '展示状态受限示例', status: -1, move: 0, displayStatus: 'forbidden', statusText: '示例受限说明', percent: 100, displayPercent: 99 }),
          task({ hash: 'display-finished', name: '已转存示例', status: 2, move: 1, displayStatus: 'finished', percent: 100, displayPercent: 100 }),
          task({ hash: 'display-unknown', name: '新展示状态示例', status: 2, move: 1, displayStatus: 'new-status', percent: 100 }),
        ],
      },
    },
  },
})

DisplayStatus.test('以接口展示状态分类，展示失败说明并保留行操作和原始进度', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('tab', { name: /^已失败\s*2/ }))
  const failed = within(canvas.getByRole('article', { name: '展示状态失败示例' }))
  await expect(failed.getByText('示例失败说明')).toBeVisible()
  await expect(failed.queryByText('下载已完成')).not.toBeInTheDocument()
  await expect(failed.getByRole('button', { name: /^移除$/ })).toBeEnabled()
  await userEvent.click(failed.getByRole('button', { name: '查看详情' }))
  await waitFor(() => expect(canvas.getByText('99%', { exact: true })).toBeVisible())
  await userEvent.click(canvas.getByText('技术信息', { exact: true }))
  await expect(canvas.getByText('percentDone', { exact: true })).toBeVisible()
  await expect(canvas.getByText('100', { exact: true })).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '返回离线下载任务' }))
  await waitFor(() => expect(canvas.queryByRole('region', { name: '任务详情' })).not.toBeInTheDocument())
  await userEvent.click(canvas.getByRole('tab', { name: /^已完成\s*1/ }))
  await expect(canvas.getByText('已转存示例')).toBeVisible()
  await expect(canvas.queryByText('展示状态失败示例')).not.toBeInTheDocument()
  await expect(canvas.queryByText('新展示状态示例')).not.toBeInTheDocument()
  await userEvent.click(canvas.getByRole('tab', { name: /^待确认\s*1/ }))
  await expect(canvas.getByText('新展示状态示例')).toBeVisible()
})

export const LongContent = meta.story({
  name: '长名称与缺失字段',
  args: {
    ...defaults,
    read: {
      kind: 'ready',
      page: {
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
    ...defaults,
    read: {
      kind: 'ready',
      page: {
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
  await waitFor(() => expect(scroller.scrollTop).toBe(0))
  await userEvent.click(canvas.getByRole('button', { name: '返回离线下载任务' }))
  await waitFor(() => expect(canvas.getByRole('button', { name: '滚动示例19.zip' })).toHaveFocus())
  await waitFor(() => expect(Math.abs(scroller.scrollTop - position)).toBeLessThan(2))
})

export const Behavior = meta.story({
  name: '分页与移除交互',
  parameters: { controls: { disable: true } },
  render: () => defineComponent({
    setup() {
      const read = shallowRef<OfflineRead>({ kind: 'ready', page: structuredClone(page) })
      const outcome = shallowRef('尚未操作')

      async function goToPage(number: number) {
        read.value = { kind: 'ready', page: structuredClone(number === 2 ? secondPage : page) }
        outcome.value = `已加载第 ${number} 页`
      }

      async function remove(snapshot: OfflinePage, hashes: readonly string[]) {
        read.value = {
          kind: 'ready',
          page: {
            ...snapshot,
            count: snapshot.count === null ? null : snapshot.count - hashes.length,
            tasks: snapshot.tasks.filter(item => !hashes.includes(item.hash)),
          },
        }
        outcome.value = `已移除 ${hashes.length} 条任务，其他分页未改变`
        return true
      }

      return () => h('div', { class: 'mx-auto flex h-[44rem] min-h-0 w-full max-w-lg flex-col' }, [
        h(OfflineTaskPanel, {
          read: read.value,
          mutation: { kind: 'idle' },
          busy: false,
          notice: '',
          onRefresh: async () => { outcome.value = '已刷新本页' },
          onPage: goToPage,
          onRemove: remove,
        }),
        h('output', { 'aria-label': '任务操作结果', 'class': 'ui-text-muted mt-3 block text-xs' }, outcome.value),
      ])
    },
  }),
})

Behavior.test('keeps page-local counts and allows paging through an empty category', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByRole('tab', { name: /^进行中\s*2/ })).toHaveAttribute('aria-selected', 'true')
  await expect(canvas.getByRole('tab', { name: /^已完成\s*2/ })).toBeVisible()
  await expect(canvas.getByRole('tab', { name: /^已失败\s*1/ })).toBeVisible()
  await expect(canvas.getByRole('tab', { name: /^待确认\s*1/ })).toBeVisible()
  await expect(canvas.getByText('任务总数 14 条')).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '下一页' }))
  await expect(canvas.getByLabelText('任务操作结果')).toHaveTextContent('已加载第 2 页')
  await expect(canvas.getByRole('tab', { name: /^进行中\s*0/ })).toHaveAttribute('aria-selected', 'true')
  await expect(canvas.getByText('本页没有此状态的任务，可切换分类或翻页。')).toBeVisible()
  await expect(canvas.getByText('任务总数 14 条')).toBeVisible()
  await expect(canvas.getByRole('button', { name: '下一页' })).toBeEnabled()
  await expect(canvas.queryByText('山野四季.mp4')).not.toBeInTheDocument()
  await userEvent.click(canvas.getByRole('button', { name: '上一页' }))
  await expect(canvas.getByText('山野四季.mp4')).toBeVisible()
})

Behavior.test('returns from task details to the same category and page', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('tab', { name: /^已完成/ }))
  await expect(canvas.getByText('城市速写.zip')).toBeVisible()
  await expect(canvas.getByText('部分转存')).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: /查看详情.*城市速写|城市速写.*查看详情|^城市速写.zip$/ }))
  await waitFor(() => expect(canvas.getByRole('heading', { name: '任务详情' })).toBeVisible())
  await userEvent.click(canvas.getByText('技术信息', { exact: true }))
  await expect(canvas.getByText('sample-partial', { exact: true })).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: /返回.*离线下载任务/ }))
  await expect(canvas.getByRole('tab', { name: /^已完成\s*2/ })).toHaveAttribute('aria-selected', 'true')
  await waitFor(() => expect(canvas.getByRole('button', { name: '城市速写.zip' })).toBeVisible())
})

Behavior.test('moves between categories with the keyboard', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const active = canvas.getByRole('tab', { name: /^进行中/ })
  active.focus()
  await userEvent.keyboard('{ArrowRight}')
  const completed = canvas.getByRole('tab', { name: /^已完成/ })
  await expect(completed).toHaveFocus()
  await expect(completed).toHaveAttribute('aria-selected', 'true')
  await userEvent.keyboard('{End}')
  await expect(canvas.getByRole('tab', { name: /^待确认/ })).toHaveFocus()
  await userEvent.keyboard('{Home}')
  await expect(active).toHaveFocus()
})

Behavior.test('returns to the list after removing the task shown in details', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '山野四季.mp4' }))
  await waitFor(() => expect(canvas.getByRole('heading', { name: '任务详情' })).toBeVisible())
  await userEvent.click(canvas.getByRole('button', { name: '移除任务' }))
  const dialog = within(await body.findByRole('dialog', { name: '移除离线下载任务' }))
  await waitFor(() => expect(dialog.getByRole('button', { name: '确认移除' })).toBeVisible())
  await userEvent.click(dialog.getByRole('button', { name: '确认移除' }))
  await waitFor(() => expect(canvas.getByRole('heading', { name: '离线下载任务', level: 2 })).toBeVisible())
  await expect(canvas.queryByRole('button', { name: '山野四季.mp4' })).not.toBeInTheDocument()
  await expect(canvas.getByLabelText('任务操作结果')).toHaveTextContent('已移除 1 条任务')
})

Behavior.test('removes only this page transferred tasks after confirmation', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('tab', { name: /^已完成/ }))
  await userEvent.click(canvas.getByRole('button', { name: '移除本页已转存任务' }))
  const confirmation = within(await body.findByRole('dialog'))
  await waitFor(() => expect(confirmation.getByText(/文件.*保留|保留.*文件/)).toBeVisible())
  await userEvent.click(confirmation.getByRole('button', { name: '取消' }))
  await waitFor(() => expect(body.queryByRole('dialog')).not.toBeInTheDocument())
  await expect(canvas.getByLabelText('任务操作结果')).toHaveTextContent('尚未操作')
  await expect(canvas.getByText('海岸线素材.zip')).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '移除本页已转存任务' }))
  const confirmed = within(await body.findByRole('dialog'))
  await userEvent.click(confirmed.getByRole('button', { name: /确认移除/ }))
  await waitFor(() => expect(canvas.getByLabelText('任务操作结果')).toHaveTextContent('已移除 1 条任务，其他分页未改变'))
  await expect(canvas.queryByText('海岸线素材.zip')).not.toBeInTheDocument()
  await expect(canvas.getByText('城市速写.zip')).toBeVisible()
  await expect(canvas.getByRole('tab', { name: /^已完成\s*1/ })).toHaveAttribute('aria-selected', 'true')
})

Unknown.test('keeps unknown transfer codes separate from finished tasks', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('tab', { name: /^待确认\s*1/ }))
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
    await expect(canvas.getByRole('tab', { name: /^进行中\s*1/ })).toBeVisible()
    await expect(canvas.getByRole('button', { name: /查看详情/ })).toBeVisible()
    await expect(canvas.getByText('任务总数暂不可用')).toBeVisible()
    await expect(canvas.getByRole('button', { name: '下一页' })).toBeDisabled()
    expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth)
  }
  finally {
    await browser.viewport(viewport.width, viewport.height)
  }
})
