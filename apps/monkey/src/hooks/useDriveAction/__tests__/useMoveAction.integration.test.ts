// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import { createModalService, createToastService, DndRoot, ModalHost, PopupHost, ToastHost } from '@115master/ui'
import { within } from '@testing-library/dom'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { useMoveAction } from '../useMoveAction'

const api = vi.hoisted(() => ({
  getFilesWithFallback: vi.fn(),
  getShortcuts: vi.fn(),
  getMoveTargets: vi.fn(),
  getFilesMoveProgress: vi.fn(),
  moveFiles: vi.fn(),
}))
vi.hoisted(() => vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null))
vi.mock('@/utils/drive115Instance', () => ({ drive115: { file: api } }))
vi.mock('@/utils/actressFaceDB', () => ({ actressFaceDB: { init: vi.fn(), findActress: vi.fn() } }))
vi.mock('assjs', () => ({ default: vi.fn() }))
vi.mock('$', async original => ({
  ...await original<typeof import('$')>(),
  GM_getValue: vi.fn(),
  GM_setValue: vi.fn(),
}))

const apps: ReturnType<typeof createApp>[] = []
const names: Record<string, string> = { 0: '根目录', 10: '待移动目录', 11: '子目录', 20: '其他目录' }

function listing(cid: string) {
  const ids = cid === '11' ? ['0', '10', '11'] : cid === '0' ? ['0'] : ['0', cid]
  return { state: true, data: [], count: 0, path: ids.map(cid => ({ cid, name: names[cid] })), order: 'user_ptime', is_asc: 0, fc_mix: 0 }
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  api.getFilesWithFallback.mockImplementation(async ({ cid }: { cid: string }) => listing(cid))
  api.getShortcuts.mockResolvedValue({ state: true, data: { list: ['10', '11', '20'].map(id => ({ file_id: id, file_name: names[id], sort: id })) } })
  api.getMoveTargets.mockResolvedValue({ state: true, data: { list: [] } })
  api.moveFiles.mockResolvedValue({ state: true })
  api.getFilesMoveProgress.mockResolvedValue({ progress: 100 })
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
  HTMLElement.prototype.scrollIntoView = () => {}
  HTMLElement.prototype.scrollTo = () => {}
  document.elementFromPoint = () => null
  vi.stubGlobal('matchMedia', (media: string) => ({ matches: media.includes('min-width'), media, addEventListener() {}, removeEventListener() {} }))
})

afterEach(async () => {
  const cancel = [...document.querySelectorAll('dialog[open] button')].find(button => button.textContent === '取消') as HTMLButtonElement | undefined
  cancel?.click()
  await vi.waitFor(() => expect(document.querySelector('output')?.textContent).not.toBe('未完成'))
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

async function mount(currentCid = '0', signal?: AbortSignal) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { render: () => null } }] })
  await router.push('/')
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  const child = defineComponent({
    setup() {
      const action = useMoveAction()
      const result = ref('未完成')
      return () => h('div', [
        h('button', { onClick: async () => {
          result.value = '未完成'
          const files = [{ fc: 0, cid: '10', pid: currentCid, n: names['10'] } as Share.Entity.FilesItem]
          if (signal) {
            const scope = { signal, account: () => !signal.aborted, current: () => !signal.aborted }
            result.value = String(!!await action.reviewMove(scope, currentCid, files))
            return
          }
          const moved = await action.moveBatch(currentCid, files)
          result.value = String(moved.success)
        } }, '移动目录'),
        h('output', result.value),
      ])
    },
  })
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(PopupHost, null, { default: () => h(ToastHost, { service: createToastService() }, {
    default: () => h(ModalHost, { service }, { default: () => h(DndRoot, null, { default: () => h(child) }) }),
  }) }) })
  app.use(createPinia())
  app.use(router)
  app.mount(root)
  apps.push(app)
  const screen = within(document.body)
  screen.getByRole('button', { name: '移动目录' }).click()
  await screen.findByRole('button', { name: '快捷入口：其他目录' })
  return screen
}

it.each(['10', '11'])('拒绝以自身或后代 %s 为目标，改选其他目录后可移动', async (cid) => {
  const screen = await mount()
  screen.getByRole('button', { name: `快捷入口：${names[cid]}` }).click()
  await vi.waitFor(() => expect(screen.getByRole('button', { name: '移动到此目录' })).toHaveProperty('disabled', true))
  expect(within(screen.getByRole('dialog')).getByRole('status').textContent).toContain('不能移动到自身或其子目录')
  screen.getByRole('button', { name: '移动到此目录' }).click()
  expect(api.moveFiles).not.toHaveBeenCalled()
  screen.getByRole('button', { name: '快捷入口：其他目录' }).click()
  await vi.waitFor(() => expect(screen.getByRole('button', { name: '移动到此目录' })).toHaveProperty('disabled', false))
  screen.getByRole('button', { name: '移动到此目录' }).click()
  await vi.waitFor(() => expect(document.querySelector('output')?.textContent).toBe('true'))
  expect(api.moveFiles).toHaveBeenCalledExactlyOnceWith({ 'pid': '20', 'fid[0]': '10', 'move_proid': expect.any(String) })
})

it('新目标路径加载完成前不能沿用上一次的有效目标', async () => {
  const screen = await mount()
  let finish!: (value: ReturnType<typeof listing>) => void
  api.getFilesWithFallback.mockImplementationOnce(() => new Promise(resolve => finish = resolve))
  screen.getByRole('button', { name: '快捷入口：子目录' }).click()
  await vi.waitFor(() => expect(finish).toBeDefined())
  expect(screen.getByRole('button', { name: '移动到此目录' })).toHaveProperty('disabled', true)
  screen.getByRole('button', { name: '移动到此目录' }).click()
  expect(api.moveFiles).not.toHaveBeenCalled()
  finish(listing('11'))
  await vi.waitFor(() => expect(within(screen.getByRole('dialog')).getByRole('status').textContent).toContain('不能移动到自身或其子目录'))
  screen.getByRole('button', { name: '取消' }).click()
  await vi.waitFor(() => expect(document.querySelector('output')?.textContent).toBe('false'))
})

it('移动选择器默认打开当前目录，并在取消后重新打开时回到当前目录', async () => {
  const screen = await mount('20')
  await screen.findByRole('button', { name: '查看路径，当前：其他目录' })
  expect(api.getFilesWithFallback).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cid: '20' }), expect.any(AbortSignal))
  expect(api.moveFiles).not.toHaveBeenCalled()

  screen.getByRole('button', { name: '快捷入口：子目录' }).click()
  await screen.findByRole('button', { name: '查看路径，当前：子目录' })
  screen.getByRole('button', { name: '取消' }).click()
  await vi.waitFor(() => expect(document.querySelector('output')?.textContent).toBe('false'))

  screen.getByRole('button', { name: '移动目录' }).click()
  await screen.findByRole('button', { name: '查看路径，当前：其他目录' })
  expect(api.getFilesWithFallback).toHaveBeenLastCalledWith(expect.objectContaining({ cid: '20' }), expect.any(AbortSignal))
  expect(api.moveFiles).not.toHaveBeenCalled()
})

it('直接打开非根目录也能返回上级，到根目录后禁用且不关闭选择器', async () => {
  const screen = await mount('20')
  await screen.findByRole('button', { name: '查看路径，当前：其他目录' })
  screen.getByRole('button', { name: '返回上级目录' }).click()
  await screen.findByRole('group', { name: '当前位置：全部文件' })
  expect(screen.getByRole('button', { name: '返回上级目录' })).toHaveProperty('disabled', true)
  expect(screen.queryByRole('button', { name: '前进' })).toBeNull()
  expect(screen.queryByRole('button', { name: '后退' })).toBeNull()
  expect(screen.getByRole('dialog')).toHaveProperty('open', true)
  expect(api.getFilesWithFallback).toHaveBeenLastCalledWith(expect.objectContaining({ cid: '0' }), expect.any(AbortSignal))
})

it.each(['选择目标', '确认清单'])('长廊移动在%s时失去账号，立即撤销对话框和操作', async (step) => {
  const controller = new AbortController()
  const screen = await mount('20', controller.signal)
  if (step === '确认清单') {
    screen.getByRole('button', { name: '返回上级目录' }).click()
    await screen.findByRole('group', { name: '当前位置：全部文件' })
    screen.getByRole('button', { name: '移动到此目录' }).click()
    await screen.findByRole('dialog', { name: '确认移动' })
    expect(screen.getByRole('listitem').textContent).toBe('待移动目录')
  }
  controller.abort()
  await vi.waitFor(() => expect(document.querySelector('dialog')).toBeNull())
  expect(document.querySelector('output')?.textContent).toBe('false')
  expect(api.moveFiles).not.toHaveBeenCalled()
})
