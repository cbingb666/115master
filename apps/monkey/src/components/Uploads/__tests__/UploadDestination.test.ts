// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createDestination } from '@/uploads/destination'
import UploadDropzone from '../UploadDropzone.vue'
import UploadPanel from '../UploadPanel.vue'

let app: ReturnType<typeof createApp> | undefined
afterEach(() => {
  app?.unmount()
  document.body.replaceChildren()
})

it('uses the same current or explicitly selected directory for picking and dropping files', async () => {
  const destination = createDestination()
  destination.current.value = { cid: '42', label: '根目录 / 工作' }
  const host = document.createElement('div')
  document.body.appendChild(host)
  app = createApp({ render: () => h(UploadDropzone, { destination: destination.value.value!.label }, {
    default: () => h(UploadPanel, { tasks: [], destination: destination.value.value!.label, customTarget: !!destination.selected.value, onFollow: () => destination.selected.value = null }),
  }) })
  app.mount(host)
  expect(host.textContent).toContain('新增文件上传到：根目录 / 工作')
  destination.selected.value = { cid: '43', label: '根目录 / 归档' }
  destination.current.value = { cid: '44', label: '根目录 / 生活' }
  await nextTick()
  expect(host.textContent).toContain('新增文件上传到：根目录 / 归档')
  const drag = new Event('dragenter', { bubbles: true, cancelable: true })
  Object.defineProperty(drag, 'dataTransfer', { value: { types: ['Files'] } })
  host.querySelector('[aria-label="文件上传拖放区域"]')!.dispatchEvent(drag)
  await nextTick()
  expect(host.textContent).toContain('上传到 根目录 / 归档')
  const follow = Array.from(host.querySelectorAll('button')).find(button => button.textContent?.includes('跟随当前目录'))
  expect(follow).toBeTruthy()
  follow!.click()
  await nextTick()
  expect(host.textContent).toContain('新增文件上传到：根目录 / 生活')
  expect(host.textContent).toContain('上传到 根目录 / 生活')
})
