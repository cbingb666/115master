import type { Share } from '@115master/drive115'
import { ActionMenu, DndRoot } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { reactive, ref } from 'vue'
import { I, Icon } from '@/icons'
import preview from '../../../.storybook/preview'
import { useFileSelection } from '../FileList/useFileSelection'
import FileItem from './FileItem'
import FileItemThumbnail from './FileItemThumbnail'

const data = {
  fid: 'sample',
  fc: 1,
  iv: 0,
  n: '旅行记录.txt',
  pc: 'sample',
} as Share.Entity.FilesItem

const meta = preview.meta({
  title: 'App/FileItem',
  component: FileItem,
  args: { data },
  render: args => ({
    components: { DndRoot, FileItem },
    setup: () => ({ args }),
    template: '<DndRoot><div role="list" aria-label="文件列表"><FileItem v-bind="args" /></div></DndRoot>',
  }),
  parameters: {
    docs: { description: { component: '网盘文件条目，提供列表、卡片及选中态反馈。列表交替底色在悬停时统一高亮。' } },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({})

export const Metadata = meta.story({
  name: '时间与文件大小',
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { DndRoot, FileItem },
    setup: () => ({
      files: [
        { ...data, fid: 'small', n: '示例文件.txt', s: 1024, t: new Date(2020, 0, 1, 8).getTime() },
        { ...data, fid: 'long', n: '旅行记录-春季山间徒步与沿途风景合集-归档记录.txt', s: 2 * 1024 ** 2, t: new Date(2021, 0, 1, 8).getTime(), m: 1, fl: [{ id: 'travel', name: '旅行', color: '#ff6666' }] },
        { ...data, fid: 'no-size', n: '未提供大小.txt', t: new Date(2022, 0, 1, 8).getTime() },
        { ...data, fid: 'large', n: '归档记录.txt', s: 1.25 * 1024 ** 3, t: new Date(2023, 0, 1, 8).getTime() },
      ] as Share.Entity.FilesItem[],
    }),
    template: `
      <DndRoot>
        <div class="p-4" role="list" aria-label="文件列表">
          <FileItem v-for="(file, index) in files" :key="file.fid" :data="file" :index="index" />
        </div>
      </DndRoot>
    `,
  }),
})

Metadata.test('places sizes before time without overflowing narrow file rows', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  try {
    for (const width of [320, 390]) {
      await page.viewport(width, 844)
      const rows = within(canvasElement).getAllByRole('listitem')
      for (const [index, row] of rows.entries()) {
        const bounds = row.getBoundingClientRect()
        const date = within(row).getByText(`${2020 + index}-01-01 08:00`)
        const time = date.getBoundingClientRect()
        await expect(time.left).toBeGreaterThanOrEqual(bounds.left)
        await expect(time.right).toBeLessThanOrEqual(bounds.right)
        await expect(date.scrollWidth).toBeLessThanOrEqual(date.clientWidth)
        await expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
        if (index === 2)
          continue
        const bytes = within(row).getByText(['1 KB', '2 MB', '', '1.25 GB'][index]!)
        const size = bytes.getBoundingClientRect()
        await expect(bytes.compareDocumentPosition(date) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        await expect(size.left).toBeGreaterThanOrEqual(bounds.left)
        await expect(size.right).toBeLessThanOrEqual(bounds.right)
        if (Math.abs(time.top - size.top) < 1) {
          await expect(time.left - size.right).toBeGreaterThanOrEqual(8)
          continue
        }
        await expect(time.top - size.bottom).toBeGreaterThanOrEqual(1)
      }
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

Metadata.test('aligns desktop size and time columns across rows with missing sizes', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  try {
    await page.viewport(1024, 844)
    const columns: { time: number, size?: number }[] = []
    for (const [index, row] of within(canvasElement).getAllByRole('listitem').entries()) {
      const date = within(row).getByText(`${2020 + index}-01-01 08:00`)
      const time = date.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(date)
      await expect(Math.abs(range.getBoundingClientRect().right - row.getBoundingClientRect().right)).toBeLessThanOrEqual(1)
      if (index === 2) {
        columns.push({ time: time.left })
        continue
      }
      const bytes = within(row).getByText(['1 KB', '2 MB', '', '1.25 GB'][index]!)
      const size = bytes.getBoundingClientRect()
      range.selectNodeContents(bytes)
      await expect(Math.abs(range.getBoundingClientRect().right - size.right)).toBeLessThanOrEqual(1)
      await expect(bytes.compareDocumentPosition(date) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      await expect(time.left - size.right).toBeGreaterThanOrEqual(8)
      columns.push({ time: time.left, size: size.right })
    }
    for (const column of columns) {
      await expect(column.time).toBeCloseTo(columns[0]!.time, 0)
      if (column.size !== undefined)
        await expect(column.size).toBeCloseTo(columns[0]!.size!, 0)
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

const results = [
  { ...data, fid: 'search-travel', cid: '0', n: '旅行记录.mp4', s: 1024, t: '2024-01-02 03:04', is_top: 1, m: 1, fl: [{ id: 'travel', name: '旅行', color: '#ff6666' }] },
  { ...data, fid: 'search-long', cid: '0', n: '旅行记录-春季山间徒步与沿途风景合集-归档记录.txt', s: 2 * 1024 ** 2, t: '2023-01-02 03:04' },
  { ...data, fid: 'search-empty', cid: '0', n: '未提供大小.txt', t: '2022-01-02 03:04' },
] as Share.Entity.FilesItem[]

export const SearchResults = meta.story({
  name: '搜索结果信息层级',
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { DndRoot, FileItem, Icon },
    setup: () => ({ views: ['list', 'card'], files: results, I, more: () => {} }),
    template: `
      <DndRoot>
        <div class="grid max-w-3xl gap-8 p-4">
          <section v-for="view in views" :key="view" :aria-label="view === 'list' ? '列表搜索结果' : '卡片搜索结果'">
            <h2 class="mb-3 text-sm font-medium">{{ view === 'list' ? '列表搜索结果' : '卡片搜索结果' }}</h2>
            <div role="list" :aria-label="view === 'list' ? '搜索列表' : '搜索卡片'" :class="view === 'card' ? 'grid grid-cols-1 gap-4 sm:grid-cols-2' : ''">
              <FileItem v-for="(file, index) in view === 'list' ? files : files.slice(0, 1)" :key="file.fid" :data="file" :index="index" search :view-type="view" :location="{ name: '根目录', path: '根目录' }" :on-more="more">
                <template #thumbnail><span class="flex size-full items-center justify-center" role="img" aria-label="文件图标"><Icon :name="I.DOCUMENT" size="custom" class="ui-text-muted size-10 max-h-full max-w-full" aria-hidden="true" /></span></template>
              </FileItem>
            </div>
          </section>
        </div>
      </DndRoot>
    `,
  }),
})

SearchResults.test('places the folder below the filename and status below the folder with independent controls', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  try {
    for (const width of [320, 1024]) {
      await page.viewport(width, 844)
      for (const list of within(canvasElement).getAllByRole('list')) {
        for (const [index, row] of within(list).getAllByRole('listitem').entries()) {
          const canvas = within(row)
          const name = canvas.getByTitle(results[index]!.n)
          const folder = canvas.getByRole('button', { name: `打开所在文件夹：${results[index]!.n}` })
          const filename = name.getBoundingClientRect()
          const location = folder.getBoundingClientRect()
          await expect(location.top).toBeGreaterThanOrEqual(filename.bottom)
          await expect(location.top - filename.bottom).toBeLessThanOrEqual(5)
          await expect(location.left).toBeCloseTo(filename.left, 0)
          await expect(name.compareDocumentPosition(folder) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
          await expect(folder.closest('a')).toBeNull()
          await expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
          if (index !== 0)
            continue
          const label = canvas.getByRole('button', { name: '筛选标签：旅行' })
          for (const status of [canvas.getByText('已置顶'), canvas.getByText('已星标'), label]) {
            await expect(status.getBoundingClientRect().top).toBeGreaterThanOrEqual(location.bottom)
            await expect(folder.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
          }
          await expect(label.closest('a')).toBeNull()
        }
      }
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

SearchResults.test('aligns five desktop columns for icon, content, size, time and more', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  try {
    await page.viewport(1024, 844)
    const columns: { time: number, size?: number, more: number }[] = []
    for (const [index, row] of within(within(canvasElement).getByRole('list', { name: '搜索列表' })).getAllByRole('listitem').entries()) {
      const canvas = within(row)
      const icon = canvas.getByRole('img', { name: '文件图标' }).getBoundingClientRect()
      const name = canvas.getByTitle(results[index]!.n).getBoundingClientRect()
      const folder = canvas.getByRole('button', { name: `打开所在文件夹：${results[index]!.n}` }).getBoundingClientRect()
      const date = canvas.getByLabelText(`创建时间：${results[index]!.t}`)
      const time = date.getBoundingClientRect()
      const more = canvas.getByRole('button', { name: `更多操作：${results[index]!.n}` }).getBoundingClientRect()
      await expect(icon.right).toBeLessThanOrEqual(name.left)
      await expect(folder.right).toBeLessThanOrEqual(time.left)
      await expect(time.right).toBeLessThanOrEqual(more.left)
      await expect(Math.abs(time.top + time.height / 2 - (icon.top + icon.height / 2))).toBeLessThanOrEqual(1)
      await expect(Math.abs(more.top + more.height / 2 - (icon.top + icon.height / 2))).toBeLessThanOrEqual(1)
      if (!results[index]!.s) {
        columns.push({ time: time.left, more: more.left })
        continue
      }
      const bytes = canvas.getByText(index === 0 ? '1 KB' : '2 MB')
      const size = bytes.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(bytes)
      await expect(Math.abs(range.getBoundingClientRect().right - size.right)).toBeLessThanOrEqual(1)
      await expect(bytes.compareDocumentPosition(date) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      await expect(name.right).toBeLessThanOrEqual(size.left)
      if (index === 0) {
        for (const status of [canvas.getByText('已置顶'), canvas.getByText('已星标'), canvas.getByRole('button', { name: '筛选标签：旅行' })]) {
          await expect(status.getBoundingClientRect().left).toBeGreaterThanOrEqual(name.left)
          await expect(status.getBoundingClientRect().right).toBeLessThanOrEqual(size.left)
        }
      }
      await expect(size.right).toBeLessThanOrEqual(time.left)
      await expect(Math.abs(size.top + size.height / 2 - (time.top + time.height / 2))).toBeLessThanOrEqual(1)
      columns.push({ time: time.left, size: size.right, more: more.left })
    }
    for (const column of columns) {
      await expect(column.time).toBeCloseTo(columns[0]!.time, 0)
      await expect(column.more).toBeCloseTo(columns[0]!.more, 0)
      if (column.size !== undefined)
        await expect(column.size).toBeCloseTo(columns[0]!.size!, 0)
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

SearchResults.test('stacks size above time in one mobile column between file content and more', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  try {
    for (const width of [320, 390, 640, 767]) {
      await page.viewport(width, 844)
      const columns: { left: number, right: number }[] = []
      const list = within(canvasElement).getByRole('list', { name: '搜索列表' })
      for (const [index, row] of within(list).getAllByRole('listitem').entries()) {
        const canvas = within(row)
        const date = canvas.getByLabelText(`创建时间：${results[index]!.t}`)
        const time = date.getBoundingClientRect()
        const name = canvas.getByTitle(results[index]!.n).getBoundingClientRect()
        const folder = canvas.getByRole('button', { name: `打开所在文件夹：${results[index]!.n}` }).getBoundingClientRect()
        const more = canvas.getByRole('button', { name: `更多操作：${results[index]!.n}` }).getBoundingClientRect()
        await expect(name.right).toBeLessThanOrEqual(time.left)
        await expect(folder.right).toBeLessThanOrEqual(time.left)
        await expect(time.right).toBeLessThanOrEqual(more.left)
        await expect(more.right).toBeLessThanOrEqual(row.getBoundingClientRect().right)
        await expect(date.scrollWidth).toBeLessThanOrEqual(date.clientWidth)
        await expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
        columns.push({ left: time.left, right: time.right })
        if (index === 0) {
          for (const status of [canvas.getByText('已置顶'), canvas.getByText('已星标'), canvas.getByRole('button', { name: '筛选标签：旅行' })]) {
            await expect(status.getBoundingClientRect().left).toBeGreaterThanOrEqual(name.left)
            await expect(status.getBoundingClientRect().right).toBeLessThanOrEqual(time.left)
          }
        }
        if (!results[index]!.s)
          continue
        const size = canvas.getByText(index === 0 ? '1 KB' : '2 MB').getBoundingClientRect()
        await expect(time.top).toBeGreaterThanOrEqual(size.bottom)
        await expect(size.left).toBeCloseTo(time.left, 0)
        await expect(size.right).toBeCloseTo(time.right, 0)
      }
      for (const column of columns) {
        await expect(column.left).toBeCloseTo(columns[0]!.left, 0)
        await expect(column.right).toBeCloseTo(columns[0]!.right, 0)
      }
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

SearchResults.test('keeps time before right-aligned size in cards', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  try {
    for (const width of [320, 1024]) {
      await page.viewport(width, 844)
      const row = within(within(canvasElement).getByRole('list', { name: '搜索卡片' })).getByRole('listitem')
      const canvas = within(row)
      const date = canvas.getByLabelText('创建时间：2024-01-02 03:04')
      const bytes = canvas.getByText('1 KB')
      const name = canvas.getByTitle('旅行记录.mp4').closest('a')
      if (!name)
        throw new Error('Search result did not render its filename link')
      const summary = date.parentElement
      if (!summary)
        throw new Error('Search result did not render its metadata summary')
      const time = date.getBoundingClientRect()
      const size = bytes.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(bytes)
      await expect(date.compareDocumentPosition(bytes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      await expect(Math.abs(range.getBoundingClientRect().right - summary.getBoundingClientRect().right)).toBeLessThanOrEqual(1)
      if (Math.abs(time.top - size.top) < 1) {
        await expect(size.left - time.right).toBeGreaterThanOrEqual(8)
        continue
      }
      await expect(size.top).toBeGreaterThanOrEqual(time.bottom)
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

export const StripedRows = meta.story({
  name: '斑马纹与选中态',
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { DndRoot, FileItem },
    setup: () => ({
      searches: [false, true],
      files: Array.from({ length: 4 }, (_, index) => ({ ...data, fid: `file-${index}`, n: `记录 ${index + 1}.txt` })),
    }),
    template: `
      <DndRoot>
        <p>文件列表悬停反馈</p>
        <section v-for="search in searches" :key="String(search)" class="mb-4">
          <h2>{{ search ? '搜索列表' : '常规列表' }}</h2>
          <div role="list" :aria-label="search ? '搜索文件列表' : '常规文件列表'">
            <FileItem v-for="(file, index) in files" :key="file.fid" :data="file" :index="index" :search="search" :checked="index >= 2" />
          </div>
        </section>
      </DndRoot>
    `,
  }),
})

StripedRows.test('shows alternating rows and preserves hover and selection in normal and search lists', async ({ canvasElement }) => {
  /** 原生指针移动才能触发浏览器 CSS :hover。 */
  const { page } = await import('vitest/browser')
  const canvas = within(canvasElement)
  const outside = page.getByText('文件列表悬停反馈')
  await outside.hover()
  for (const list of canvas.getAllByRole('list')) {
    const rows = within(list).getAllByRole('listitem')
    await expect(getComputedStyle(rows[0]!).backgroundColor).not.toBe(getComputedStyle(rows[1]!).backgroundColor)
    await expect(getComputedStyle(rows[2]!).backgroundColor).toBe(getComputedStyle(rows[3]!).backgroundColor)
    const colors: string[] = []
    for (const row of rows) {
      const before = getComputedStyle(row).backgroundColor
      await page.elementLocator(row).hover()
      await expect(row.getAnimations()).toHaveLength(0)
      const hovered = getComputedStyle(row).backgroundColor
      await expect(hovered).not.toBe(before)
      colors.push(hovered)
      await outside.hover()
      await expect(row.getAnimations()).toHaveLength(0)
      await expect(getComputedStyle(row).backgroundColor).toBe(before)
    }
    await expect(colors[0]).toBe(colors[1])
    await expect(colors[2]).toBe(colors[3])
    await expect(colors[2]).not.toBe(colors[0])
  }
})

export const MoreActions = meta.story({
  name: '列表更多操作',
  args: { viewType: 'list' },
  parameters: { controls: { disable: true } },
  render: args => ({
    components: { ActionMenu, DndRoot, FileItem, FileItemThumbnail, Icon },
    setup() {
      const files = [
        { ...data, ico: 'txt', fid: 'notes', n: '旅行记录.txt', s: 1024, t: new Date(2020, 0, 1, 8).getTime() },
        { ...data, ico: 'txt', fid: 'long', n: '旅行记录-春季山间徒步与沿途风景合集-归档记录.txt', s: 1024 ** 2, t: new Date(2020, 0, 1, 8).getTime() },
        // 通过缩略图插槽提供确定的封面错误状态，避免访问封面接口。
        { ...data, ico: 'mp4', fid: 'archive', n: '旅行资料.mp4', s: 1024 ** 3, t: new Date(2020, 0, 1, 8).getTime() },
        { ...data, ico: 'jpg', fid: 'latin', n: 'sample.jpg', s: 1024, t: new Date(2020, 0, 1, 8).getTime() },
      ] as Share.Entity.FilesItem[]
      const selected = reactive(new Set<Share.Entity.FilesItem>())
      const container = ref<HTMLElement>()
      const opened = ref('无')
      const result = ref('无')
      const selection = useFileSelection({
        items: files,
        selected,
        set: (item, checked) => checked ? selected.add(item) : selected.delete(item),
        clear: () => selected.clear(),
        container: () => container.value,
        onActivate: item => opened.value = item.n,
      })
      const groups = [[
        { id: 'rename', label: '重命名', onSelect: () => { result.value = `重命名：${[...selected].map(item => item.n).join('、')}` } },
        { id: 'delete', label: '删除', onSelect: () => { result.value = `删除：${[...selected].map(item => item.n).join('、')}` } },
      ]]
      const rename = (file: Share.Entity.FilesItem) => {
        result.value = `重命名：${file.n}`
      }
      return { args, files, container, selected, opened, result, groups, rename, I, ...selection }
    },
    template: `
      <DndRoot>
        <div ref="container">
          <p>点击文件打开，悬停条目可编辑文件名或查看更多操作。</p>
          <div role="list" aria-label="文件列表" :class="args.viewType === 'card' ? 'grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-4' : ''">
            <FileItem v-for="(file, index) in files" :key="index" v-bind="itemProps(file, false)" :view-type="args.viewType" :select-mode="selectMode" :index="index" :on-rename="rename">
              <template #thumbnail="thumbnail">
                <FileItemThumbnail v-if="index === 2" v-bind="thumbnail" :data="{ ...thumbnail.data, iv: 1 }" :is-video="true" video-cover-error="视频未转码，无法获取封面" />
                <Icon v-else :name="I.DOCUMENT" size="custom" class="ui-text-muted size-14 group-data-[view-type=card]:size-[61%]" />
              </template>
            </FileItem>
          </div>
          <p>打开文件：<output aria-label="打开文件">{{ opened }}</output></p>
          <p>已选数量：<output aria-label="已选数量">{{ selected.size }}</output></p>
          <p>菜单结果：<output aria-label="菜单结果">{{ result }}</output></p>
          <ActionMenu aria-label="文件操作" :groups="groups" v-model:open="contextmenuShow" :position="contextmenuPosition" />
        </div>
      </DndRoot>
    `,
  }),
})

export const MoreCards = MoreActions.extend({
  name: '卡片更多操作',
  args: { viewType: 'card' },
})

MoreCards.test('keeps filenames and neighboring cards in place when toggling selection', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  const rows = canvas.getAllByRole('listitem')
  const names = rows.map((row) => {
    const item = within(row)
    const edit = item.getByRole('button', { name: /^重命名：/ })
    return item.getByTitle(edit.getAttribute('aria-label')!.slice('重命名：'.length)).parentElement!
  })
  const bounds = () => [...rows, ...names].map((element) => {
    const { x, y, width, height } = element.getBoundingClientRect()
    return { x, y, width, height }
  })
  const checkbox = canvas.getByRole('checkbox', { name: '选择 旅行记录.txt' })
  try {
    for (const width of [390, 1280]) {
      await page.viewport(width, 844)
      await page.elementLocator(rows[0]!).hover()
      const before = bounds()
      await page.elementLocator(checkbox).click()
      await expect(canvas.getByLabelText('已选数量')).toHaveTextContent('1')
      await expect(bounds()).toEqual(before)
      await expect(canvas.queryByRole('button', { name: /^重命名：/ })).toBeNull()
      await page.elementLocator(checkbox).click()
      await expect(canvas.getByLabelText('已选数量')).toHaveTextContent('0')
      await expect(bounds()).toEqual(before)
      await expect(canvas.getAllByRole('button', { name: /^重命名：/ })).toHaveLength(rows.length)
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

MoreCards.test('centers rename actions on the first filename line at every line count', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const lineCounts = new Set<number>()
  try {
    for (const width of [390, 1280]) {
      await page.viewport(width, 844)
      for (const row of within(canvasElement).getAllByRole('listitem')) {
        const canvas = within(row)
        const edit = canvas.getByRole('button', { name: /^重命名：/ })
        const name = canvas.getByTitle(edit.getAttribute('aria-label')!.slice('重命名：'.length))
        await page.elementLocator(row).hover()
        await waitFor(() => expect(getComputedStyle(edit).opacity).toBe('1'))
        const text = name.parentElement!
        const textBounds = text.getBoundingClientRect()
        const lineHeight = Number.parseFloat(getComputedStyle(text).lineHeight)
        const editBounds = edit.getBoundingClientRect()
        const rowBounds = row.getBoundingClientRect()
        lineCounts.add(Math.round(textBounds.height / lineHeight))
        await expect(Math.abs(editBounds.top + editBounds.height / 2 - textBounds.top - lineHeight / 2)).toBeLessThan(0.75)
        await expect(editBounds.left).toBeGreaterThanOrEqual(textBounds.right)
        await expect(editBounds.right).toBeLessThanOrEqual(rowBounds.right)
        await expect(editBounds.top).toBeGreaterThanOrEqual(rowBounds.top)
        await expect(editBounds.bottom).toBeLessThanOrEqual(rowBounds.bottom)
        await expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
      }
    }
    await expect(lineCounts).toEqual(new Set([1, 2, 4]))
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

MoreCards.test('reveals a selectable checkbox on hover and keyboard focus with compact actions', async ({ canvasElement }) => {
  const { page, userEvent: input } = await import('vitest/browser')
  const canvas = within(canvasElement)
  const row = canvas.getAllByRole('listitem')[0]!
  const checkbox = within(row).getByRole('checkbox', { name: '选择 旅行记录.txt' })
  const more = within(row).getByRole('button', { name: '更多操作：旅行记录.txt' })
  const outside = page.elementLocator(canvas.getByLabelText('打开文件'))
  await outside.hover()
  await waitFor(() => expect(getComputedStyle(checkbox).opacity).toBe('0'))
  await page.elementLocator(row).hover()
  await waitFor(() => expect(getComputedStyle(checkbox).opacity).toBe('1'))
  await expect(getComputedStyle(checkbox).pointerEvents).toBe('auto')
  await expect(more.getBoundingClientRect().width).toBeLessThanOrEqual(24)
  await expect(more.getBoundingClientRect().height).toBeLessThanOrEqual(24)
  await page.elementLocator(checkbox).click()
  await expect(canvas.getByLabelText('已选数量')).toHaveTextContent('1')
  await outside.hover()
  await expect(getComputedStyle(checkbox).opacity).toBe('1')
  await page.elementLocator(checkbox).click()
  await outside.hover()
  await waitFor(() => expect(getComputedStyle(checkbox).opacity).toBe('0'))
  within(row).getByRole('link').focus()
  await input.keyboard('{Shift>}{Tab}{/Shift}')
  await expect(checkbox).toHaveFocus()
  await waitFor(() => expect(getComputedStyle(checkbox).opacity).toBe('1'))
  await input.keyboard(' ')
  await expect(canvas.getByLabelText('已选数量')).toHaveTextContent('1')
  await expect(canvas.getByLabelText('打开文件')).toHaveTextContent('无')
})

async function pointer({ canvasElement }: { canvasElement: HTMLElement }) {
  const { page } = await import('vitest/browser')
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  const rows = canvas.getAllByRole('listitem')
  const button = within(rows[0]!).getByRole('button', { name: '更多操作：旅行记录.txt' })
  const text = within(rows[0]!).getByText('旅行记录.txt')
  await page.elementLocator(canvas.getByLabelText('打开文件')).hover()
  await expect(getComputedStyle(button).opacity).toBe('0')
  const bounds = text.getBoundingClientRect()
  await page.elementLocator(rows[0]!).hover()
  await expect(getComputedStyle(button).opacity).toBe('1')
  await expect(text.getBoundingClientRect().x).toBe(bounds.x)
  await expect(text.getBoundingClientRect().width).toBe(bounds.width)
  await page.elementLocator(button).click()
  await waitFor(() => expect(screen.getByRole('menuitem', { name: '重命名' })).toBeVisible())
  await expect(screen.getByRole('menuitem', { name: '删除' })).toBeVisible()
  await expect(canvas.getByLabelText('打开文件')).toHaveTextContent('无')
  await expect(canvas.getByLabelText('已选数量')).toHaveTextContent('1')
  await page.elementLocator(canvas.getByLabelText('打开文件')).hover()
  await expect(getComputedStyle(button).opacity).toBe('1')
  await expect(button).toHaveAttribute('aria-expanded', 'true')
  await page.elementLocator(canvas.getByLabelText('打开文件')).click()
  await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
  await expect(button).toHaveAttribute('aria-expanded', 'false')
  await expect(getComputedStyle(button).opacity).toBe('0')
  await userEvent.click(canvas.getByRole('checkbox', { name: '选择 旅行资料.mp4' }))
  await page.elementLocator(rows[0]!).hover()
  await page.elementLocator(button).click()
  await expect(canvas.getByLabelText('已选数量')).toHaveTextContent('2')
  await waitFor(() => expect(screen.getByRole('menuitem', { name: '删除' })).toBeVisible())
  await userEvent.click(screen.getByRole('menuitem', { name: '删除' }))
  await expect(canvas.getByLabelText('菜单结果')).toHaveTextContent('删除：旅行记录.txt、旅行资料.mp4')
  await waitFor(() => expect(button).toHaveAttribute('aria-expanded', 'false'))
  await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  try {
    for (const width of [320, 390, 1024]) {
      await page.viewport(width, 844)
      for (const row of rows)
        await expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
      await page.elementLocator(rows[2]!).hover()
      const more = within(rows[2]!).getByRole('button', { name: '更多操作：旅行资料.mp4' }).getBoundingClientRect()
      const error = within(rows[2]!).getByRole('button', { name: /^查看视频封面加载错误/ }).getBoundingClientRect()
      await expect(more.right <= error.left || more.left >= error.right || more.bottom <= error.top || more.top >= error.bottom).toBe(true)
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
}

async function keyboard({ canvasElement }: { canvasElement: HTMLElement }) {
  const { userEvent: input } = await import('vitest/browser')
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  const row = canvas.getAllByRole('listitem')[0]!
  const button = within(row).getByRole('button', { name: '更多操作：旅行记录.txt' })
  const rename = within(row).getByRole('button', { name: '重命名：旅行记录.txt' })
  within(row).getByRole('link').focus()
  await input.keyboard('{Tab}')
  await expect(rename).toHaveFocus()
  await waitFor(() => expect(getComputedStyle(rename).opacity).toBe('1'))
  await input.keyboard('{Enter}')
  await expect(canvas.getByLabelText('菜单结果')).toHaveTextContent('重命名：旅行记录.txt')
  await input.keyboard('{Tab}')
  await expect(button).toHaveFocus()
  await expect(getComputedStyle(button).opacity).toBe('1')
  for (const key of ['{Enter}', ' ']) {
    await input.keyboard(key)
    await waitFor(() => expect(screen.getByRole('menu', { name: '文件操作' })).toBeVisible())
    await expect(button).toHaveAttribute('aria-expanded', 'true')
    await input.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    await expect(button).toHaveFocus()
    await expect(button).toHaveAttribute('aria-expanded', 'false')
    await expect(getComputedStyle(button).opacity).toBe('1')
  }
  await expect(canvas.getByLabelText('打开文件')).toHaveTextContent('无')
}

MoreActions.test('keeps actions visible while the menu is open and hides them after mouse dismissal without changing selection', pointer)
MoreCards.test('keeps actions visible while the menu is open and hides them after mouse dismissal without changing selection', pointer)
MoreActions.test('opens with Enter and Space and restores focus on Escape', keyboard)
MoreCards.test('opens with Enter and Space and restores focus on Escape', keyboard)

async function renameByEditButton({ canvasElement }: { canvasElement: HTMLElement }) {
  const { page } = await import('vitest/browser')
  const canvas = within(canvasElement)
  const row = canvas.getAllByRole('listitem')[0]!
  const name = canvas.getByTitle('旅行记录.txt')
  const edit = within(row).getByRole('button', { name: '重命名：旅行记录.txt' })
  await page.elementLocator(name).dblClick()
  await waitFor(() => expect(canvas.getByLabelText('打开文件')).toHaveTextContent('旅行记录.txt'))
  await expect(canvas.getByLabelText('菜单结果')).toHaveTextContent('无')
  await expect(canvas.getByLabelText('已选数量')).toHaveTextContent('0')
  await page.elementLocator(canvas.getByLabelText('菜单结果')).hover()
  await waitFor(() => expect(getComputedStyle(edit).opacity).toBe('0'))
  await page.elementLocator(row).hover()
  await waitFor(() => expect(getComputedStyle(edit).opacity).toBe('1'))
  const nameBounds = name.getBoundingClientRect()
  const editBounds = edit.getBoundingClientRect()
  await expect(Math.abs((nameBounds.top + nameBounds.bottom) / 2 - (editBounds.top + editBounds.bottom) / 2)).toBeLessThanOrEqual(1)
  await page.elementLocator(edit).click()
  await waitFor(() => expect(canvas.getByLabelText('菜单结果')).toHaveTextContent('重命名：旅行记录.txt'))
}

MoreActions.test('悬停条目后通过编辑按钮重命名，双击只打开文件', renameByEditButton)
MoreCards.test('悬停条目后通过编辑按钮重命名，双击只打开文件', renameByEditButton)
