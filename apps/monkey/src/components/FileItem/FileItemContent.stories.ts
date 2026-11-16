import type { Share } from '@115master/drive115'
import { Button } from '@115master/ui'
import { expect, userEvent, within } from 'storybook/test'
import { useDebugMode } from '@/hooks/useDebugMode'
import preview from '../../../.storybook/preview'
import FileItemContent from './FileItemContent'

const data = {
  fid: 'sample',
  fc: 1,
  n: '旅行记录.mp4',
  m: 1,
  fl: [{ id: 'travel', name: '旅行', color: '#ff6666' }],
} as Share.Entity.FilesItem

const meta = preview.meta({
  title: 'App/FileItemContent',
  component: FileItemContent,
  args: { data, pathSelect: false },
  render: args => ({
    components: { FileItemContent },
    setup: () => ({ args }),
    template: '<div class="group flex w-64 flex-col" data-view-type="card"><FileItemContent v-bind="args" view-type="card" /></div>',
  }),
  parameters: {
    docs: { description: { component: '文件条目的名称、状态和标签。卡片中的标签紧随状态，间距不随文件名行数变化。' } },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({})

export const NumberDebug = meta.story({
  name: '番号提取调试',
  parameters: { controls: { disable: true } },
  beforeEach() {
    const enabled = useDebugMode()
    const saved = enabled.value
    enabled.value = true
    return () => {
      enabled.value = saved
    }
  },
  render: () => ({
    components: { Button, FileItemContent },
    setup: () => ({
      enabled: useDebugMode(),
      views: ['list', 'card'],
      files: [
        { fid: 'number', fc: 1, n: 'IPX-853.mp4', t: 0 },
        { fid: 'empty', fc: 1, n: '旅行记录.mp4', t: 0 },
      ],
    }),
    template: `
      <div class="grid max-w-2xl gap-6">
        <Button class="justify-self-start" @click="enabled = !enabled">{{ enabled ? '关闭调试模式' : '开启调试模式' }}</Button>
        <section v-for="view in views" :key="view" :aria-label="view === 'list' ? '调试列表' : '调试卡片'" class="min-w-0">
          <h2 class="mb-3 text-sm">{{ view === 'list' ? '列表' : '卡片' }}</h2>
          <div :class="view === 'card' ? 'grid grid-cols-1 gap-4 sm:grid-cols-2' : 'grid gap-4'">
            <div v-for="file in files" :key="file.fid" class="group min-w-0" :data-view-type="view">
              <FileItemContent :data="file" :path-select="false" :view-type="view" />
            </div>
          </div>
        </section>
      </div>
    `,
  }),
})

NumberDebug.test('仅在调试模式显示提取结果和空值提示', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getAllByText('番号：IPX-853')).toHaveLength(2)
  await expect(canvas.getAllByText('番号：未识别')).toHaveLength(2)
  await userEvent.click(canvas.getByRole('button', { name: '关闭调试模式' }))
  await expect(canvas.queryByText('番号：IPX-853')).not.toBeInTheDocument()
  await expect(canvas.queryByText('番号：未识别')).not.toBeInTheDocument()
  await userEvent.click(canvas.getByRole('button', { name: '开启调试模式' }))
  await expect(canvas.getAllByText('番号：IPX-853')).toHaveLength(2)
})

export const SearchHighlights = meta.story({
  name: '搜索命中词',
  parameters: {
    controls: { disable: true },
    docs: { description: { story: '使用模拟的 ns 高亮 HTML 隔离颜色和标签，比较列表与卡片中的 Test-0 命中词。通过主题工具栏对照明暗主题；fixture 不代表已捕获的真实接口响应。' } },
  },
  render: () => ({
    components: { FileItemContent },
    setup: () => ({
      files: [
        { fid: 'em', n: 'Test-0 & notes.mp4', ns: '<em style="color:red;background:yellow">Test-0</em> &amp; notes.mp4' },
        { fid: 'font', n: '旅行 Test-0.mp4', ns: '旅行 <font color="red" style="background:yellow">Test-0</font>.mp4' },
        { fid: 'span', n: 'Test-0 - Test-0.mp4', ns: '<span style="color:red;background:yellow">Test-0</span> - <mark>Test-0</mark>.mp4' },
      ].map(file => ({ ...file, fc: 1, t: 0 }) as Share.Entity.FilesItem),
    }),
    template: `
      <div class="grid w-[40rem] gap-8">
        <section aria-label="搜索结果列表" class="grid gap-4">
          <h2 class="text-sm font-medium">列表</h2>
          <div v-for="file in files" :key="file.fid" class="group" data-view-type="list">
            <FileItemContent :data="file" :path-select="false" />
          </div>
        </section>
        <section aria-label="搜索结果卡片" class="grid grid-cols-3 gap-4">
          <h2 class="col-span-3 text-sm font-medium">卡片</h2>
          <div v-for="file in files" :key="file.fid" class="group flex min-w-0 flex-col rounded-box bg-base-200 p-3" data-view-type="card">
            <FileItemContent :data="file" :path-select="false" view-type="card" />
          </div>
        </section>
      </div>
    `,
  }),
})

SearchHighlights.test('keeps search matches readable and aligned with the filename', async ({ canvasElement }) => {
  const marks = within(canvasElement).getAllByRole('mark')
  const names = within(canvasElement).getAllByLabelText(/Test-0.*\.mp4/)
  await expect(names.map(name => Array.from(name.querySelectorAll('mark'), mark => mark.textContent).join(''))).toEqual(['Test-0', 'Test-0', 'Test-0Test-0', 'Test-0', 'Test-0', 'Test-0Test-0'])
  for (const mark of marks) {
    const style = getComputedStyle(mark)
    const name = getComputedStyle(mark.parentElement!)
    await expect(style.color).not.toBe(name.color)
    await expect(style.fontSize).toBe(name.fontSize)
    await expect(Number(style.fontWeight)).toBeGreaterThan(Number(name.fontWeight))
    await expect(style.fontStyle).toBe('normal')
    await expect(style.verticalAlign).toBe('baseline')
    await expect(style.backgroundColor).not.toBe('rgb(255, 255, 0)')
  }
})

export const SearchMatches = meta.story({
  name: '按搜索词高亮',
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { FileItemContent },
    setup: () => ({
      views: ['list', 'card'],
      files: [
        { fid: 'long', fc: 1, n: 'Test-0-3600.mp4', ns: '<font color="red" style="background:yellow">Test-0</font>-3600.mp4' },
        { fid: 'short', fc: 1, n: 'Test-0-120s.mp4', ns: 'Test-0-120s.mp4' },
      ],
    }),
    template: `
      <div class="grid max-w-2xl gap-8">
        <section v-for="view in views" :key="view" :aria-label="view === 'list' ? '列表搜索结果' : '卡片搜索结果'">
          <h2 class="mb-4">{{ view === 'list' ? '列表搜索结果' : '卡片搜索结果' }} · 搜索：Test-0</h2>
          <div :class="view === 'card' ? 'grid grid-cols-2 gap-4' : 'grid gap-4'">
            <div v-for="file in files" :key="file.fid" class="group min-w-0" :data-view-type="view">
              <FileItemContent :data="file" keyword="Test-0" :path-select="false" :view-type="view" />
            </div>
          </div>
        </section>
      </div>
    `,
  }),
})

SearchMatches.test('shows readable search matches with consistent typography', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  for (const label of ['列表搜索结果', '卡片搜索结果']) {
    const region = canvas.getByRole('region', { name: label })
    const marks = within(region).getAllByRole('mark')
    await expect(marks).toHaveLength(2)
    for (const mark of marks) {
      await expect(mark).toHaveTextContent('Test-0')
      const style = getComputedStyle(mark)
      const text = getComputedStyle(mark.parentElement!)
      await expect(style.backgroundColor).not.toBe('rgba(0, 0, 0, 0)')
      await expect(style.color).not.toBe(text.color)
      await expect(Number(style.fontWeight)).toBeGreaterThan(Number(text.fontWeight))
      await expect(style.fontSize).toBe(text.fontSize)
      await expect(style.lineHeight).toBe(text.lineHeight)
      await expect(style.fontStyle).toBe('normal')
      await expect(mark.closest('[title]')).toHaveAttribute('title', mark.closest('[title]')!.textContent!)
    }
  }
})

export const FilenameLengths = meta.story({
  name: '不同文件名长度',
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { FileItemContent },
    setup: () => ({
      files: [data, { ...data, fid: 'long', n: '旅行记录-春季山间徒步与沿途风景合集.mp4' }],
    }),
    template: `
      <div class="grid w-[34rem] grid-cols-2 gap-8" role="list" aria-label="文件卡片">
        <div v-for="file in files" :key="file.fid" class="group flex min-w-0 flex-col" data-view-type="card" role="listitem">
          <FileItemContent :data="file" :path-select="false" view-type="card" />
        </div>
      </div>
    `,
  }),
})

FilenameLengths.test('keeps tags close to stars across filename lengths', async ({ canvasElement }) => {
  const cards = within(canvasElement).getAllByRole('listitem')
  const gaps = cards.map((card) => {
    const star = within(card).getByText('已星标').getBoundingClientRect()
    const tag = within(card).getByRole('button', { name: '筛选标签：旅行' }).getBoundingClientRect()
    return tag.top - star.bottom
  })
  await expect(gaps[0]).toBeCloseTo(gaps[1]!, 0)
  for (const gap of gaps) {
    await expect(gap).toBeGreaterThanOrEqual(1)
    await expect(gap).toBeLessThanOrEqual(3)
  }
})

export const ListMetadata = meta.story({
  name: '列表状态与标签同行',
  args: { data: { ...data, is_top: 1 } },
  render: args => ({
    components: { FileItemContent },
    setup: () => ({ args }),
    template: '<div class="group w-[34rem]" data-view-type="list"><FileItemContent v-bind="args" /></div>',
  }),
})

ListMetadata.test('keeps status and tags on the same list row', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const top = canvas.getByText('已置顶').getBoundingClientRect()
  const star = canvas.getByText('已星标').getBoundingClientRect()
  const tag = canvas.getByRole('button', { name: '筛选标签：旅行' }).getBoundingClientRect()
  await expect(top.top).toBeCloseTo(star.top, 0)
  await expect(tag.top).toBeCloseTo(star.top, 0)
  await expect(tag.left).toBeGreaterThan(star.right)
})
