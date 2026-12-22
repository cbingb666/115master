// @vitest-environment jsdom

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openMagnetDialog } from '../dialog'
import { closeActiveMagnetDialog } from '../dialogState'
import * as feedbackModule from '../feedback'
import { resetNativesForTest } from '../natives'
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

describe('offsite magnet dialog reusing shared FileBrowser & CloudDownload components', () => {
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

  it('mounts reused FolderPickerPanel and CloudDownload inside Closed Shadow DOM with zero document.head style injection', async () => {
    vi.spyOn(magnetService, 'recentFolders').mockResolvedValue([
      { cid: '202', name: '云下载' },
      { cid: '302', name: '纪录片归档' },
    ])
    vi.spyOn(magnetService, 'shortcuts').mockResolvedValue([
      { cid: '301', name: '电影收藏' },
    ])
    vi.spyOn(magnetService, 'browseFolders').mockImplementation(async (cid) => {
      if (cid === '301') {
        return {
          uid: '1001',
          path: [{ cid: '0', name: '全部文件' }, { cid: '301', name: '电影收藏' }],
          folders: [],
        }
      }
      return {
        uid: '1001',
        path: [{ cid: '0', name: '全部文件' }],
        folders: [{ cid: '301', name: '电影收藏' }],
      }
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
    })

    // 严守零样式污染：document.head 不应被注入任何 <style>
    expect(document.head.querySelectorAll('style')).toHaveLength(0)

    /** 进入「电影收藏」目录 -> 点击「下一步」进入复用的离线下载弹窗 */
    const folderBtn = [...capturedShadow!.querySelectorAll<HTMLButtonElement>('button')]
      .find(btn => btn.textContent?.includes('电影收藏'))!
    folderBtn.click()
    await vi.waitFor(() => expect(capturedShadow!.textContent).toContain('没有子文件夹'))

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
  })

  it('isolates outer toast() errors after successful batch submit so dialog closes cleanly without misreporting unknown', async () => {
    vi.spyOn(magnetService, 'recentFolders').mockResolvedValue([{ cid: '202', name: '云下载' }])
    vi.spyOn(magnetService, 'shortcuts').mockResolvedValue([])
    vi.spyOn(magnetService, 'browseFolders').mockResolvedValue({
      uid: '1001',
      path: [{ cid: '0', name: '全部文件' }],
      folders: [],
    })
    vi.spyOn(magnetService, 'submitBatch').mockResolvedValue({
      accepted: 1,
      exists: 0,
      failed: [],
    })
    vi.spyOn(feedbackModule, 'toast').mockImplementation(() => {
      throw new Error('outer toast failed')
    })

    openMagnetDialog(magnetA)

    await vi.waitFor(() => expect(findButton(capturedShadow!, '下一步')).toBeDefined())
    findButton(capturedShadow!, '下一步')!.click()

    await vi.waitFor(() => expect(findButton(capturedShadow!, '开始下载')).toBeDefined())
    findButton(capturedShadow!, '开始下载')!.click()

    await vi.waitFor(() => expect(capturedShadow!.querySelector('dialog[open]')).toBeNull())
    expect(capturedShadow!.textContent).not.toContain('暂时无法确认提交结果')
  })

  it('enforces offsite security boundary: dialog & reused components never import drive115Instance, GM_cookie, actressFaceDB, or localStorage', () => {
    const files = [
      resolve(import.meta.dirname, '../dialog.tsx'),
      resolve(import.meta.dirname, '../../components/FileBroswer/FolderPickerPanel.tsx'),
      resolve(import.meta.dirname, '../../components/FileBroswer/locations/locationSources.ts'),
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
      '@/app/modal',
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
