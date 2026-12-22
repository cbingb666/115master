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
    expect(capturedShadow!.querySelector('button[aria-label="搜索"]')).not.toBeNull()
    expect(capturedShadow!.querySelector('button[aria-label="新建文件夹"]')).not.toBeNull()
    expect(capturedShadow!.querySelector('button[aria-label^="当前排序："]')).not.toBeNull()
    expect(capturedShadow!.querySelector('button[aria-label^="切换布局"]')).not.toBeNull()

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
    })

    /** 批量输入 3 条（1 新添加 + 1 已存在 + 1 失败）-> 只保留失败链接，不保留已存在链接 */
    const textarea = capturedShadow!.querySelector<HTMLTextAreaElement>('textarea')!
    textarea.value = `${magnetA}\n${magnetB}\n${magnetC}`
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    findButton(capturedShadow!, '开始下载')!.click()

    await vi.waitFor(() => {
      expect(submitSpy).toHaveBeenCalledWith('1001', '301', [magnetA, magnetB, magnetC])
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
