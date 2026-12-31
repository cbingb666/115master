// @vitest-environment jsdom

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openMagnetDialog } from '../dialog'
import { closeActiveMagnetDialog } from '../dialogState'
import * as feedbackModule from '../feedback'
import { resetNativesForTest } from '../natives'
import { magnetRequest } from '../request'
import { magnetService } from '../service'

// jsdom 不执行沙箱子帧。这里只验证 CloudDownload 的字段契约。
vi.mock('../PrivateField', async () => {
  const { h, defineComponent } = await import('vue')
  return {
    PrivateField: defineComponent({
      emits: ['change', 'ready'],
      setup(_, { attrs, emit }) {
        emit('ready')
        return () => h('textarea', { ...attrs, onInput: (event: Event) => emit('change', (event.target as HTMLTextAreaElement).value) })
      },
    }),
  }
})

vi.mock('$', () => ({
  GM_getValue: vi.fn(),
  GM_setValue: vi.fn(),
  GM_deleteValue: vi.fn(),
  GM_xmlhttpRequest: vi.fn(),
  GM_setClipboard: vi.fn(),
  GM_registerMenuCommand: vi.fn(),
  GM_unregisterMenuCommand: vi.fn(),
  GM_addValueChangeListener: vi.fn(),
  GM_removeValueChangeListener: vi.fn(),
}))

const magnetA = `magnet:?xt=urn:btih:${'11'.repeat(20)}&dn=alpha`
const magnetB = `magnet:?xt=urn:btih:${'22'.repeat(20)}&dn=beta`
const magnetC = `magnet:?xt=urn:btih:${'33'.repeat(20)}&dn=gamma`

function jsonResponse(payload: unknown): Response {
  const body = JSON.stringify(payload)
  const response = new Response(body, {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
  Object.defineProperty(response, 'text', { value: async () => body, configurable: true })
  Object.defineProperty(response, 'json', { value: async () => JSON.parse(body), configurable: true })
  return response
}

describe('offsite magnet dialog reusing native FileBrowserDialog & CloudDownload components', () => {
  let capturedShadow: ShadowRoot | undefined

  beforeEach(() => {
    capturedShadow = undefined
    document.head.replaceChildren()
    document.body.replaceChildren()
    resetNativesForTest()

    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute('open', '')
    }
    HTMLDialogElement.prototype.close = function () {
      this.removeAttribute('open')
    }
    if (typeof document.elementFromPoint !== 'function')
      Object.defineProperty(document, 'elementFromPoint', { value: vi.fn(() => null), configurable: true })
    if (typeof globalThis.DOMRect === 'undefined') {
      vi.stubGlobal('DOMRect', class {
        x: number
        y: number
        width: number
        height: number
        top: number
        left: number
        right: number
        bottom: number
        constructor(x = 0, y = 0, width = 0, height = 0) {
          this.x = x
          this.y = y
          this.width = width
          this.height = height
          this.top = y
          this.left = x
          this.right = x + width
          this.bottom = y + height
        }

        toJSON() {
          return this
        }
      })
    }
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('min-width'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(480)
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(720)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(480)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(720)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 720,
      height: 480,
      top: 0,
      left: 0,
      bottom: 480,
      right: 720,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect)
    vi.stubGlobal('ResizeObserver', class {
      observe = vi.fn((target: Element) => {
        this.callback([{
          target,
          contentRect: { width: 720, height: 480 } as DOMRectReadOnly,
          borderBoxSize: [{ inlineSize: 720, blockSize: 480 }],
          contentBoxSize: [{ inlineSize: 720, blockSize: 480 }],
        } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver)
      })

      unobserve = vi.fn()
      disconnect = vi.fn()

      constructor(private readonly callback: ResizeObserverCallback) {}
    })
    vi.stubGlobal('IntersectionObserver', class {
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = vi.fn()
    })

    const origAttachShadow = Element.prototype.attachShadow
    vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (this: Element, init: ShadowRootInit) {
      const root = origAttachShadow.call(this, init)
      if (!capturedShadow && this.parentNode !== document.body && this.id !== '115master-magnet-toast')
        capturedShadow = root
      return root
    })
  })

  afterEach(() => {
    closeActiveMagnetDialog()
    feedbackModule.unmountMagnetToast()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    resetNativesForTest()
    document.head.replaceChildren()
    document.body.replaceChildren()
  })

  function findButton(root: ParentNode, text: string) {
    return [...root.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.trim() === text)
  }

  it('mounts native FileBrowserDialog (with search, sort, layout, new-folder, full sidebar) and CloudDownload inside Closed Shadow DOM with zero localStorage and zero document.head style injection', async () => {
    const lsGetSpy = vi.spyOn(Storage.prototype, 'getItem')
    const lsSetSpy = vi.spyOn(Storage.prototype, 'setItem')
    const createdFolders: Array<{ cid: string, n: string, fc: 0, pid: string, t: string }> = []

    vi.spyOn(magnetService, 'account').mockResolvedValue('1001')
    vi.spyOn(magnetService, 'recentFolders').mockResolvedValue([
      { cid: '202', name: '云下载' },
      { cid: '302', name: '纪录片归档' },
    ])
    vi.spyOn(magnetService, 'shortcuts').mockResolvedValue([
      { cid: '301', name: '电影收藏' },
    ])
    const getSpy = vi.spyOn(magnetRequest, 'get').mockImplementation(async (url, options) => {
      if (url.includes('/files/search')) {
        return jsonResponse({
          state: true,
          count: 1,
          order: 'user_ptime',
          is_asc: 0,
          data: [{ fc: 0, cid: '301', pid: '0', n: '电影收藏', t: '1700000000' }],
        })
      }
      const cid = String((options?.params as Record<string, unknown> | undefined)?.cid ?? '0')
      if (cid === '301') {
        return jsonResponse({
          state: true,
          count: createdFolders.length,
          order: 'user_ptime',
          is_asc: 0,
          fc_mix: 0,
          path: [
            { cid: '0', name: '根目录', pid: '0' },
            { cid: '301', name: '电影收藏', pid: '0' },
          ],
          data: [...createdFolders],
        })
      }
      return jsonResponse({
        state: true,
        count: 1,
        order: 'user_ptime',
        is_asc: 0,
        fc_mix: 0,
        path: [{ cid: '0', name: '根目录', pid: '0' }],
        data: [{ fc: 0, cid: '301', pid: '0', n: '电影收藏', t: '1700000000' }],
      })
    })
    const postSpy = vi.spyOn(magnetRequest, 'post').mockImplementation(async (url, options) => {
      if (url.includes('/files/add')) {
        const data = (options?.data ?? {}) as Record<string, string>
        createdFolders.push({ fc: 0, cid: '309', pid: data.pid ?? '301', n: data.cname ?? '新建目录', t: '1700000100' })
        return jsonResponse({ state: true, cid: '309', cname: data.cname })
      }
      return jsonResponse({ state: true })
    })
    const submitSpy = vi.spyOn(magnetService, 'submitBatch').mockResolvedValue({
      accepted: 1,
      exists: 1,
      failed: [2],
      failureReason: 'invalidLink',
    })

    openMagnetDialog(magnetA)

    await vi.waitFor(() => {
      expect(capturedShadow).toBeDefined()
      expect(capturedShadow!.textContent).toContain('选择保存位置')
      expect(capturedShadow!.textContent).toContain('默认目录')
      expect(capturedShadow!.textContent).toContain('快捷入口')
      expect(capturedShadow!.textContent).toContain('最近保存')
      expect(capturedShadow!.textContent).toContain('纪录片归档')
      expect(capturedShadow!.textContent).toContain('电影收藏')
    })

    // 原装工具栏控件完整保留：搜索、新建文件夹、排序、布局切换
    expect([...capturedShadow!.querySelectorAll('[inert]')].map(item => item.textContent).join('')).toContain('电影收藏')
    expect(capturedShadow!.querySelector('button[aria-label="搜索"]')).not.toBeNull()
    expect(capturedShadow!.querySelector('button[aria-label="新建文件夹"]')).not.toBeNull()
    expect(capturedShadow!.querySelector('button[aria-label^="当前排序："]')).not.toBeNull()
    expect(capturedShadow!.querySelector('button[aria-label^="切换视图"]')).not.toBeNull()

    // 严守零样式污染与零第三方 localStorage 读写
    expect(document.head.querySelectorAll('style')).toHaveLength(0)
    expect(lsGetSpy).not.toHaveBeenCalled()
    expect(lsSetSpy).not.toHaveBeenCalled()

    /** 通过侧边栏快捷入口进入「电影收藏」，验证原装新建文件夹链路 */
    const shortcutBtn = [...capturedShadow!.querySelectorAll<HTMLButtonElement>('button')]
      .find(btn => btn.textContent?.trim() === '电影收藏')!
    shortcutBtn.click()
    await vi.waitFor(() => expect(capturedShadow!.textContent).toContain('没有子文件夹'))

    capturedShadow!.querySelector<HTMLButtonElement>('[data-app-file-browser-active="true"] button[aria-label="新建文件夹"]')!.click()
    await vi.waitFor(() => expect(capturedShadow!.querySelector('input[placeholder="请输入文件夹名称"]')).not.toBeNull())
    const folderInput = capturedShadow!.querySelector<HTMLInputElement>('input[placeholder="请输入文件夹名称"]')!
    folderInput.value = '2026合集'
    folderInput.dispatchEvent(new Event('input', { bubbles: true }))
    await Promise.resolve()
    const promptConfirmBtn = findButton(capturedShadow!, '确认')!
    expect(promptConfirmBtn.disabled).toBe(false)
    promptConfirmBtn.click()

    await vi.waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        'https://webapi.115.com/files/add',
        expect.objectContaining({ data: { pid: '301', cname: '2026合集' } }),
      )
      expect(capturedShadow!.textContent).toContain('2026合集')
    })

    /** 点击「下一步」进入复用的原装离线下载弹窗 */
    findButton(capturedShadow!, '下一步')!.click()

    await vi.waitFor(() => {
      expect(capturedShadow!.querySelector('textarea')).not.toBeNull()
      expect(capturedShadow!.textContent).toContain('离线下载')
      expect(capturedShadow!.textContent).toContain('电影收藏')
      expect(capturedShadow!.querySelector('textarea')?.placeholder).toBe('支持 HTTP、HTTPS、FTP、磁力链和电驴链接，一行一个')
    })

    /** 批量输入 3 条（1 新添加 + 1 已存在 + 1 失败）-> 只保留失败链接，不保留已存在链接 */
    const textarea = capturedShadow!.querySelector<HTMLTextAreaElement>('textarea')!
    textarea.value = `${magnetA}\n${magnetB}\n${magnetC}`
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    findButton(capturedShadow!, '开始下载')!.click()

    await vi.waitFor(() => {
      expect(submitSpy).toHaveBeenCalledWith('1001', '301', [magnetA, magnetB, magnetC], expect.anything())
      expect(textarea.value).toBe(magnetC)
    })
    expect(capturedShadow!.textContent).toContain('已添加 1 个任务，1 个已存在，仅保留失败链接')
    expect(getSpy).toHaveBeenCalled()
    expect(lsGetSpy).not.toHaveBeenCalled()
    expect(lsSetSpy).not.toHaveBeenCalled()
  })

  it('isolates outer toast() errors after successful batch submit so dialog closes cleanly without misreporting unknown', async () => {
    vi.spyOn(magnetService, 'account').mockResolvedValue('1001')
    vi.spyOn(magnetService, 'recentFolders').mockResolvedValue([{ cid: '202', name: '云下载' }])
    vi.spyOn(magnetService, 'shortcuts').mockResolvedValue([])
    vi.spyOn(magnetRequest, 'get').mockResolvedValue(jsonResponse({
      state: true,
      count: 0,
      order: 'user_ptime',
      is_asc: 0,
      fc_mix: 0,
      path: [{ cid: '0', name: '根目录', pid: '0' }],
      data: [],
    }))
    vi.spyOn(magnetService, 'submitBatch').mockResolvedValue({
      accepted: 1,
      exists: 0,
      failed: [],
    })
    vi.spyOn(feedbackModule, 'toast').mockImplementation(() => {
      throw new Error('outer toast failed')
    })

    openMagnetDialog(magnetA)

    await vi.waitFor(() => {
      expect(capturedShadow?.textContent).toContain('没有子文件夹')
      expect(findButton(capturedShadow!, '下一步')).toBeDefined()
    })
    findButton(capturedShadow!, '下一步')!.click()

    await vi.waitFor(() => expect(findButton(capturedShadow!, '开始下载')).toBeDefined())
    findButton(capturedShadow!, '开始下载')!.click()

    await vi.waitFor(() => expect(capturedShadow!.querySelector('dialog[open]')).toBeNull())
    expect(capturedShadow!.textContent).not.toContain('暂时无法确认提交结果')
  })

  it('hides rename/delete/feedback in offsite contextmenu, sorts locally without POST /files/order, blocks newFolder on account switch, and masks raw backend messages', async () => {
    let currentUid: string | null = '1001'
    vi.spyOn(magnetService, 'account').mockImplementation(async () => currentUid)
    vi.spyOn(magnetService, 'recentFolders').mockResolvedValue([{ cid: '202', name: '云下载' }])
    vi.spyOn(magnetService, 'shortcuts').mockResolvedValue([])

    const getCalls: Array<{ url: string, params?: Record<string, unknown> }> = []
    vi.spyOn(magnetRequest, 'get').mockImplementation(async (url, options) => {
      const params = options?.params as Record<string, unknown> | undefined
      getCalls.push({ url, params })
      if (url.includes('/category/get')) {
        return jsonResponse({ state: false, message: 'SECRET_BACKEND_INTERNAL_ERROR_INFO' })
      }
      return jsonResponse({
        state: true,
        count: 1,
        order: typeof params?.o === 'string' ? params.o : 'user_ptime',
        is_asc: typeof params?.asc === 'number' ? params.asc : 0,
        fc_mix: 0,
        path: [{ cid: '0', name: '根目录', pid: '0' }],
        data: [{ fc: 0, cid: '301', pid: '0', n: '电影收藏', t: '1700000000' }],
      })
    })
    const postSpy = vi.spyOn(magnetRequest, 'post').mockResolvedValue(
      jsonResponse({ state: false, message: 'SECRET_ADD_FOLDER_BACKEND_MSG' }),
    )

    openMagnetDialog(magnetA)

    await vi.waitFor(() => {
      expect(capturedShadow?.textContent).toContain('电影收藏')
    })

    /** 1. 右键菜单在站外仅展示「文件信息」，隐藏「重命名」「删除」「反馈错误」 */
    const folderItem = capturedShadow!.querySelector<HTMLElement>('[data-app-file-browser-active="true"] [data-file-list-index="0"]')!
    folderItem.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 160 }))
    await vi.waitFor(() => {
      expect(capturedShadow!.textContent).toContain('文件信息')
    })
    expect(capturedShadow!.textContent).not.toContain('重命名')
    expect(capturedShadow!.textContent).not.toContain('反馈错误')
    expect([...capturedShadow!.querySelectorAll('[role="menuitem"]')].map(el => el.textContent?.trim())).toEqual(['文件信息'])

    // 点击「文件信息」验证不透传后端原始 message
    capturedShadow!.querySelector<HTMLElement>('[role="menuitem"]')!.click()
    await vi.waitFor(() => {
      expect(capturedShadow!.textContent).toContain('读取文件信息失败，请重试')
    })
    expect(capturedShadow!.textContent).not.toContain('SECRET_BACKEND_INTERNAL_ERROR_INFO')
    const closeButtons = [...capturedShadow!.querySelectorAll<HTMLButtonElement>('button[aria-label="关闭"]')]
    closeButtons[closeButtons.length - 1]!.click()
    await vi.waitFor(() => {
      expect(capturedShadow!.textContent).not.toContain('读取文件信息失败，请重试')
    })

    /** 2. 切换排序仅携带会话查询参数 o/asc 重新 GET /files，不调用 POST /files/order */
    const sortTrigger = capturedShadow!.querySelector<HTMLButtonElement>('[data-app-file-browser-active="true"] button[aria-label^="当前排序："]')!
    sortTrigger.click()
    await vi.waitFor(() => {
      expect(capturedShadow!.querySelector('input[type="radio"][aria-label="名称 A–Z"]')).not.toBeNull()
    })
    const nameSortRadio = capturedShadow!.querySelector<HTMLInputElement>('input[type="radio"][aria-label="名称 A–Z"]')!
    nameSortRadio.click()
    await vi.waitFor(() => {
      expect(getCalls.some(call => call.url.includes('/files') && call.params?.o === 'file_name' && call.params?.asc === 1)).toBe(true)
    })
    expect(postSpy).not.toHaveBeenCalled()

    // 3. 写操作前实时校验换号：账号切换后中止 POST /files/add 并提示「账号已切换，请重新打开」
    currentUid = '2002'
    capturedShadow!.querySelector<HTMLButtonElement>('[data-app-file-browser-active="true"] button[aria-label="新建文件夹"]')!.click()
    await vi.waitFor(() => expect(capturedShadow!.querySelector('input[placeholder="请输入文件夹名称"]')).not.toBeNull())
    const folderInput = capturedShadow!.querySelector<HTMLInputElement>('input[placeholder="请输入文件夹名称"]')!
    folderInput.value = '换号测试'
    folderInput.dispatchEvent(new Event('input', { bubbles: true }))
    await Promise.resolve()
    findButton(capturedShadow!, '确认')!.click()

    await vi.waitFor(() => {
      expect(capturedShadow!.textContent).toContain('账号已切换，请重新打开')
    })
    expect(postSpy).not.toHaveBeenCalled()
    findButton(capturedShadow!, '确认')!.click()
    await vi.waitFor(() => {
      expect(capturedShadow!.textContent).not.toContain('账号已切换，请重新打开')
    })

    // 4. 未登录时中止 POST /files/add 并提示「请先登录 115」
    currentUid = null
    capturedShadow!.querySelector<HTMLButtonElement>('[data-app-file-browser-active="true"] button[aria-label="新建文件夹"]')!.click()
    await vi.waitFor(() => expect(capturedShadow!.querySelector('input[placeholder="请输入文件夹名称"]')).not.toBeNull())
    const folderInputLogin = capturedShadow!.querySelector<HTMLInputElement>('input[placeholder="请输入文件夹名称"]')!
    folderInputLogin.value = '未登录测试'
    folderInputLogin.dispatchEvent(new Event('input', { bubbles: true }))
    await Promise.resolve()
    findButton(capturedShadow!, '确认')!.click()

    await vi.waitFor(() => {
      expect(capturedShadow!.textContent).toContain('请先登录 115')
    })
    expect(postSpy).not.toHaveBeenCalled()
    findButton(capturedShadow!, '确认')!.click()
    await vi.waitFor(() => {
      expect(capturedShadow!.textContent).not.toContain('请先登录 115')
    })

    // 5. 同账号下新建文件夹失败时不透传后端原始 res.message
    currentUid = '1001'
    capturedShadow!.querySelector<HTMLButtonElement>('[data-app-file-browser-active="true"] button[aria-label="新建文件夹"]')!.click()
    await vi.waitFor(() => expect(capturedShadow!.querySelector('input[placeholder="请输入文件夹名称"]')).not.toBeNull())
    const folderInput2 = capturedShadow!.querySelector<HTMLInputElement>('input[placeholder="请输入文件夹名称"]')!
    folderInput2.value = '报错脱敏测试'
    folderInput2.dispatchEvent(new Event('input', { bubbles: true }))
    await Promise.resolve()
    findButton(capturedShadow!, '确认')!.click()

    await vi.waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('https://webapi.115.com/files/add', expect.anything())
      expect(capturedShadow!.textContent).toContain('新建文件夹失败，请重试')
    })
    expect(capturedShadow!.textContent).not.toContain('SECRET_ADD_FOLDER_BACKEND_MSG')
  })

  it('removes custom FolderPickerPanel/dialog.css and enforces offsite security boundary across all reused native components', () => {
    expect(existsSync(resolve(import.meta.dirname, '../../components/FileBroswer/FolderPickerPanel.tsx'))).toBe(false)
    expect(existsSync(resolve(import.meta.dirname, '../../../../../packages/ui/src/styles/dialog.css'))).toBe(false)

    const files = [
      resolve(import.meta.dirname, '../dialog.tsx'),
      resolve(import.meta.dirname, '../fileBrowserAdapter.tsx'),
      resolve(import.meta.dirname, '../../components/FileBroswer/openFileBrowserDialog.tsx'),
      resolve(import.meta.dirname, '../../components/FileBroswer/FileBroswer.tsx'),
      resolve(import.meta.dirname, '../../components/FileBroswer/FileBrowserView.tsx'),
      resolve(import.meta.dirname, '../../components/FileBroswer/runtime.ts'),
      resolve(import.meta.dirname, '../../components/FileBroswer/locations/locationSources.ts'),
      resolve(import.meta.dirname, '../../components/FileItem/FileItem.tsx'),
      resolve(import.meta.dirname, '../../components/FileItem/FileItemContent.tsx'),
      resolve(import.meta.dirname, '../../components/FileItem/FileItemThumbnail.tsx'),
      resolve(import.meta.dirname, '../../components/FileItem/GalleryRow.tsx'),
      resolve(import.meta.dirname, '../../components/FileItem/useFileItem.tsx'),
      resolve(import.meta.dirname, '../../components/FileItem/useFileItemVideo.ts'),
      resolve(import.meta.dirname, '../../hooks/useDriveList/core.ts'),
      resolve(import.meta.dirname, '../../hooks/useDriveList/queryCore.ts'),
      resolve(import.meta.dirname, '../../components/CloudDownload/CloudDownloadDestinationCard.tsx'),
      resolve(import.meta.dirname, '../../components/FilePath/FilePath.tsx'),
    ]
    const forbidden = [
      'drive115Instance',
      'GM_cookie',
      'unsafeWindow',
      'actressFaceDB',
      'localStorage',
      'useStorage',
      '@/app/router',
      '\'@/app/modal\'',
    ]
    for (const file of files) {
      const codeOnly = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')
      for (const token of forbidden)
        expect(codeOnly, `${file} must not reference ${token}`).not.toContain(token)
    }
  })
})
