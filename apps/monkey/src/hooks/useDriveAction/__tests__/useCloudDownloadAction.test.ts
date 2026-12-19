// @vitest-environment jsdom

import type { TransferTarget } from '@/components/TransferDestination/target'
import { createModalService, createToastService, ModalHost, PopupHost, ToastHost } from '@115master/ui'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref } from 'vue'
import { useCloudDownloadAction } from '../useCloudDownloadAction'

const pick = vi.hoisted(() => vi.fn())
const destinationIssue = vi.hoisted(() => vi.fn())
vi.mock('@/transfers/destination', () => ({ destinationIssue }))
vi.mock('@/components/FileBroswer/useFileBrowserDialog', () => ({ useFileBrowserDialog: () => ({ pick }) }))

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), request: vi.fn() }))
const flyBadge = vi.hoisted(() => vi.fn())
vi.hoisted(() => vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null))
vi.mock('assjs', () => ({ default: class { destroy() {} } }))
vi.mock('@115master/ui', async original => ({
  ...await original<typeof import('@115master/ui')>(),
  flyBadge,
}))
vi.mock('@/utils/drive115Instance', async () => {
  const { Crypto115, Drive115 } = await import('@115master/drive115')
  return { drive115: new Drive115({ fetchRequest: http, proApiRequest: http, crypto115: new Crypto115() }) }
})

vi.mock('$', async original => ({
  ...await original<typeof import('$')>(),
  GM_getValue: vi.fn(),
  GM_setValue: vi.fn(),
}))

const apps: ReturnType<typeof createApp>[] = []
const torrent = {
  state: true,
  info_hash: 'bt-hash',
  torrent_name: '测试影片',
  file_size: 4096,
  file_count: 3,
  torrent_filelist_web: [
    { path: '影片.mp4', size: 2048, wanted: 1 },
    { path: '说明.txt', size: 1024, wanted: 0 },
    { path: '字幕.srt', size: 1024, wanted: 1 },
  ],
}
const response = (data: unknown) => new Response(JSON.stringify(data))

beforeEach(() => {
  vi.resetAllMocks()
  http.get.mockImplementation(async (url: string, options: { params?: { ac: string } }) => response(options.params?.ac === 'torrent'
    ? torrent
    : url.includes('/space')
      ? { state: true, sign: 'server-sign', time: 1234567890 }
      : url.includes('my.115.com')
        ? { state: true, data: { uid: '123' } }
        : { state: true, surplus: 10, count: 20, data: [] }))
  http.post.mockImplementation(async (url: string) => {
    if (url.includes('sampleinitupload'))
      return response({ object: 'key', host: 'https://example.oss-cn-shenzhen.aliyuncs.com', policy: 'policy', accessid: 'id', signature: 'signature', callback: 'callback' })
    return response({ state: true, info_hash: 'bt-hash', result: [{ state: true, url: 'magnet:?xt=urn:btih:existing' }] })
  })
  http.request.mockResolvedValue(response({ state: true, data: { file_id: '7', pick_code: 'uploaded-pickcode', sha1: 'file-sha1' } }))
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
  vi.unstubAllGlobals()
})

async function mount(target?: TransferTarget, signal?: AbortSignal) {
  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  const child = defineComponent({
    setup() {
      const action = useCloudDownloadAction()
      const outcome = ref('未完成')
      return () => h('div', [
        h('button', { onClick: async () => { outcome.value = String(await action.cloudDownload(target ?? '42', [{ cid: '42', name: '', aid: '1', pid: '0', p_cid: '0', isp: '', iss: '', fv: '', fvs: '' }], '', signal)) } }, '打开云下载'),
        h('output', outcome.value),
      ])
    },
  })
  const root = document.createElement('div')
  document.body.append(root)
  const toastService = createToastService()
  const app = createApp({ render: () => h(PopupHost, null, { default: () => h(ToastHost, { service: toastService }, { default: () => h(ModalHost, { service }, { default: () => h(child) }) }) }) })
  app.use(createPinia())
  app.mount(root)
  apps.push(app)
  button('打开云下载').click()
  await vi.waitFor(() => expect(document.querySelector('dialog[open]')).not.toBeNull())
}

function button(name: string) {
  const found = [...document.querySelectorAll('button')].find(item => item.getAttribute('aria-label') === name || item.textContent?.trim() === name)
  expect(found, `按钮：${name}`).toBeDefined()
  return found!
}

async function select(name = 'example.torrent') {
  await vi.waitFor(() => expect(document.querySelector('input[type=file]')).not.toBeNull())
  const input = document.querySelector<HTMLInputElement>('input[type=file]')!
  Object.defineProperty(input, 'files', { configurable: true, value: [new File(['torrent'], name)] })
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

it('上传种子后选择原清单中的文件并下载到指定目录', async () => {
  await mount()
  await select()
  await vi.waitFor(() => expect(document.body.textContent).toContain('字幕.srt'))
  expect(http.get.mock.calls.find(([, options]) => options.params?.ac === 'torrent')?.[1].params).toMatchObject({
    sha1: 'file-sha1',
  })
  const checkbox = document.querySelector<HTMLInputElement>('input[aria-label="下载 影片.mp4"]')!
  checkbox.click()
  button('开始下载').click()
  await vi.waitFor(() => expect(document.querySelector('output')?.textContent).toBe('true'))
  expect(http.post.mock.calls.find(([, options]) => options.data?.ac === 'add_task_bt')?.[1].data).toMatchObject({
    info_hash: 'bt-hash',
    wanted: '2',
    savepath: '测试影片',
    wp_path_id: '42',
  })
  expect(flyBadge).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    target: '[data-offline-task-button]',
    surface: '[data-offline-task-shell]',
    badge: '[data-task-badge]',
    count: 1,
  }))
  expect(document.body.textContent).toContain('成功添加 1 个离线任务')
})

it.each(['取消', '移除并重新选择种子'])('%s后不继续解析旧上传结果', async (action) => {
  let finish!: (response: Response) => void
  const uploaded = response({ state: true, data: { file_id: '7', pick_code: 'old-pickcode', sha1: 'old-sha1' } })
  http.request.mockImplementationOnce(() => new Promise<Response>(resolve => finish = resolve))
  await mount()
  await select()
  await vi.waitFor(() => expect(http.request).toHaveBeenCalledOnce())
  if (action === '取消') {
    button('取消').click()
    await vi.waitFor(() => expect(document.querySelector('output')?.textContent).toBe('false'))
  }
  else {
    button('移除种子').click()
    await select('new.torrent')
  }
  expect(http.request.mock.calls[0][1].signal?.aborted).toBe(true)
  finish(uploaded)
  await vi.waitFor(() => expect(uploaded.bodyUsed).toBe(true))
  expect(http.get.mock.calls.some(([, options]) => options.params?.sha1 === 'old-sha1')).toBe(false)
  expect(http.post.mock.calls.some(([, options]) => options.data?.ac === 'add_task_bt')).toBe(false)
  if (action === '移除并重新选择种子') {
    await vi.waitFor(() => expect(document.body.textContent).toContain('字幕.srt'))
    expect(document.body.textContent).toContain('new.torrent')
  }
})

it('解析失败后复用已上传的种子，重试成功前不提交任务', async () => {
  const get = http.get.getMockImplementation()!
  let failed = false
  http.get.mockImplementation(async (...args) => {
    if (args[1].params?.ac === 'torrent' && !failed) {
      failed = true
      return response({ state: false, error_msg: '暂时无法解析' })
    }
    return get(...args)
  })
  await mount()
  await select()
  await vi.waitFor(() => expect(document.querySelector('[data-ui-toast][data-ui-toast-type="error"]')?.textContent).toContain('暂时无法解析'))
  button('重新解析').click()
  await vi.waitFor(() => expect(document.body.textContent).toContain('字幕.srt'))
  expect(http.request).toHaveBeenCalledOnce()
  expect(http.get.mock.calls.filter(([, options]) => options.params?.ac === 'torrent')).toHaveLength(2)
  expect(http.post.mock.calls.some(([, options]) => options.data?.ac === 'add_task_bt')).toBe(false)
})

it.each(['notes.txt', 'empty.torrent'])('拒绝非种子或空文件：%s', async (name) => {
  await mount()
  await vi.waitFor(() => expect(document.querySelector('input[type=file]')).not.toBeNull())
  const input = document.querySelector<HTMLInputElement>('input[type=file]')!
  Object.defineProperty(input, 'files', { value: [new File(name === 'empty.torrent' ? [] : ['text'], name)] })
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await vi.waitFor(() => expect(document.querySelector('[role=alert]')?.textContent).toContain(name === 'empty.torrent' ? '空文件' : '.torrent'))
  expect(http.request).not.toHaveBeenCalled()
  expect(http.get.mock.calls.some(([, options]) => options.params?.ac === 'torrent')).toBe(false)
})

it('提交结果不明时先核对任务，发现已创建则不重复提交', async () => {
  const get = http.get.getMockImplementation()!
  http.get.mockImplementation(async (...args) => {
    if (args[0].includes('/space'))
      return new Response('undefined action!')
    if (args[1].params?.ac === 'task_lists')
      return response({ state: true, page_count: 1, tasks: [{ info_hash: 'bt-hash' }] })
    return get(...args)
  })
  const post = http.post.getMockImplementation()!
  http.post.mockImplementation(async (...args) => {
    if (args[1].data?.ac === 'add_task_bt')
      throw new Error('请求超时')
    return post(...args)
  })
  await mount()
  await select()
  await vi.waitFor(() => expect(document.body.textContent).toContain('字幕.srt'))
  button('开始下载').click()
  await vi.waitFor(() => expect(document.querySelector('[role=alert]')?.textContent).toContain('结果未确认'))
  button('开始下载').click()
  await vi.waitFor(() => expect(document.querySelector('output')?.textContent).toBe('true'))
  expect(http.post.mock.calls.filter(([, options]) => options.data?.ac === 'add_task_bt')).toHaveLength(1)
  expect(http.get.mock.calls.filter(([, options]) => options.params?.ac === 'task_lists')).toEqual([
    ['https://clouddownload.115.com/web/', { params: { ac: 'task_lists', page: 1 }, credentials: 'include' }],
  ])
  expect(http.request).toHaveBeenCalledOnce()
})

it.each(['清空选择', '空目录名', '父级路径'])('提交前校验%s并保留种子清单', async (scenario) => {
  await mount()
  await select()
  await vi.waitFor(() => expect(document.body.textContent).toContain('字幕.srt'))
  if (scenario === '清空选择') {
    button('清空').click()
  }
  else {
    const label = [...document.querySelectorAll('label')].find(label => label.textContent?.includes('下载文件夹名称'))!
    const input = label.querySelector('input')!
    input.value = scenario === '空目录名' ? '  ' : '../outside'
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  button('开始下载').click()
  await vi.waitFor(() => expect(document.querySelector('[role=alert]')?.textContent).toContain(scenario === '清空选择' ? '至少选择一个文件' : '文件夹名称'))
  expect(document.body.textContent).toContain('字幕.srt')
  expect(http.post.mock.calls.some(([, options]) => options.data?.ac === 'add_task_bt')).toBe(false)
})

it('取消原生种子文件选择时保留云下载弹窗和两个输入入口', async () => {
  await mount()
  const input = document.querySelector('input[type=file]')!
  input.dispatchEvent(new Event('cancel', { bubbles: true }))
  await nextTick()
  await nextTick()
  expect(document.querySelector('dialog')?.getAttribute('data-ui-modal-state')).toBe('open')
  expect(document.querySelector('output')?.textContent).toBe('未完成')
  expect(document.querySelector('textarea')?.value).toBe('')
  expect(document.querySelector('input[type=file]')).not.toBeNull()
})

it('选中种子后隐藏链接区域，移除种子后恢复链接输入', async () => {
  await mount()
  await select()
  await nextTick()
  expect(document.querySelector('textarea')).toBeNull()
  await vi.waitFor(() => expect(document.body.textContent).toContain('字幕.srt'))
  button('移除种子').click()
  await nextTick()
  expect(document.querySelector('textarea')?.value).toBe('')
  expect(document.querySelector('input[type=file]')).not.toBeNull()
})

it('已有种子清单时关闭文件选择入口，移除种子后仍可提交链接', async () => {
  await mount()
  await select()
  await vi.waitFor(() => expect(document.body.textContent).toContain('字幕.srt'))
  expect(document.querySelector('input[type=file]')).toBeNull()
  expect(document.querySelector('dialog')?.getAttribute('data-ui-modal-state')).toBe('open')
  expect(document.querySelector<HTMLInputElement>('input[aria-label="下载 字幕.srt"]')?.checked).toBe(true)
  expect(document.querySelector('textarea')).toBeNull()
  button('移除种子').click()
  await nextTick()
  const textarea = document.querySelector('textarea')!
  textarea.value = 'magnet:?xt=urn:btih:existing'
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
  expect(document.body.textContent).not.toContain('字幕.srt')
  button('开始下载').click()
  await vi.waitFor(() => expect(document.querySelector('output')?.textContent).toBe('true'))
  expect(http.post.mock.calls.some(([, options]) => options.data?.ac === 'add_task_bt')).toBe(false)
})

it('自动上传失败后保留种子文件并可重试', async () => {
  http.request.mockRejectedValueOnce(new Error('上传连接中断'))
  await mount()
  await select()
  await vi.waitFor(() => expect(document.querySelector('[role=alert]')?.textContent).toContain('上传连接中断'))
  button('重试上传').click()
  await vi.waitFor(() => expect(document.body.textContent).toContain('字幕.srt'))
  expect(document.querySelector('textarea')).toBeNull()
  expect(document.body.textContent).toContain('example.torrent')
  expect(http.request).toHaveBeenCalledTimes(2)
})

it('输入链接后隐藏种子区域，清空链接后恢复种子选择', async () => {
  await mount()
  const textarea = document.querySelector('textarea')!
  textarea.value = 'magnet:?xt=urn:btih:existing'
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  expect(document.querySelector('input[type=file]')).toBeNull()
  textarea.value = '  '
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  expect(document.querySelector('input[type=file]')).not.toBeNull()
  textarea.value = 'magnet:?xt=urn:btih:existing'
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  button('开始下载').click()
  await vi.waitFor(() => expect(document.querySelector('output')?.textContent).toBe('true'))
  expect(http.request).not.toHaveBeenCalled()
  expect(http.post.mock.calls.some(([, options]) => options.data?.ac === 'add_task_bt')).toBe(false)
  expect(http.post.mock.calls.find(([, options]) => options.data?.ac === 'add_task_urls')?.[1].data).toMatchObject({
    'url[0]': 'magnet:?xt=urn:btih:existing',
  })
})

it('旧签名及提交路由返回 undefined action 时，仍通过当前云下载路由创建磁力链接任务', async () => {
  const get = http.get.getMockImplementation()!
  http.get.mockImplementation(async (...args) => args[0].includes('/space') ? new Response('undefined action!') : get(...args))
  http.post.mockImplementation(async (url, options) => url === 'https://clouddownload.115.com/web/' && options.data?.ac === 'add_task_urls'
    ? response({ state: true, result: [{ state: true, url: options.data['url[0]'] }] })
    : new Response('undefined action!'))
  await mount()
  const textarea = document.querySelector('textarea')!
  textarea.value = 'magnet:?xt=urn:btih:existing&dn=测试文件'
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
  button('开始下载').click()
  await vi.waitFor(() => expect(document.querySelector('output')?.textContent).toBe('true'))
  expect(document.body.textContent).toContain('成功添加 1 个离线任务')
  expect(http.post).toHaveBeenCalledExactlyOnceWith('https://clouddownload.115.com/web/', {
    data: {
      'url[0]': 'magnet:?xt=urn:btih:existing&dn=测试文件',
      'wp_path_id': '42',
      'ac': 'add_task_urls',
    },
    credentials: 'include',
  })
  expect(http.get.mock.calls.some(([url]) => url.includes('/space'))).toBe(false)
})

it('链接任务创建失败时在原离线下载弹窗内提示错误', async () => {
  http.post.mockResolvedValueOnce(response({ state: false, message: '下载链接已失效' }))
  await mount()
  const dialog = document.querySelector<HTMLDialogElement>('dialog[open]')!
  const textarea = dialog.querySelector('textarea')!
  textarea.value = 'https://example.com/expired'
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
  button('开始下载').click()
  await vi.waitFor(() => expect(document.querySelector('[data-ui-toast][data-ui-toast-type="error"]')?.textContent).toContain('下载链接已失效'))
  expect(flyBadge).not.toHaveBeenCalled()
  expect(dialog.querySelector('.app-cloud-download [role=alert]')).toBeNull()
  expect(document.querySelectorAll('dialog[open]')).toHaveLength(1)
  expect(document.querySelector('output')?.textContent).toBe('未完成')
})

it('链接创建失败后可使用当前云下载接口重试，无需旧签名', async () => {
  http.post.mockResolvedValueOnce(response({ state: false, message: '服务暂不可用' }))
  await mount()
  const textarea = document.querySelector('textarea')!
  textarea.value = 'magnet:?xt=urn:btih:existing'
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
  button('开始下载').click()
  await vi.waitFor(() => expect(document.querySelector('[role=alert]')?.textContent).toContain('服务暂不可用'))
  expect(textarea.value).toBe('magnet:?xt=urn:btih:existing')
  button('开始下载').click()
  await vi.waitFor(() => expect(document.querySelector('output')?.textContent).toBe('true'))
  expect(http.post.mock.calls.filter(([, options]) => options.data?.ac === 'add_task_urls')).toHaveLength(2)
  expect(http.get.mock.calls.some(([url]) => url.includes('/space'))).toBe(false)
})

it('部分链接创建失败时仅保留失败链接供重试', async () => {
  http.post.mockResolvedValueOnce(response({
    state: true,
    result: [
      { state: true, url: 'https://example.com/created' },
      { state: false, url: 'https://example.com/failed', error_msg: '链接格式错误' },
    ],
  }))
  await mount()
  const dialog = document.querySelector<HTMLDialogElement>('dialog[open]')!
  const textarea = dialog.querySelector('textarea')!
  textarea.value = 'https://example.com/created\nhttps://example.com/failed'
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
  button('开始下载').click()
  await vi.waitFor(() => expect(document.querySelector('[data-ui-toast][data-ui-toast-type="warning"]')?.textContent?.trim()).toBe('已添加 1/2 个任务。失败原因：链接格式错误'))
  expect(flyBadge).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    target: '[data-offline-task-button]',
    surface: '[data-offline-task-shell]',
    badge: '[data-task-badge]',
    count: 1,
  }))
  expect(textarea.value).toBe('https://example.com/failed')
  expect(document.querySelectorAll('dialog[open]')).toHaveLength(1)
  button('取消').click()
  await vi.waitFor(() => expect(document.querySelector('output')?.textContent).toBe('true'))
})

it('链接请求异常时在原离线下载弹窗内提示错误', async () => {
  http.post.mockRejectedValueOnce(new Error('网络连接中断'))
  await mount()
  const dialog = document.querySelector<HTMLDialogElement>('dialog[open]')!
  const textarea = dialog.querySelector('textarea')!
  textarea.value = 'https://example.com/interrupted'
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
  button('开始下载').click()
  await vi.waitFor(() => expect(document.querySelector('[data-ui-toast][role="alert"]')?.textContent).toContain('添加离线任务失败：网络连接中断'))
  expect(document.querySelectorAll('dialog[open]')).toHaveLength(1)
})

it.each([
  'not-a-download-link',
  'https://',
  'https://exa mple.com/file',
  'javascript:alert(1)',
  'magnet:?dn=missing-hash',
  'ed2k://invalid',
  'https://example.com/valid\nnot-a-download-link',
])('无效链接 %j 保留输入并提示，不提交任何任务', async (value) => {
  await mount()
  const dialog = document.querySelector<HTMLDialogElement>('dialog[open]')!
  const input = dialog.querySelector('textarea')!
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  button('开始下载').click()
  await vi.waitFor(() => expect(document.querySelector('[data-ui-toast][role="alert"]')?.textContent).toContain('下载链接格式不正确'))
  expect(input.value).toBe(value)
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toContain('下载链接格式不正确')
  expect(http.post).not.toHaveBeenCalled()
  expect(http.get.mock.calls.some(([url]) => url.includes('/space'))).toBe(false)
  input.value = 'https://example.com/corrected'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  button('开始下载').click()
  await vi.waitFor(() => expect(document.querySelector('output')?.textContent).toBe('true'))
  expect(http.post.mock.calls.find(([, options]) => options.data?.ac === 'add_task_urls')?.[1].data)
    .toMatchObject({ 'url[0]': 'https://example.com/corrected' })
})

it('格式错误的位置保留原始输入行号，包括空行', async () => {
  await mount()
  const input = document.querySelector('textarea')!
  input.value = 'https://example.com/valid\n\nnot-a-download-link'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  button('开始下载').click()
  await vi.waitFor(() => expect(document.querySelector('[role=alert]')?.textContent).toContain('第 3 行下载链接格式不正确'))
  expect(http.post).not.toHaveBeenCalled()
})

it.each([
  'https://example.com/file',
  'http://example.com/file',
  'ftp://example.com/file',
  'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567',
  'magnet:?xt=urn:btmh:12200123456789abcdef',
  'ed2k://|file|example.zip|1234|0123456789abcdef0123456789abcdef|/',
])('支持的下载链接 %s 可以提交', async (value) => {
  await mount()
  const input = document.querySelector('textarea')!
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  button('开始下载').click()
  await vi.waitFor(() => expect(document.querySelector('output')?.textContent).toBe('true'))
  expect(http.post.mock.calls.find(([, options]) => options.data?.ac === 'add_task_urls')?.[1].data)
    .toMatchObject({ 'url[0]': value })
})

it('服务器返回非 JSON 时显示可理解的错误并保留链接', async () => {
  http.post.mockResolvedValueOnce(new Response('undefined action!'))
  await mount()
  const input = document.querySelector('textarea')!
  input.value = 'https://example.com/file'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  button('开始下载').click()
  await vi.waitFor(() => expect(document.querySelector('[role=alert]')?.textContent).toContain('服务器返回了无法识别的响应，请稍后重试'))
  expect(document.querySelector('[role=alert]')?.textContent).not.toMatch(/Unexpected token|JSON|undefined action/)
  expect(input.value).toBe('https://example.com/file')
})

it('剪贴板读取未完成时选择种子，迟到的链接不会隐藏种子或一并提交', async () => {
  let finish!: (value: string) => void
  vi.stubGlobal('navigator', { clipboard: { readText: () => new Promise<string>(resolve => finish = resolve) } })
  await mount()
  button('粘贴链接').click()
  await select()
  finish('magnet:?xt=urn:btih:late')
  await vi.waitFor(() => expect(document.body.textContent).toContain('字幕.srt'))
  expect(document.querySelector('textarea')).toBeNull()
  button('开始下载').click()
  await vi.waitFor(() => expect(document.querySelector('output')?.textContent).toBe('true'))
  expect(http.post.mock.calls.filter(([, options]) => options.data?.ac === 'add_task_bt')).toHaveLength(1)
  expect(http.post.mock.calls.some(([, options]) => options.data?.ac === 'add_task_urls')).toBe(false)
})

it('底部操作栏显示剩余配额百分比，展开后可查看数量和购买配额', async () => {
  let finish!: (result: Response) => void
  const quotaResponse = new Promise<Response>(resolve => finish = resolve)
  const get = http.get.getMockImplementation()!
  http.get.mockImplementation((...args) => args[1].params?.ac === 'get_quota_package_info' ? quotaResponse : get(...args))
  await mount()
  const dialog = document.querySelector<HTMLDialogElement>('dialog[open]')!
  const footer = dialog.querySelector('footer')!
  const progress = footer.querySelector('progress')!
  expect(progress.value).toBe(0)
  expect(button('本月剩余配额 未知').textContent).toMatch(/^配额\s*—$/)

  finish(response({ state: true, surplus: 10, count: 21 }))
  await vi.waitFor(() => expect(progress.value).toBe(48))
  const trigger = button('本月剩余配额 48%')
  expect(footer.contains(trigger)).toBe(true)
  expect(footer.querySelectorAll('progress')).toHaveLength(1)
  expect(footer.textContent).toMatch(/保存到.*配额\s*48%.*取消/)
  expect(dialog.querySelector('a[href*="vip.115.com"]')).toBeNull()

  const input = dialog.querySelector('textarea')!
  input.focus()
  trigger.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }))
  await vi.waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe('true'))
  const panel = dialog.querySelector('[role="dialog"][aria-label="本月配额"]')!
  const link = panel.querySelector('a')!
  expect(panel.textContent).toContain('本月配额：剩 10 / 总 21 个')
  expect(document.activeElement).toBe(input)
  expect(link.href).toBe('https://vip.115.com/?c=601')
  expect(link.target).toBe('_blank')
  expect(link.relList.contains('noopener')).toBe(true)

  trigger.click()
  await vi.waitFor(() => expect(document.activeElement).toBe(link))
  link.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  await nextTick()
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(trigger)
  expect(dialog.open).toBe(true)
})

async function enterLink() {
  const textarea = document.querySelector('textarea')!
  textarea.value = 'https://example.invalid/photo.jpg'
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  return textarea
}

it('列表根目录不替换成最近保存，取消改存或恢复当前目录后仍然提交到根', async () => {
  const get = http.get.getMockImplementation()!
  http.get.mockImplementation((url, options) => url.includes('/offine/downpath')
    ? response({ state: true, data: [{ file_id: '9', file_name: '最近保存' }] })
    : get(url, options))
  await mount({ source: 'current', cid: '0', path: [] })
  expect(button('开始下载').disabled).toBe(true)
  const input = await enterLink()
  pick.mockResolvedValueOnce(false)
  button('选择保存目录，当前：全部文件').click()
  await nextTick()
  expect(document.body.textContent).toContain('当前目录')
  pick.mockResolvedValueOnce({ cid: '8', path: [{ cid: '8', name: '待整理' }] })
  button('选择保存目录，当前：全部文件').click()
  await vi.waitFor(() => expect(document.body.textContent).toContain('仅本次'))
  button('恢复当前目录').click()
  await nextTick()
  expect(document.body.textContent).not.toContain('仅本次')
  expect(input.value).toBe('https://example.invalid/photo.jpg')
  button('开始下载').click()
  await vi.waitFor(() => expect(document.querySelector('output')?.textContent).toBe('true'))
  expect(http.post.mock.calls[0]![1].data.wp_path_id).toBe('0')
})

it('离线提交前权限变化时保留链接并要求重新选择目录', async () => {
  await mount({ source: 'global', cid: '8', path: [{ cid: '8', name: '收件箱' }] })
  const input = await enterLink()
  destinationIssue.mockResolvedValueOnce({ kind: 'denied', message: '无权写入该目录' })
  button('开始下载').click()
  await vi.waitFor(() => expect(document.body.textContent).toContain('无权写入该目录'))
  expect(input.value).toBe('https://example.invalid/photo.jpg')
  expect(button('开始下载').disabled).toBe(true)
  expect(http.post).not.toHaveBeenCalled()
})

it('展开长路径、临时改存、失败重试后重新打开仍取全局默认', async () => {
  const path = ['全部文件', '旅行', '京都', '秋季', '红叶季精选'].map((name, index) => ({ cid: String(index), name }))
  await mount({ source: 'global', cid: '4', path })
  const input = await enterLink()
  button('展开完整路径').click()
  await nextTick()
  expect(document.body.textContent).toContain('全部文件 › 旅行 › 京都 › 秋季')
  expect(document.body.textContent).toContain('红叶季精选')
  pick.mockResolvedValueOnce({ cid: '8', path: [{ cid: '8', name: '待整理' }] })
  button('选择保存目录，当前：红叶季精选').click()
  await vi.waitFor(() => expect(document.body.textContent).toContain('仅本次'))
  http.post.mockResolvedValueOnce(response({ state: false, message: '网络暂不可用' }))
  button('开始下载').click()
  await vi.waitFor(() => expect(document.body.textContent).toContain('已保留内容和目录'))
  expect(input.value).toBe('https://example.invalid/photo.jpg')
  expect(document.body.textContent).toContain('待整理')
  button('重试').click()
  await vi.waitFor(() => expect(document.querySelector('output')?.textContent).toBe('true'))
  expect(http.post.mock.calls.map(([, options]) => options.data.wp_path_id)).toEqual(['8', '8'])
  button('打开云下载').click()
  await vi.waitFor(() => expect(document.querySelector('dialog[open]')?.textContent).toContain('红叶季精选'))
  expect(document.querySelector('dialog[open] textarea')).toHaveProperty('value', '')
})

it.each([
  { source: 'current', cid: null, error: '此页面没有唯一的保存目录' },
  { source: 'global', cid: null, error: '尚未设置全局默认目录' },
  { source: 'global', cid: '8', error: '默认目录已失效' },
  { source: 'current', cid: '8', error: '无权写入当前目录' },
] as const)('$error 时禁止提交和上传种子，选定有效目录后仅提交到选择的目录', async ({ source, cid, error }) => {
  await mount({ source, cid, path: [], error: cid ? error : undefined })
  expect(document.body.textContent).toContain(error)
  expect(button('选择种子文件').disabled).toBe(true)
  await enterLink()
  expect(button('开始下载').disabled).toBe(true)
  expect(http.post).not.toHaveBeenCalled()
  pick.mockResolvedValueOnce({ cid: '6', path: [{ cid: '6', name: '待整理' }] })
  button('选择保存目录，尚未选择').click()
  await vi.waitFor(() => expect(document.body.textContent).toContain('仅本次'))
  expect(document.body.textContent).not.toContain('恢复')
  button('开始下载').click()
  await vi.waitFor(() => expect(document.querySelector('output')?.textContent).toBe('true'))
  expect(http.post.mock.calls[0]![1].data.wp_path_id).toBe('6')
})

it.each([
  { message: '无权写入该目录', errNo: 1 },
  { message: '无权写入该目录', errNo: 2 },
  ...['无权写入该目录', '目标目录不存在', '该目录不可写', '目录已被删除', '该目录没有写权限', '文件夹已被删除', '目录无权访问'].map(message => ({ message, errNo: undefined })),
])('离线接口返回 $message (errNo=$errNo) 后禁止重试同一目录，保留链接供改存', async ({ message, errNo }) => {
  await mount({ source: 'global', cid: '8', path: [{ cid: '8', name: '收件箱' }] })
  const input = await enterLink()
  http.post.mockResolvedValueOnce(response({ state: false, errNo, error: message }))
  button('开始下载').click()
  await vi.waitFor(() => expect(document.body.textContent).toContain(message))
  expect(button('开始下载').disabled).toBe(true)
  expect(input.value).toContain('photo.jpg')
  pick.mockResolvedValueOnce({ cid: '6', path: [{ cid: '6', name: '可用' }] })
  button('选择保存目录，尚未选择').click()
  await vi.waitFor(() => expect(document.body.textContent).toContain('可用'))
  expect(pick.mock.calls[0]![0].blocked.cid).toBe('8')
  expect(document.body.textContent).not.toContain('恢复全局默认')
  button('开始下载').click()
  await vi.waitFor(() => expect(document.querySelector('output')?.textContent).toBe('true'))
  expect(http.post.mock.calls.map(([, options]) => options.data.wp_path_id)).toEqual(['8', '6'])
})

it.each([1, 2])('相同业务码 %i 搭配链接解析失败时仍可复核原目录并重试', async (errNo) => {
  await mount({ source: 'global', cid: '8', path: [{ cid: '8', name: '收件箱' }] })
  const input = await enterLink()
  http.post.mockResolvedValueOnce(response({ state: false, errNo, error: '链接暂时无法解析' }))
  button('开始下载').click()
  await vi.waitFor(() => expect(document.body.textContent).toContain('已保留内容和目录'))
  expect(input.value).toContain('photo.jpg')
  button('重试').click()
  await vi.waitFor(() => expect(document.querySelector('output')?.textContent).toBe('true'))
  expect(destinationIssue).toHaveBeenCalledTimes(2)
  expect(http.post.mock.calls.map(([, options]) => options.data.wp_path_id)).toEqual(['8', '8'])
})

it('确认离线同 ID 新路径后，预检断网可以保留链接和目录重试', async () => {
  await mount({ source: 'global', cid: '8', path: [{ cid: '8', name: '收件箱' }] })
  const input = await enterLink()
  pick.mockResolvedValueOnce({ cid: '8', path: [{ cid: '8', name: '重命名' }] })
  button('选择保存目录，当前：收件箱').click()
  await vi.waitFor(() => expect(document.body.textContent).toContain('重命名'))
  destinationIssue.mockResolvedValueOnce({ kind: 'retry', message: '暂时无法访问' })
  button('开始下载').click()
  await vi.waitFor(() => expect(document.body.textContent).toContain('暂时无法访问'))
  expect(input.value).toContain('photo.jpg')
  expect(http.post).not.toHaveBeenCalled()
  expect(document.body.textContent).toContain('重命名')
  button('重试').click()
  await vi.waitFor(() => expect(http.post).toHaveBeenCalledOnce())
  expect(http.post.mock.calls[0]![1].data.wp_path_id).toBe('8')
})

it('账号切换后迟到的离线目录预检不能再提交', async () => {
  const controller = new AbortController()
  await mount({ source: 'current', cid: '0', path: [] }, controller.signal)
  await enterLink()
  let finish!: () => void
  destinationIssue.mockReturnValueOnce(new Promise<void>(resolve => finish = resolve))
  button('开始下载').click()
  await vi.waitFor(() => expect(destinationIssue).toHaveBeenCalledOnce())
  controller.abort()
  finish()
  await vi.waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull())
  expect(http.post).not.toHaveBeenCalled()
})
