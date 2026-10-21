// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import { createModalService, DndRoot, ModalHost, PopupHost } from '@115master/ui'
import { createPinia } from 'pinia'
import { within } from 'storybook/test'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, ref } from 'vue'
import FileItem from '@/components/FileItem/FileItem'
import { ToastContainer } from '@/components/Toast'
import { useFileAction } from '../useFileAction'

const api = vi.hoisted(() => ({ batchRenameFiles: vi.fn() }))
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

function mount(viewType: 'list' | 'card' = 'list') {
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  const child = defineComponent({
    setup() {
      const action = useFileAction()
      const data = ref({ fc: 1, fid: 'file-a', n: 'file-a.txt', ico: 'txt', iv: 0, pc: 'pick-a' } as Share.Entity.FilesItem)
      const checked = ref(false)
      return () => h('div', [
        h('button', { onClick: async () => {
          const name = await action.renameItem(data.value)
          if (name)
            data.value.n = name
        } }, '重命名文件'),
        h(FileItem, { data: data.value, viewType, selectMode: true, checked: checked.value, onChecked: value => checked.value = value }),
      ])
    },
  })
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(PopupHost, null, { default: () => h(ToastContainer, null, {
    default: () => h(ModalHost, { service }, { default: () => h(DndRoot, null, { default: () => h(child) }) }),
  }) }) })
  app.use(createPinia())
  app.mount(root)
  apps.push(app)
  return within(document.body)
}

it.each(['', '   '])('空文件名 %j 保留表单并提示，改正后可以重命名', async (value) => {
  const screen = mount()
  screen.getByRole('button', { name: '重命名文件' }).click()
  const input = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '文件名' })
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  screen.getByRole('button', { name: '确认' }).click()
  await vi.waitFor(() => expect(screen.getByRole('alert').textContent).toContain('文件名不能为空'))
  expect(screen.getByRole('textbox', { name: '文件名' })).toBe(input)
  expect(api.batchRenameFiles).not.toHaveBeenCalled()
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toContain('文件名不能为空')
  input.value = 'renamed'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  screen.getByRole('button', { name: '确认' }).click()
  await vi.waitFor(() => expect(screen.getByRole('link', { name: 'renamed.txt' })).toBeDefined())
  expect(api.batchRenameFiles).toHaveBeenCalledExactlyOnceWith({ 'files_new_name[file-a]': 'renamed' })
  expect(screen.queryByRole('textbox', { name: '文件名' })).toBeNull()
})

it.each(['list', 'card'] as const)('%s 视图通过文件名识别选择框并可用键盘切换选择', async (viewType) => {
  const screen = mount(viewType)
  const checkbox = screen.getByRole<HTMLInputElement>('checkbox', { name: '选择 file-a.txt' })
  checkbox.focus()
  checkbox.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
  await vi.waitFor(() => expect(checkbox.checked).toBe(true))
  screen.getByRole('button', { name: '重命名文件' }).click()
  const input = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '文件名' })
  input.value = 'renamed'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  screen.getByRole('button', { name: '确认' }).click()
  await vi.waitFor(() => expect(screen.getByRole('checkbox', { name: '选择 renamed.txt' })).toBe(checkbox))
})
