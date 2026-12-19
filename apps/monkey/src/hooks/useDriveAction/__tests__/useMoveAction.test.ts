// @vitest-environment jsdom

import type { Share } from '@115master/drive115'
import type { VNodeChild } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h } from 'vue'
import { routerKey } from 'vue-router'
import { backgroundTasks } from '@/backgroundTasks'
import { useMoveAction } from '../useMoveAction'

const mocks = vi.hoisted(() => ({
  alert: vi.fn(),
  deleteFiles: vi.fn(),
  confirm: vi.fn(),
  open: vi.fn(),
  getFilesMoveProgress: vi.fn(),
  moveFiles: vi.fn(),
  getFileInfo: vi.fn(),
  pick: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock('@/app/modal', () => ({
  useAppModal: () => ({
    alert: mocks.alert,
    confirm: mocks.confirm,
    open: mocks.open,
  }),
}))

vi.mock('@/components', () => ({
  useFileBrowserDialog: () => ({ pick: mocks.pick }),
}))

vi.mock('@115master/ui', async (original) => {
  const actual = await original<typeof import('@115master/ui')>()
  return {
    ...actual,
    useToast: () => ({ error: mocks.toastError }),
  }
})

vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    file: {
      getFilesMoveProgress: mocks.getFilesMoveProgress,
      moveFiles: mocks.moveFiles,
      getFileInfo: mocks.getFileInfo,
      deleteFiles: mocks.deleteFiles,
    },
  },
}))

function item(fid: string, name: string) {
  return { fid, n: name } as Share.Entity.FilesItem
}

beforeEach(() => {
  vi.resetAllMocks()
  backgroundTasks.clearAll()
  mocks.deleteFiles.mockResolvedValue({ state: true })
  mocks.confirm.mockResolvedValue(true)
  mocks.moveFiles.mockResolvedValue({ state: true })
  mocks.getFilesMoveProgress.mockResolvedValue({ progress: 100 })
})

afterEach(() => {
  backgroundTasks.clearAll()
  vi.useRealTimers()
})

describe('useMoveAction moveDialog', () => {
  it('请求移动目标并只返回目录 ID', async () => {
    mocks.pick.mockResolvedValue({ cid: '20' })

    await expect(useMoveAction().moveDialog('10')).resolves.toBe('20')

    expect(mocks.pick).toHaveBeenCalledWith({
      intent: 'move',
      initialCid: '10',
    })
  })
})

describe('useMoveAction dragMove', () => {
  it('取消确认时保留选择且不请求移动', async () => {
    mocks.confirm.mockResolvedValue(false)
    const onConfirm = vi.fn()

    await expect(useMoveAction().dragMove('20', [item('1', '电影.mp4')], onConfirm)).resolves.toBe(false)

    expect(mocks.confirm).toHaveBeenCalledWith({
      title: '确认移动',
      content: expect.any(Function),
      confirmText: '移动',
    })
    const { content } = mocks.confirm.mock.calls[0]![0] as { content: () => VNodeChild }
    const element = document.createElement('div')
    const app = createApp({ render: content })
    app.mount(element)
    try {
      expect(element.textContent).toBe('确定将“电影.mp4”移动到目标文件夹吗？')
      expect(element.querySelector('bdi.app-file-name-wrap')?.textContent).toBe('电影.mp4')
    }
    finally {
      app.unmount()
    }
    expect(onConfirm).not.toHaveBeenCalled()
    expect(mocks.moveFiles).not.toHaveBeenCalled()
  })

  it('确认后退出选择并移动全部拖拽项', async () => {
    const onConfirm = vi.fn()
    const items = [item('1', '电影.mp4'), item('2', '字幕.srt')]

    await expect(useMoveAction().dragMove('20', items, onConfirm)).resolves.toBe(true)

    expect(mocks.confirm).toHaveBeenCalledWith({
      title: '确认移动',
      content: '确定将选中的 2 项移动到目标文件夹吗？',
      confirmText: '移动',
    })
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(mocks.moveFiles).toHaveBeenCalledWith({
      'pid': '20',
      'fid[0]': '1',
      'fid[1]': '2',
      'move_proid': expect.any(String),
    })
  })
})

function confirmation(check: (element: HTMLDivElement) => void) {
  mocks.confirm.mockImplementationOnce(async (options: { content: () => VNodeChild }) => {
    const element = document.createElement('div')
    const app = createApp({ render: options.content })
    app.mount(element)
    try {
      check(element)
      return true
    }
    finally {
      app.unmount()
    }
  })
}

describe('useMoveAction improve', () => {
  const folder = { cid: '10', name: '电影' }

  it('默认勾选删除，提升成功后删除原目录及剩余内容', async () => {
    confirmation((element) => {
      expect(element.querySelector('input')?.checked).toBe(true)
      expect(element.textContent).toContain('剩余内容')
    })

    await expect(useMoveAction().improve([item('1', '电影.mp4')], '5', folder))
      .resolves
      .toEqual({ success: true, removed: true })

    expect(mocks.deleteFiles).toHaveBeenCalledWith({ 'pid': '5', 'fid[0]': '10' })
    expect(mocks.getFilesMoveProgress.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.deleteFiles.mock.invocationCallOrder[0])
  })

  it.each(['云下载', '最近接收'])('特殊目录 %s 的删除选项不可启用', async (name) => {
    confirmation((element) => {
      const checkbox = element.querySelector('input')!
      expect(checkbox.disabled).toBe(true)
      expect(checkbox.checked).toBe(false)
      expect(element.textContent).toContain('特殊文件夹')
      checkbox.checked = true
      checkbox.dispatchEvent(new Event('change'))
    })

    await expect(useMoveAction().improve([item('1', '电影.mp4')], '5', { ...folder, name }))
      .resolves
      .toEqual({ success: true, removed: false })
    expect(mocks.deleteFiles).not.toHaveBeenCalled()
  })

  it.each(['response', 'exception'])('删除失败（%s）时保留提升成功结果并提示用户', async (failure) => {
    if (failure === 'response')
      mocks.deleteFiles.mockResolvedValue({ state: false })
    else
      mocks.deleteFiles.mockRejectedValue(new Error('网络异常'))

    await expect(useMoveAction().improve([item('1', '电影.mp4')], '5', folder))
      .resolves
      .toEqual({ success: true, removed: false })
    expect(mocks.toastError).toHaveBeenCalledWith('文件已提到上级，但原文件夹删除失败，请刷新确认')
  })

  it('没有选中项时不移动或删除原目录', async () => {
    await expect(useMoveAction().improve([], '5', folder))
      .resolves
      .toEqual({ success: false, removed: false })
    expect(mocks.confirm).not.toHaveBeenCalled()
    expect(mocks.moveFiles).not.toHaveBeenCalled()
    expect(mocks.deleteFiles).not.toHaveBeenCalled()
  })

  it('取消勾选后只提升文件，保留原目录', async () => {
    confirmation((element) => {
      const checkbox = element.querySelector('input')!
      checkbox.checked = false
      checkbox.dispatchEvent(new Event('change'))
    })

    await expect(useMoveAction().improve([item('1', '电影.mp4')], '5', folder))
      .resolves
      .toEqual({ success: true, removed: false })
    expect(mocks.moveFiles).toHaveBeenCalled()
    expect(mocks.deleteFiles).not.toHaveBeenCalled()
  })

  it('取消确认不移动也不删除', async () => {
    mocks.confirm.mockResolvedValue(false)

    await expect(useMoveAction().improve([item('1', '电影.mp4')], '5', folder))
      .resolves
      .toEqual({ success: false, removed: false })
    expect(mocks.moveFiles).not.toHaveBeenCalled()
    expect(mocks.deleteFiles).not.toHaveBeenCalled()
  })

  it.each(['rejected', 'progress'])('移动未成功（%s）时不删除目录', async (failure) => {
    if (failure === 'rejected')
      mocks.moveFiles.mockResolvedValue({ state: false, message: '移动失败' })
    else
      mocks.getFilesMoveProgress.mockRejectedValue(new Error('查询超时'))

    await expect(useMoveAction().improve([item('1', '电影.mp4')], '5', folder))
      .resolves
      .toEqual({ success: false, removed: false })
    expect(mocks.deleteFiles).not.toHaveBeenCalled()
  })

  it.each([undefined, { cid: '0', name: '根目录' }, { cid: '10', name: '' }, { cid: '5', name: '目标目录' }])(
    '缺失原目录信息、根目录或与目标相同时禁用删除：%j',
    async (source) => {
      confirmation((element) => {
        expect(element.querySelector('input')?.disabled).toBe(true)
        expect(element.querySelector('input')?.checked).toBe(false)
      })

      await expect(useMoveAction().improve([item('1', '电影.mp4')], '5', source))
        .resolves
        .toEqual({ success: true, removed: false })
      expect(mocks.deleteFiles).not.toHaveBeenCalled()
    },
  )

  it('移动轮询期间实时同步百分比到后台任务，失败不重复弹窗并支持一键重试', async () => {
    vi.useFakeTimers()
    mocks.getFilesMoveProgress
      .mockResolvedValueOnce({ progress: 35 })
      .mockResolvedValueOnce({ progress: 100 })

    const pending = useMoveAction().dragMove('20', [item('1', '电影.mp4')])
    await vi.waitFor(() => {
      expect(backgroundTasks.visibleTasks.value[0]?.state).toEqual({
        status: 'running',
        progress: { type: 'percent', percent: 35 },
      })
    })

    await vi.advanceTimersByTimeAsync(3000)
    await expect(pending).resolves.toBe(true)
    expect(backgroundTasks.visibleTasks.value[0]?.state).toMatchObject({
      status: 'succeeded',
      summary: '移动完成',
    })

    backgroundTasks.clearAll()
    mocks.moveFiles.mockRejectedValueOnce(new Error('网络中断'))
    await expect(useMoveAction().dragMove('20', [item('1', '电影.mp4')])).resolves.toBe(false)
    expect(mocks.alert).not.toHaveBeenCalled()
    const failedState = backgroundTasks.visibleTasks.value[0]?.state
    expect(failedState).toMatchObject({
      status: 'failed',
      message: '网络中断',
    })
    if (failedState?.status === 'failed') {
      expect(failedState.retry).toBeTypeOf('function')
      mocks.moveFiles.mockResolvedValueOnce({ state: true })
      mocks.getFilesMoveProgress.mockResolvedValueOnce({ progress: 100 })
      await failedState.retry?.()
    }
    expect(mocks.moveFiles).toHaveBeenCalledTimes(3)
    expect(backgroundTasks.visibleTasks.value[0]?.state).toMatchObject({
      status: 'succeeded',
      summary: '移动完成',
    })
  })

  it('提到上级含删除原文件夹时展示两阶段步骤进度，删目录失败时标记部分完成', async () => {
    let finishDelete!: (value: { state: boolean }) => void
    mocks.deleteFiles.mockReturnValueOnce(new Promise(resolve => finishDelete = resolve))

    const pending = useMoveAction().improve([item('1', '电影.mp4')], '5', folder)
    await vi.waitFor(() => {
      expect(backgroundTasks.visibleTasks.value[0]?.state).toEqual({
        status: 'running',
        progress: {
          type: 'steps',
          current: 1,
          steps: ['移动文件到上级目录', '删除原文件夹'],
        },
        stage: '删除原文件夹',
      })
    })

    finishDelete({ state: false })
    await expect(pending).resolves.toEqual({ success: true, removed: false })
    expect(backgroundTasks.visibleTasks.value[0]?.state).toMatchObject({
      status: 'partial',
      summary: '文件已提到上级，但原文件夹删除失败',
    })
  })

  it('移动成功后的「前往目标目录」按钮通过命名路由跳转对应 cid', async () => {
    const push = vi.fn()
    let action!: ReturnType<typeof useMoveAction>
    const root = document.createElement('div')
    const app = createApp(defineComponent({
      setup() {
        action = useMoveAction()
        return () => h('div')
      },
    }))
    app.provide(routerKey, { push } as never)
    app.mount(root)
    try {
      await expect(action.dragMove('20', [item('1', '电影.mp4')])).resolves.toBe(true)
      const state = backgroundTasks.visibleTasks.value[0]?.state
      expect(state?.status).toBe('succeeded')
      if (state?.status === 'succeeded')
        await state.action?.onClick()
      expect(push).toHaveBeenCalledWith({ name: 'drive', params: { cid: '20' } })
    }
    finally {
      app.unmount()
    }
  })
})

describe('长廊移动', () => {
  const files = ['甲.mp4', '乙.mp4'].map((n, index) => ({ fc: 1, fid: String(index + 1), cid: '10', n } as Share.Entity.FilesItem))
  const scope = { current: () => true, signal: new AbortController().signal }

  function dialog(reason = 'confirm') {
    return { destroy: vi.fn(), closed: Promise.resolve({ reason }) }
  }

  beforeEach(() => {
    mocks.open.mockImplementation(() => dialog())
    mocks.getFileInfo.mockImplementation(({ cid }) => Promise.resolve({
      state: true,
      data: cid === '20'
        ? { file_id: cid, file_name: '目标', file_category: 0, paths: [{ file_id: '10', file_name: '父目录' }] }
        : { file_id: cid, parent_id: cid === '1' ? '20' : '10', file_category: 1 },
    }))
  })

  it('确认清单包含全部文件和目标路径，取消不写入', async () => {
    mocks.open.mockReturnValueOnce(dialog('cancel'))
    await useMoveAction().reviewMove(scope, '10', files, '20')
    const app = createApp({ render: mocks.open.mock.calls[0]![0].content })
    const element = document.createElement('div')
    app.mount(element)
    expect(element.textContent).toContain('2 项')
    expect(element.textContent).toContain('父目录 / 目标（ID 20）')
    expect([...element.querySelectorAll('li')].map(li => li.textContent)).toEqual(['甲.mp4', '乙.mp4'])
    app.unmount()
    expect(mocks.moveFiles).not.toHaveBeenCalled()
  })

  it('目标被删除、会话失效或拖到子目录都不提交', async () => {
    const action = useMoveAction()
    mocks.open.mockImplementationOnce(() => {
      mocks.getFileInfo.mockResolvedValueOnce({ state: false })
      return dialog()
    })
    await action.reviewMove(scope, '10', files, '20')
    let active = true
    mocks.open.mockImplementationOnce(() => {
      active = false
      return dialog()
    })
    await action.reviewMove({ ...scope, current: () => active }, '10', files, '20')
    await action.reviewMove(scope, '0', [{ fc: 0, cid: '10', pid: '0' } as Share.Entity.FilesItem], '20')
    expect(mocks.moveFiles).not.toHaveBeenCalled()
  })

  it.each([1, 2])('第 %i 次查询目标时账号失效，迟到的目标既不重开确认框也不写入', async (attempt) => {
    const session = new AbortController()
    const response = { state: true, data: { file_id: '20', file_name: '目标', file_category: 0 } }
    if (attempt === 2)
      mocks.getFileInfo.mockResolvedValueOnce(response)
    mocks.getFileInfo.mockImplementationOnce(async () => {
      session.abort()
      return response
    })

    await useMoveAction().reviewMove({ ...scope, signal: session.signal }, '10', files, '20')

    expect(mocks.open).toHaveBeenCalledTimes(attempt - 1)
    expect(mocks.moveFiles).not.toHaveBeenCalled()
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it.each([false, true])('整批反馈后按父目录逐项核对，避免重复提交（超时 %s）', async (timeout) => {
    const action = useMoveAction()
    if (timeout)
      mocks.getFilesMoveProgress.mockRejectedValueOnce(new Error('超时'))
    const [result] = await Promise.all([
      action.reviewMove(scope, '10', files, '20'),
      action.reviewMove(scope, '10', files, '20'),
    ])
    expect(mocks.moveFiles).toHaveBeenCalledTimes(1)
    expect(mocks.moveFiles).toHaveBeenCalledWith({ 'pid': '20', 'fid[0]': '1', 'fid[1]': '2', 'move_proid': expect.any(String) })
    expect(result).toEqual({ pid: '20', items: [files[0]] })
    expect(backgroundTasks.visibleTasks.value[0]?.state).toMatchObject({
      status: 'partial',
      summary: timeout ? '移动结果待核对' : '已移动 1 项，1 项失败',
    })
    expect(backgroundTasks.visibleTasks.value[0]?.state).not.toHaveProperty('retry', expect.any(Function))
  })
})
