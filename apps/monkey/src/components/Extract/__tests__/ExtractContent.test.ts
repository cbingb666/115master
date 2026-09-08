// @vitest-environment jsdom
import type { Drive115 } from '@115master/drive115'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createExtraction } from '@/hooks/useExtraction'
import ExtractContent from '../ExtractContent.vue'

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  document.body.innerHTML = ''
})

it('选择文件后才能保存，展示真实流程的完成反馈', async () => {
  const api = {
    getExtractStatus: vi.fn().mockResolvedValue({ state: true, data: { extract_status: { unzip_status: 4, progress: 100 } } }),
    getExtractInfo: vi.fn().mockResolvedValue({ state: true, data: {
      list: [{ file_name: '说明.txt', file_category: 1, size: 1024, time: '' }],
      has_file: 'false',
      next_marker: '',
    } }),
    addExtractFile: vi.fn().mockResolvedValue({ state: true, data: { extract_id: 'task' } }),
    getAddExtractProgress: vi.fn().mockResolvedValue({ state: true, data: { percent: 100 } }),
  }
  const extraction = createExtraction(api as unknown as Drive115['extract'], 'pick')
  await extraction.start()
  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({
    render: () => h(ExtractContent, {
      name: '资料.zip',
      state: extraction.state,
      onToggle: extraction.toggle,
      onSelectAll: extraction.selectAll,
      onSave: () => extraction.save('20'),
    }),
  })
  app.mount(host)
  const save = host.querySelector<HTMLButtonElement>('[data-app-extract-save]')!
  expect(save.disabled).toBe(true)
  host.querySelector<HTMLInputElement>('input[aria-label="选择 说明.txt"]')!.click()
  await nextTick()
  expect(save.disabled).toBe(false)
  save.click()
  await vi.waitFor(() => expect(host.textContent).toContain('已保存到网盘'))
  expect(api.addExtractFile).toHaveBeenCalledWith(expect.objectContaining({ to_pid: '20', extract_file: ['说明.txt'] }))
  extraction.close()
})
