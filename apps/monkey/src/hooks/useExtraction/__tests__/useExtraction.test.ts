import type { Drive115 } from '@115master/drive115'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createExtraction } from '../index'

function status(unzip_status: number, progress = 0) {
  return { state: true, data: { extract_status: { unzip_status, progress } } }
}

const files = [
  { file_category: 0 as const, file_name: '资料', size: 0, time: '' },
  { file_category: 1 as const, file_name: '说明.txt', size: 1024, time: '' },
]

function setup() {
  const api = {
    getExtractStatus: vi.fn().mockResolvedValue(status(4, 100)),
    startExtract: vi.fn().mockResolvedValue({ state: true, data: { unzip_status: 1 } }),
    getExtractInfo: vi.fn().mockResolvedValue({ state: true, data: { list: files, has_file: 'false', next_marker: '' } }),
    addExtractFile: vi.fn().mockResolvedValue({ state: true, data: { extract_id: 'task' } }),
    getAddExtractProgress: vi.fn().mockResolvedValue({ state: true, data: { percent: 100 } }),
  }
  const extraction = createExtraction(api as unknown as Drive115['extract'], 'pick')
  return { api, extraction }
}

afterEach(() => vi.useRealTimers())

describe('云解压流程', () => {
  it('保存提交结果不明时保留提示，阻止重试造成重复保存', async () => {
    const { api, extraction } = setup()
    await extraction.start()
    api.addExtractFile.mockRejectedValueOnce(new Error('连接已断开'))
    await extraction.save('20')
    expect(extraction.state.error).toContain('请刷新目标目录确认')
    expect(extraction.state.retryable).toBe(false)
    await extraction.retry()
    await extraction.save('20')
    expect(api.addExtractFile).toHaveBeenCalledTimes(1)
    extraction.close()
  })

  it.each(['解压', '保存'])('%s 长时间无结果时停止查询，重试可继续已有任务', async (stage) => {
    vi.useFakeTimers()
    const { api, extraction } = setup()
    if (stage === '解压') {
      api.getExtractStatus.mockResolvedValue(status(0))
      api.startExtract.mockResolvedValue({ state: true, data: { unzip_status: 0 } })
    }
    await extraction.start()
    if (stage === '保存') {
      api.getAddExtractProgress.mockResolvedValue({ state: true, data: { percent: 10 } })
      await extraction.save('20')
    }
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
    expect(extraction.state.error).toContain('超时')
    expect(vi.getTimerCount()).toBe(0)
    api.getExtractStatus.mockResolvedValue(status(4, 100))
    api.getAddExtractProgress.mockResolvedValue({ state: true, data: { percent: 100 } })
    await extraction.retry()
    expect(extraction.state.phase).toBe(stage === '解压' ? 'ready' : 'done')
    expect(stage === '解压' ? api.startExtract : api.addExtractFile).toHaveBeenCalledTimes(1)
    extraction.close()
  })

  it('快速切换目录时只展示最后一次导航的结果', async () => {
    const { api, extraction } = setup()
    await extraction.start()
    let resolve!: (value: unknown) => void
    api.getExtractInfo.mockImplementationOnce(() => new Promise(done => resolve = done))
    const pending = extraction.browse(['旧目录'])
    await extraction.browse(['新目录'])
    resolve({ state: true, data: { list: [], has_file: 'true', next_marker: 'old' } })
    await pending
    expect(extraction.state.path).toEqual(['新目录'])
    expect(extraction.state.items).toEqual(files)
    expect(extraction.state.more).toBe(false)
    extraction.close()
  })

  it('关闭窗口后忽略未返回的列表结果，且不会被再次启动', async () => {
    vi.useFakeTimers()
    const { api, extraction } = setup()
    let resolve!: (value: unknown) => void
    api.getExtractInfo.mockImplementationOnce(() => new Promise(done => resolve = done))
    const pending = extraction.start()
    await vi.advanceTimersByTimeAsync(0)
    extraction.close()
    resolve({ state: true, data: { list: files, has_file: 'false', next_marker: '' } })
    await pending
    await extraction.start()
    expect(extraction.state.phase).toBe('closed')
    expect(extraction.state.items).toEqual([])
    expect(api.getExtractStatus).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['查询', '启动', '列表', '保存'])('%s 接口拒绝请求时显示服务端消息并允许恢复', async (stage) => {
    const { api, extraction } = setup()
    const failure = { state: false, message: '当前账号无解压权限' }
    if (stage === '查询')
      api.getExtractStatus.mockResolvedValueOnce(failure)
    if (stage === '启动') {
      api.getExtractStatus.mockResolvedValueOnce(status(0))
      api.startExtract.mockResolvedValueOnce(failure)
    }
    if (stage === '列表')
      api.getExtractInfo.mockResolvedValueOnce(failure)
    await extraction.start()
    if (stage === '保存') {
      api.addExtractFile.mockResolvedValueOnce(failure)
      await extraction.save('20')
    }
    expect(extraction.state.error).toBe('当前账号无解压权限')
    expect(extraction.state.phase).not.toBe('done')
    expect(extraction.state.retryable).toBe(true)
    await extraction.retry()
    expect(extraction.state.error).toBe('')
    expect(extraction.state.phase).toBe(stage === '保存' ? 'done' : 'ready')
    extraction.close()
  })

  it.each([
    [2, '压缩包异常，无法解压', false],
    [3, '解压失败，请重试', true],
    [7, '不支持此压缩格式', false],
    [99, '未知解压状态（99）', false],
  ])('解压状态 %s 提示明确错误并停止轮询', async (code, message, retryable) => {
    vi.useFakeTimers()
    const { api, extraction } = setup()
    api.getExtractStatus.mockResolvedValueOnce(status(Number(code)))
    await extraction.start()
    expect(extraction.state.phase).toBe('error')
    expect(extraction.state.error).toBe(message)
    expect(extraction.state.retryable).toBe(retryable)
    await vi.advanceTimersByTimeAsync(6000)
    expect(api.getExtractStatus).toHaveBeenCalledTimes(1)
    if (retryable) {
      api.startExtract.mockResolvedValueOnce({ state: true, data: { unzip_status: 4 } })
      await extraction.retry()
      expect(extraction.state.phase).toBe('ready')
    }
    extraction.close()
  })

  it('保存进度查询失败后恢复原任务，不重新提交保存', async () => {
    vi.useFakeTimers()
    const { api, extraction } = setup()
    await extraction.start()
    api.getAddExtractProgress.mockRejectedValueOnce(new Error('网络中断'))
    await extraction.save('20')
    expect(extraction.state.phase).toBe('saving')
    expect(extraction.state.error).toBe('网络中断')
    expect(extraction.state.retryable).toBe(true)
    await extraction.retry()
    expect(extraction.state.phase).toBe('done')
    expect(extraction.state.error).toBe('')
    expect(api.addExtractFile).toHaveBeenCalledTimes(1)
    expect(api.getAddExtractProgress).toHaveBeenLastCalledWith({ extract_id: 'task' })
    extraction.close()
  })

  it('保存当前目录的所选文件和文件夹，阻止重复提交并等到进度完成', async () => {
    vi.useFakeTimers()
    const { api, extraction } = setup()
    await extraction.start()
    await extraction.browse(['资料'])
    extraction.selectAll()
    api.getAddExtractProgress.mockResolvedValueOnce({ state: true, data: { percent: 25 } })
    await extraction.save('20')
    expect(extraction.state.phase).toBe('saving')
    expect(extraction.state.progress).toBe(25)
    expect(api.addExtractFile).toHaveBeenCalledWith({
      pick_code: 'pick',
      paths: '文件/资料',
      to_pid: '20',
      extract_file: ['说明.txt'],
      extract_dir: ['资料'],
    })
    await extraction.save('20')
    await extraction.browse([])
    expect(extraction.state.path).toEqual(['资料'])
    expect(api.addExtractFile).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2000)
    expect(extraction.state.phase).toBe('done')
    expect(extraction.state.progress).toBe(100)
    extraction.close()
  })

  it('目录及新加载条目默认不选中，保留当前目录内手动选择', async () => {
    const { api, extraction } = setup()
    await extraction.start()
    api.getExtractInfo.mockResolvedValueOnce({ state: true, data: { list: [files[1]], has_file: 'true', next_marker: 'page2' } })
    await extraction.browse(['资料', '文档'])
    expect(api.getExtractInfo).toHaveBeenLastCalledWith({ pick_code: 'pick', paths: '文件', file_name: '资料/文档', page_count: 100, next_marker: '' })
    expect(extraction.state.selected.size).toBe(0)
    extraction.toggle(files[1])
    expect([...extraction.state.selected]).toEqual(['1:说明.txt'])
    const extra = { ...files[1], file_name: '补充.txt' }
    api.getExtractInfo.mockResolvedValueOnce({ state: true, data: { list: [extra], has_file: 'false', next_marker: '' } })
    await extraction.loadMore()
    expect(extraction.state.items.map(file => file.file_name)).toEqual(['说明.txt', '补充.txt'])
    expect(extraction.state.more).toBe(false)
    expect([...extraction.state.selected]).toEqual(['1:说明.txt'])
    expect(api.getExtractInfo).toHaveBeenLastCalledWith(expect.objectContaining({ file_name: '资料/文档', next_marker: 'page2' }))
    extraction.selectAll()
    expect(extraction.state.selected.size).toBe(2)
    extraction.selectAll()
    expect(extraction.state.selected.size).toBe(0)
    await extraction.browse([])
    expect(extraction.state.path).toEqual([])
    expect([...extraction.state.selected]).toEqual([])
    extraction.close()
  })

  it('需要密码时暂停轮询，密码错误后可重新提交并继续浏览', async () => {
    vi.useFakeTimers()
    const { api, extraction } = setup()
    api.getExtractStatus.mockResolvedValueOnce(status(6))
    await extraction.start()
    expect(extraction.state.phase).toBe('password')
    await vi.advanceTimersByTimeAsync(6000)
    expect(api.getExtractStatus).toHaveBeenCalledTimes(1)
    api.startExtract.mockResolvedValueOnce({ state: false, message: '密码错误' })
    await extraction.unlock('wrong')
    expect(extraction.state.error).toBe('密码错误')
    expect(extraction.state.phase).toBe('password')
    api.startExtract.mockResolvedValueOnce({ state: true, data: { unzip_status: 4 } })
    await extraction.unlock(' pass word ')
    expect(api.startExtract).toHaveBeenLastCalledWith({ pick_code: 'pick', secret: ' pass word ' })
    expect(extraction.state.phase).toBe('ready')
    expect(extraction.state.error).toBe('')
    extraction.close()
  })

  it('打开未处理压缩包后显示进度，完成时默认不选择并可全部保存', async () => {
    vi.useFakeTimers()
    const { api, extraction } = setup()
    api.getExtractStatus.mockResolvedValueOnce(status(0)).mockResolvedValueOnce(status(1, 65))
    await extraction.start()
    expect(extraction.state.phase).toBe('extracting')
    await vi.advanceTimersByTimeAsync(2000)
    expect(extraction.state.progress).toBe(65)
    await vi.advanceTimersByTimeAsync(2000)
    expect(extraction.state.phase).toBe('ready')
    expect(extraction.state.items).toEqual(files)
    expect([...extraction.state.selected]).toEqual([])
    expect(api.startExtract).toHaveBeenCalledWith({ pick_code: 'pick' })
    await extraction.save('20')
    expect(api.addExtractFile).toHaveBeenCalledWith(expect.objectContaining({ extract_dir: ['资料'], extract_file: ['说明.txt'] }))
    extraction.close()
  })
})

it('默认不选择，全部解压会补齐当前目录的剩余页后保存所有条目', async () => {
  const { api, extraction } = setup()
  api.getExtractInfo.mockResolvedValueOnce({ state: true, data: { list: [files[0]], has_file: 'true', next_marker: 'next' } })
  await extraction.start()
  expect(extraction.state.selected.size).toBe(0)
  api.getExtractInfo.mockResolvedValueOnce({ state: true, data: { list: [files[1]], has_file: 'false', next_marker: '' } })
  await extraction.save('20')
  expect(api.addExtractFile).toHaveBeenCalledWith(expect.objectContaining({ extract_dir: ['资料'], extract_file: ['说明.txt'] }))
  expect(extraction.state.phase).toBe('done')
  extraction.close()
})

it('全部解压补页失败时不提交部分内容，补页完成后才允许完整保存', async () => {
  const { api, extraction } = setup()
  api.getExtractInfo.mockResolvedValueOnce({ state: true, data: { list: [files[0]], has_file: 'true', next_marker: 'next' } })
  await extraction.start()
  api.getExtractInfo.mockRejectedValueOnce(new Error('分页失败'))
  await extraction.save('20')
  expect(extraction.state.error).toBe('分页失败')
  expect(api.addExtractFile).not.toHaveBeenCalled()
  api.getExtractInfo.mockResolvedValueOnce({ state: true, data: { list: [files[1]], has_file: 'false', next_marker: '' } })
  await extraction.retry()
  await extraction.save('20')
  expect(api.addExtractFile).toHaveBeenCalledWith(expect.objectContaining({ extract_dir: ['资料'], extract_file: ['说明.txt'] }))
  extraction.close()
})

it('已选择时只保存所选条目，不额外加载后续页', async () => {
  const { api, extraction } = setup()
  api.getExtractInfo.mockResolvedValueOnce({ state: true, data: { list: files, has_file: 'true', next_marker: 'next' } })
  await extraction.start()
  extraction.toggle(files[1])
  await extraction.save('20')
  expect(api.getExtractInfo).toHaveBeenCalledTimes(1)
  expect(api.addExtractFile).toHaveBeenCalledWith(expect.objectContaining({ extract_dir: [], extract_file: ['说明.txt'] }))
  extraction.close()
})

it('全部解压补页期间关闭窗口，不提交保存任务', async () => {
  const { api, extraction } = setup()
  api.getExtractInfo.mockResolvedValueOnce({ state: true, data: { list: [files[0]], has_file: 'true', next_marker: 'next' } })
  await extraction.start()
  let resolve!: (value: unknown) => void
  api.getExtractInfo.mockImplementationOnce(() => new Promise(done => resolve = done))
  const pending = extraction.save('20')
  extraction.close()
  resolve({ state: true, data: { list: [files[1]], has_file: 'false', next_marker: '' } })
  await pending
  expect(api.addExtractFile).not.toHaveBeenCalled()
  expect(extraction.state.phase).toBe('closed')
})
