// @vitest-environment jsdom

import { getByRole } from '@testing-library/dom'
import { expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import TransferEntry from '../TransferEntry'

it('列表操作随目录变化，保留末级名称和完整路径，分别回传当前目录来源', async () => {
  const destination = ref({ cid: '42', label: '全部文件 / 旅行 / 京都' })
  const onUpload = vi.fn()
  const onOffline = vi.fn()
  const root = document.createElement('div')
  const app = createApp(() => h(TransferEntry, { source: 'current', destination: destination.value, onUpload, onOffline }))
  document.body.append(root)
  app.mount(root)
  try {
    getByRole(root, 'button', { name: '上传', description: '当前目录，全部文件 / 旅行 / 京都' }).click()
    expect(onUpload).toHaveBeenCalledExactlyOnceWith('current')
    expect(onOffline).not.toHaveBeenCalled()

    destination.value = { cid: '43', label: '全部文件 / 旅行 / 关西 / 大阪' }
    await nextTick()
    expect(root.textContent).toContain('当前目录大阪')
    expect(root.textContent).not.toContain('京都')
    getByRole(root, 'button', { name: '离线下载', description: '当前目录，全部文件 / 旅行 / 关西 / 大阪' }).click()
    expect(onOffline).toHaveBeenCalledExactlyOnceWith('current')
    expect(onUpload).toHaveBeenCalledTimes(1)
  }
  finally {
    app.unmount()
    root.remove()
  }
})
