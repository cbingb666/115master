// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import { Api } from '@115master/drive115'
import { createModalService, createToastService, DndRoot, ModalHost, PopupHost, ToastHost } from '@115master/ui'
import { within } from '@testing-library/dom'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, ref } from 'vue'
import { driveRatingKey } from '@/app/driveRatings'
import FileItem from '@/components/FileItem/FileItem'
import { useFileAction } from '../useFileAction'

const api = vi.hoisted(() => ({ batchRenameFiles: vi.fn(), scoreFiles: vi.fn() }))
vi.hoisted(() => vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null))
vi.mock('@/utils/drive115Instance', () => ({ drive115: { file: api } }))
vi.mock('$', async original => ({
  ...await original<typeof import('$')>(),
  GM_getValue: vi.fn(),
  GM_setValue: vi.fn(),
}))

const apps: ReturnType<typeof createApp>[] = []

beforeEach(() => {
  vi.clearAllMocks()
  api.scoreFiles.mockReset()
  api.batchRenameFiles.mockResolvedValue({ state: true })
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
  document.elementFromPoint = () => null
  HTMLElement.prototype.scrollIntoView = () => {}
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
})

function mount({
  viewType = 'list',
  item = { fc: 1, fid: 'file-a', n: 'file-a.txt', ico: 'txt', iv: 0, pc: 'pick-a' } as Share.Entity.FilesItem,
  batchRating,
}: {
  viewType?: 'list' | 'card'
  item?: Share.Entity.FilesItem
  batchRating?: Parameters<ReturnType<typeof useFileAction>['rateFiles']>[0]
} = {}) {
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  const publishRating = vi.fn(async () => {})
  const child = defineComponent({
    setup() {
      const action = useFileAction()
      const data = ref(item)
      const checked = ref(false)
      return () => h('div', [
        h('button', { onClick: async () => {
          const name = await action.renameItem(data.value)
          if (name)
            data.value.n = name
        } }, '重命名文件'),
        h('button', { onClick: () => action.rateFile({ id: 'file-a', name: 'file-a.txt', score: 3 }) }, '评分文件'),
        batchRating && h('button', { onClick: () => action.rateFiles(batchRating) }, '批量评分'),
        data.value.fc === 0 ? h('span', data.value.n) : h(FileItem, { data: data.value, viewType, selectMode: true, checked: checked.value, onChecked: value => checked.value = value }),
      ])
    },
  })
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(PopupHost, null, { default: () => h(ToastHost, { service: createToastService() }, {
    default: () => h(ModalHost, { service }, { default: () => h(DndRoot, null, { default: () => h(child) }) }),
  }) }) })
  app.provide(driveRatingKey, publishRating)
  app.use(createPinia())
  app.mount(root)
  apps.push(app)
  return { ...within(document.body), publishRating }
}

it('评分保留已选星数，提交失败可重试，清除后保存 0', async () => {
  let finish!: (result: { state: boolean, message: string }) => void
  const response = new Promise((resolve) => {
    finish = resolve
  })
  api.scoreFiles.mockReturnValueOnce(response).mockResolvedValueOnce({ state: true })
  const screen = mount()
  screen.getByRole('button', { name: '评分文件' }).click()
  const selected = await screen.findByRole<HTMLInputElement>('radio', { name: '3 星' })
  expect(selected.checked).toBe(true)
  expect(screen.queryByText('3 / 5')).toBeNull()
  expect(screen.queryByRole('button', { name: '清除评分' })).toBeNull()
  await vi.waitFor(() => expect(document.activeElement).toBe(selected))
  const five = screen.getByRole<HTMLInputElement>('radio', { name: '5 星' })
  five.click()
  const save = screen.getByRole<HTMLButtonElement>('button', { name: '保存' })
  save.click()
  save.click()
  expect(api.scoreFiles).toHaveBeenCalledExactlyOnceWith({ file_id: 'file-a', score: 5 })
  expect(screen.publishRating).not.toHaveBeenCalled()
  await vi.waitFor(() => expect(five.matches(':disabled')).toBe(true))
  finish({ state: false, message: '本次评分未保存' })
  expect((await screen.findByRole('alert')).textContent).toBe('本次评分未保存')
  expect(five.checked).toBe(true)
  expect(screen.publishRating).not.toHaveBeenCalled()

  five.focus()
  five.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }))
  const unrated = screen.getByRole<HTMLInputElement>('radio', { name: '未评分' })
  await vi.waitFor(() => expect(unrated.checked).toBe(true))
  expect(five.checked).toBe(false)
  expect(api.scoreFiles).toHaveBeenCalledOnce()
  save.click()
  await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: '评分' })).toBeNull())
  expect(api.scoreFiles).toHaveBeenLastCalledWith({ file_id: 'file-a', score: 0 })
  expect(screen.publishRating).toHaveBeenCalledExactlyOnceWith({ ids: ['file-a'], score: 0 })
})

it('再次激活已选星级会清除评分，保存时提交 0', async () => {
  api.scoreFiles.mockResolvedValueOnce({ state: true })
  const screen = mount()
  screen.getByRole('button', { name: '评分文件' }).click()
  const selected = await screen.findByRole<HTMLInputElement>('radio', { name: '3 星' })
  expect(selected.checked).toBe(true)
  await vi.waitFor(() => expect(document.activeElement).toBe(selected))

  selected.click()
  const unrated = screen.getByRole<HTMLInputElement>('radio', { name: '未评分' })
  await vi.waitFor(() => expect(unrated.checked).toBe(true))
  expect(document.activeElement).toBe(selected)
  expect(api.scoreFiles).not.toHaveBeenCalled()

  screen.getByRole('button', { name: '保存' }).click()
  await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: '评分' })).toBeNull())
  expect(api.scoreFiles).toHaveBeenCalledExactlyOnceWith({ file_id: 'file-a', score: 0 })
  expect(screen.publishRating).toHaveBeenCalledExactlyOnceWith({ ids: ['file-a'], score: 0 })
})

it('混合评分未经编辑时不写入，点击清除可为整组取消评分', async () => {
  const ids = ['11', '12']
  const screen = mount({ batchRating: { ids, label: '已选 2 项', initialScore: undefined } })
  const open = screen.getByRole('button', { name: '批量评分' })
  open.click()
  expect(await screen.findByText('所选文件评分不同')).toBeDefined()
  expect(screen.getAllByRole<HTMLInputElement>('radio').every(radio => !radio.checked)).toBe(true)
  screen.getByRole('button', { name: '保存' }).click()
  await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: '评分' })).toBeNull())
  expect(api.scoreFiles).not.toHaveBeenCalled()

  api.scoreFiles.mockResolvedValueOnce({ state: true })
  open.click()
  const clear = await screen.findByRole('button', { name: '清除评分' })
  clear.click()
  await vi.waitFor(() => expect(screen.getByRole<HTMLInputElement>('radio', { name: '未评分' }).checked).toBe(true))
  screen.getByRole('button', { name: '保存' }).click()
  await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: '评分' })).toBeNull())
  expect(api.scoreFiles).toHaveBeenCalledExactlyOnceWith({ file_id: ids, score: 0 })
  expect(screen.publishRating).toHaveBeenCalledExactlyOnceWith({ ids, score: 0 })
})

it.each([false, true])('发布批量评分已成功的部分，重试正确更新目标，修改评分=%s', async (changeScore) => {
  const batchSize = Api.FileApi.Req.SCORE_FILES_BATCH_SIZE
  const ids = Array.from({ length: batchSize + 2 }, (_, index) => String(index + 1))
  const firstBatch = ids.slice(0, batchSize)
  const remaining = ids.slice(batchSize)
  api.scoreFiles.mockResolvedValue({ state: true })
    .mockResolvedValueOnce({ state: true })
    .mockRejectedValueOnce(new Error('network'))
  const screen = mount({ batchRating: { ids, label: `已选 ${ids.length} 项`, initialScore: 3 } })
  screen.getByRole('button', { name: '批量评分' }).click()
  expect((await screen.findByRole<HTMLInputElement>('radio', { name: '3 星' })).checked).toBe(true)
  screen.getByRole('radio', { name: '4 星' }).click()
  screen.getByRole('button', { name: '保存' }).click()

  expect((await screen.findByRole('alert')).textContent).toBe(`已保存 ${batchSize} / ${ids.length} 项。保存评分失败，请重试。`)
  expect(api.scoreFiles.mock.calls).toEqual([[{ file_id: firstBatch, score: 4 }], [{ file_id: remaining, score: 4 }]])
  expect(screen.publishRating).toHaveBeenCalledExactlyOnceWith({ ids: firstBatch, score: 4 })
  expect(screen.getByRole<HTMLInputElement>('radio', { name: '4 星' }).checked).toBe(true)

  if (changeScore)
    screen.getByRole('radio', { name: '3 星' }).click()
  screen.getByRole('button', { name: '保存' }).click()
  await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: '评分' })).toBeNull())
  expect(api.scoreFiles.mock.calls.slice(2)).toEqual(changeScore
    ? [[{ file_id: firstBatch, score: 3 }], [{ file_id: remaining, score: 3 }]]
    : [[{ file_id: remaining, score: 4 }]])
  expect(screen.publishRating).toHaveBeenCalledTimes(2)
  expect(screen.publishRating).toHaveBeenLastCalledWith(changeScore ? { ids, score: 3 } : { ids: remaining, score: 4 })
})

it.each(['', '   '])('空文件名 %j 保留表单并提示，改正后可以重命名', async (value) => {
  const screen = mount()
  screen.getByRole('button', { name: '重命名文件' }).click()
  const input = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '文件名' })
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  screen.getByRole('button', { name: '保存' }).click()
  await vi.waitFor(() => expect(screen.getByRole('alert').textContent).toContain('文件名不能为空'))
  expect(screen.getByRole('textbox', { name: '文件名' })).toBe(input)
  expect(api.batchRenameFiles).not.toHaveBeenCalled()
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toContain('文件名不能为空')
  input.value = 'renamed'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  screen.getByRole('button', { name: '保存' }).click()
  await vi.waitFor(() => expect(screen.getByRole('button', { name: 'renamed.txt' })).toBeDefined())
  expect(api.batchRenameFiles).toHaveBeenCalledExactlyOnceWith({ 'files_new_name[file-a]': 'renamed.txt' })
  expect(screen.queryByRole('textbox', { name: '文件名' })).toBeNull()
})

it.each(['list', 'card'] as const)('%s 视图通过文件名识别选择框并可用键盘切换选择', async (viewType) => {
  const screen = mount({ viewType })
  const checkbox = screen.getByRole<HTMLInputElement>('checkbox', { name: '选择 file-a.txt' })
  checkbox.focus()
  checkbox.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
  await vi.waitFor(() => expect(checkbox.checked).toBe(true))
  screen.getByRole('button', { name: '重命名文件' }).click()
  const input = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '文件名' })
  input.value = 'renamed'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  screen.getByRole('button', { name: '保存' }).click()
  await vi.waitFor(() => expect(screen.getByRole('checkbox', { name: '选择 renamed.txt' })).toBe(checkbox))
})

it('打开时选中原名，固定显示后缀，未修改直接保存不请求', async () => {
  const screen = mount()
  screen.getByRole('button', { name: '重命名文件' }).click()
  const input = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '文件名' })
  await vi.waitFor(() => expect(document.activeElement).toBe(input))
  expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('file-a')
  expect(screen.getByText('.txt')).toBeDefined()
  screen.getByRole('button', { name: '保存' }).click()
  await vi.waitFor(() => expect(screen.queryByRole('textbox')).toBeNull())
  expect(api.batchRenameFiles).not.toHaveBeenCalled()
})

it('请求失败保留输入，重试成功才关闭', async () => {
  api.batchRenameFiles.mockResolvedValueOnce({ state: false, message: '名称已存在' })
  const screen = mount()
  screen.getByRole('button', { name: '重命名文件' }).click()
  const input = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '文件名' })
  input.value = '旅行'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  screen.getByRole('button', { name: '保存' }).click()
  await vi.waitFor(() => expect(screen.getByRole('alert').textContent).toContain('名称已存在'))
  expect(input.isConnected).toBe(true)
  expect(input.value).toBe('旅行')
  screen.getByRole('button', { name: '重试' }).click()
  await vi.waitFor(() => expect(screen.queryByRole('textbox')).toBeNull())
  expect(api.batchRenameFiles).toHaveBeenCalledTimes(2)
})

it('重复后缀按需展示结果，可明确移除', async () => {
  const screen = mount()
  screen.getByRole('button', { name: '重命名文件' }).click()
  const input = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '文件名' })
  input.value = '旅行.txt'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await vi.waitFor(() => expect(screen.getByText('将保存为：旅行.txt.txt')).toBeDefined())
  screen.getByRole('button', { name: '去掉重复后缀' }).click()
  await vi.waitFor(() => expect(input.value).toBe('旅行'))
  expect(screen.queryByText('将保存为：旅行.txt.txt')).toBeNull()
  screen.getByRole('button', { name: '取消' }).click()
  await vi.waitFor(() => expect(screen.queryByRole('textbox')).toBeNull())
})

it('文件夹名称中的句点完整编辑与提交', async () => {
  const screen = mount({ item: { fc: 0, cid: 'folder-a', n: '旅行.2026' } as Share.Entity.FilesItem })
  screen.getByRole('button', { name: '重命名文件' }).click()
  const input = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '文件夹名称' })
  expect(input.value).toBe('旅行.2026')
  input.value = '旅行.2027'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  screen.getByRole('button', { name: '保存' }).click()
  await vi.waitFor(() => expect(api.batchRenameFiles).toHaveBeenCalledWith({ 'files_new_name[folder-a]': '旅行.2027' }))
  await vi.waitFor(() => expect(screen.queryByRole('textbox')).toBeNull())
})

it('中文选字不提交，Enter 保存期间防止重复提交并保留弹窗', async () => {
  let finish!: (value: { state: boolean, data: Record<string, string> }) => void
  api.batchRenameFiles.mockReturnValueOnce(new Promise(resolve => finish = resolve))
  const screen = mount()
  screen.getByRole('button', { name: '重命名文件' }).click()
  const input = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '文件名' })
  input.value = '旅行'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }))
  expect(api.batchRenameFiles).not.toHaveBeenCalled()
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await vi.waitFor(() => expect(input.readOnly).toBe(true))
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  expect(api.batchRenameFiles).toHaveBeenCalledTimes(1)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '取消' }).disabled).toBe(true)
  finish({ state: true, data: { 'file-a': '旅行（服务端）.txt' } })
  await vi.waitFor(() => expect(screen.getByRole('button', { name: '旅行（服务端）.txt' })).toBeDefined())
})

it('换行原位校验，网络异常保留输入并可重试', async () => {
  api.batchRenameFiles.mockRejectedValueOnce(new Error('network'))
  const screen = mount()
  screen.getByRole('button', { name: '重命名文件' }).click()
  const input = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '文件名' })
  input.value = '旅行\n日落'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  screen.getByRole('button', { name: '保存' }).click()
  await vi.waitFor(() => expect(screen.getByRole('alert').textContent).toContain('名称不能换行'))
  expect(api.batchRenameFiles).not.toHaveBeenCalled()
  input.value = '旅行'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  screen.getByRole('button', { name: '保存' }).click()
  await vi.waitFor(() => expect(screen.getByRole('alert').textContent).toContain('保存失败'))
  expect(input.value).toBe('旅行')
  screen.getByRole('button', { name: '重试' }).click()
  await vi.waitFor(() => expect(screen.queryByRole('textbox')).toBeNull())
})
