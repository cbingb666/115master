import type { Api, Core, Share } from '@115master/drive115'
import type { IRequest } from '@115master/shared'
import type { ModalHandle } from '@115master/ui'
import type { Ref } from 'vue'
import type { FileBrowserRuntime } from '@/components/FileBroswer/runtime'
import type { FileInfoState } from '@/components/FileInfo/types'
import type { DriveView } from '@/components/FileViewType/driveViews'
import type { DriveListMode } from '@/hooks/useDriveListMode'
import { GM_getValue, GM_setValue } from '$'
import {
  addFolder,
  Drive115Error,
  Drive115ErrorCode,
  getFileInfo,
  listFiles,
  listNatsortFiles,
  searchFiles,
} from '@115master/drive115/offline-web'
import { onScopeDispose, reactive, ref, watch } from 'vue'
import { useAppModal } from '@/app/modalContext'
import FileInfo from '@/components/FileInfo/FileInfo'
import { PAGINATION_DEFAULT_PAGE_SIZE, PAGINATION_PAGE_SIZE_OPTIONS } from '@/constants'
import GM_VALUE_KEY from '@/constants/gm.value.key'
import { getFilesItemId } from '@/utils/filesItem'
import { magnetRequest } from './request'
import { readMagnetResponse } from './service'

interface OffsiteBrowserPrefs {
  layout: DriveView
  mode: DriveListMode
  pageSize: number
}

export type OffsiteWriteAccountStatus = 'ok' | 'login' | 'switched' | 'error'

const VALID_LAYOUTS = new Set<DriveView>(['list', 'card', 'gallery'])
const VALID_MODES = new Set<DriveListMode>(['pagination', 'infinite'])
const VALID_PAGE_SIZES = new Set<number>(PAGINATION_PAGE_SIZE_OPTIONS)

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

function getNumericCode(res: unknown): number | undefined {
  if (!res || typeof res !== 'object')
    return undefined
  const record = res as Record<string, unknown>
  const raw = record.errNo ?? record.errno ?? record.errcode
  const num = Number(raw)
  return Number.isFinite(num) && raw !== undefined && raw !== '' ? num : undefined
}

function isSessionExpiredResponse(res: unknown): boolean {
  const code = getNumericCode(res)
  return code === 99 || code === 990001
}

function isSessionExpiredError(error: unknown): boolean {
  return error instanceof Drive115Error && (error.action === 'relogin' || error.message === '请先登录 115')
}

function toControlledReadError(error: unknown, fallbackMessage: string): Drive115Error {
  if (isSessionExpiredError(error))
    return new Drive115Error('请先登录 115', Drive115ErrorCode.Unknown)
  return new Drive115Error(fallbackMessage, Drive115ErrorCode.Unknown)
}

function mapAddFolderError(res: unknown): { message: string, retryable: boolean } {
  const code = getNumericCode(res)
  if (code === 99 || code === 990001)
    return { message: '请先登录 115', retryable: false }
  if (code === 20004)
    return { message: '已存在同名文件夹，请更换名称', retryable: true }
  if (code === 20003 || code === 20008)
    return { message: '文件夹名称不可用，请更换名称', retryable: true }
  return { message: '新建文件夹失败，请重试', retryable: true }
}

function sanitizeFailedResponse<T>(
  res: Core.Drive115Response<T>,
  fallbackMessage: string,
): Core.Drive115Response<T> {
  if (res.state)
    return res
  if (isSessionExpiredResponse(res))
    throw new Drive115Error('请先登录 115', Drive115ErrorCode.Unknown)
  return {
    ...res,
    message: fallbackMessage,
    error: fallbackMessage,
    error_msg: fallbackMessage,
  }
}

function readOffsiteBrowserPrefs(): OffsiteBrowserPrefs {
  const defaults: OffsiteBrowserPrefs = {
    layout: 'list',
    mode: 'pagination',
    pageSize: PAGINATION_DEFAULT_PAGE_SIZE,
  }
  try {
    if (typeof GM_getValue !== 'function')
      return defaults
    const raw = GM_getValue(GM_VALUE_KEY.MAGNET_BROWSER_PREFS, undefined)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      return defaults
    const record = raw as Record<string, unknown>
    return {
      layout: typeof record.layout === 'string' && VALID_LAYOUTS.has(record.layout as DriveView)
        ? record.layout as DriveView
        : defaults.layout,
      mode: typeof record.mode === 'string' && VALID_MODES.has(record.mode as DriveListMode)
        ? record.mode as DriveListMode
        : defaults.mode,
      pageSize: typeof record.pageSize === 'number' && VALID_PAGE_SIZES.has(record.pageSize)
        ? record.pageSize
        : defaults.pageSize,
    }
  }
  catch {
    return defaults
  }
}

function writeOffsiteBrowserPrefs(prefs: OffsiteBrowserPrefs): void {
  try {
    if (typeof GM_setValue === 'function')
      GM_setValue(GM_VALUE_KEY.MAGNET_BROWSER_PREFS, prefs)
  }
  catch {}
}

export interface OffsiteBrowserPrefsState {
  layout: Ref<DriveView>
  loadMode: Ref<DriveListMode>
  pageSize: Ref<number>
}

export function createOffsiteBrowserPrefs(): OffsiteBrowserPrefsState {
  const initial = readOffsiteBrowserPrefs()
  const layout = ref<DriveView>(initial.layout)
  const loadMode = ref<DriveListMode>(initial.mode)
  const pageSize = ref<number>(initial.pageSize)

  const persist = () => writeOffsiteBrowserPrefs({
    layout: layout.value,
    mode: loadMode.value,
    pageSize: pageSize.value,
  })
  watch([layout, loadMode, pageSize], persist, { flush: 'sync' })

  return { layout, loadMode, pageSize }
}

/**
 * 站外原装 FileBrowserDialog 运行时：
 * - 所有 115 网络调用均经最小化白名单 magnetRequest + document-start 原生 JSON.parse；
 * - 所有浏览偏好均经 GM_getValue / GM_setValue，绝不触碰第三方网页 localStorage；
 * - 站外排序仅作用于当前弹窗会话查询参数（不调用 POST /files/order 修改用户 115 全局排序）；
 * - 站外写操作仅保留「新建文件夹」并实时校验换号，禁止删除与批量重命名，所有错误提示均受控映射不透传后端原文。
 */
export function createOffsiteFileBrowserRuntime(options: {
  request?: IRequest
  prefs?: OffsiteBrowserPrefsState
  ensureAccount?: () => Promise<string | null>
  verifyAccountForWrite?: () => Promise<OffsiteWriteAccountStatus>
} = {}): {
  runtime: FileBrowserRuntime
  prefs: OffsiteBrowserPrefsState
} {
  const request = options.request ?? magnetRequest
  const prefs = options.prefs ?? createOffsiteBrowserPrefs()

  async function callApi<T>(promise: Promise<Response>): Promise<Core.Drive115Response<T>> {
    return promise.then(readMagnetResponse<T>)
  }

  async function checkAccount() {
    if (options.ensureAccount && !await options.ensureAccount())
      throw new Drive115Error('请先登录 115', Drive115ErrorCode.Unknown)
  }

  async function getFiles(
    params: Api.FileApi.Req.GetFiles,
    signal?: AbortSignal,
  ): Promise<Core.Drive115Response<Api.FileApi.Res.Files>> {
    if (options.ensureAccount) {
      let uid: string | null
      try {
        uid = await options.ensureAccount()
      }
      catch (error) {
        if (isAbortError(error))
          throw error
        throw toControlledReadError(error, '目录读取失败，请重试')
      }
      if (!uid)
        throw new Drive115Error('请先登录 115', Drive115ErrorCode.Unknown)
    }
    try {
      const res = await callApi<Api.FileApi.Res.Files>(listFiles(request, params, signal))
      await checkAccount()
      return sanitizeFailedResponse(res, '目录读取失败，请重试')
    }
    catch (error) {
      if (isAbortError(error))
        throw error
      throw toControlledReadError(error, '目录读取失败，请重试')
    }
  }

  async function getFilesWithFallback(
    params: Api.FileApi.Req.GetFiles,
    signal?: AbortSignal,
  ): Promise<Core.Drive115Response<Api.FileApi.Res.Files>> {
    const primary = await getFiles(params, signal)
    if (primary.state)
      return primary
    if (signal?.aborted)
      throw signal.reason ?? new DOMException('请求已取消', 'AbortError')
    try {
      const fallback = await callApi<Api.FileApi.Res.Files>(listNatsortFiles(request, {
        ...params,
        ...(primary.order !== undefined && primary.order !== 'star_time' && { o: primary.order }),
        ...(primary.is_asc !== undefined && { asc: primary.is_asc }),
      }, signal))
      await checkAccount()
      if (fallback.state)
        return fallback
      if (isSessionExpiredResponse(fallback))
        throw new Drive115Error('请先登录 115', Drive115ErrorCode.Unknown)
      throw new Drive115Error('目录读取失败，请重试', Drive115ErrorCode.Unknown)
    }
    catch (error) {
      if (isAbortError(error))
        throw error
      throw toControlledReadError(error, '目录读取失败，请重试')
    }
  }

  async function search(
    params: Api.FileApi.Req.GetFilesSearch,
    signal?: AbortSignal,
  ): Promise<Core.Drive115Response<Api.FileApi.Res.GetFilesSearch>> {
    if (options.ensureAccount) {
      let uid: string | null
      try {
        uid = await options.ensureAccount()
      }
      catch (error) {
        if (isAbortError(error))
          throw error
        throw toControlledReadError(error, '搜索失败，请重试')
      }
      if (!uid)
        throw new Drive115Error('请先登录 115', Drive115ErrorCode.Unknown)
    }
    try {
      const res = await callApi<Api.FileApi.Res.GetFilesSearch>(searchFiles(request, params, signal))
      await checkAccount()
      return sanitizeFailedResponse(res, '搜索失败，请重试')
    }
    catch (error) {
      if (isAbortError(error))
        throw error
      throw toControlledReadError(error, '搜索失败，请重试')
    }
  }

  const runtime: FileBrowserRuntime = {
    offsite: true,
    driveList: {
      getFiles,
      getFilesWithFallback,
      searchFiles: search,
      /** 站外排序仅更新当前弹窗会话内查询参数，不发起 POST /files/order 修改用户 115 全局排序。 */
      setFilesOrder: async () => ({ state: true } as Core.Drive115Response<Api.FileApi.Res.PostFilesOrder>),
    },
    usePageSize: () => prefs.pageSize,
    useLoadMode: () => prefs.loadMode,
    useLayout: () => prefs.layout,
    useActions({ active, isMobile, onOpenLocation }) {
      const modal = useAppModal()
      let infoSession: { handle: ModalHandle, controller: AbortController } | undefined

      function closeInfo() {
        const previous = infoSession
        infoSession = undefined
        previous?.controller.abort()
        previous?.handle.close()
      }

      watch(active, (isActive) => {
        if (!isActive)
          closeInfo()
      }, { flush: 'sync' })
      onScopeDispose(() => {
        closeInfo()
      })

      async function newFolder(pid = '0', defaultValue = ''): Promise<boolean> {
        const dialogRes = await modal.prompt({
          title: '新建文件夹',
          size: 'sm',
          keepPreviousVisible: true,
          inputLabel: '文件夹名称',
          inputClass: 'ui-field-soft',
          defaultValue,
          placeholder: '请输入文件夹名称',
          inputType: 'text',
          required: true,
          maxLength: 256,
        }).catch(() => null)
        if (!dialogRes)
          return false

        if (options.verifyAccountForWrite) {
          const status = await options.verifyAccountForWrite()
          if (status !== 'ok') {
            const content = status === 'login'
              ? '请先登录 115'
              : status === 'switched'
                ? '账号已切换，请重新打开'
                : '账号状态校验失败，请重试'
            await modal.alert({
              title: '提示',
              content,
              keepPreviousVisible: true,
            }).catch(() => undefined)
            return false
          }
        }

        try {
          const res = await callApi<Api.FileApi.Res.PostFilesAdd>(addFolder(request, { pid, cname: dialogRes }))
          if (res.state)
            return true
          const mapped = mapAddFolderError(res)
          await modal.alert({
            title: '提示',
            content: mapped.message,
            keepPreviousVisible: true,
          }).catch(() => undefined)
          return mapped.retryable ? newFolder(pid, dialogRes) : false
        }
        catch (error) {
          const sessionExpired = isSessionExpiredError(error)
          await modal.alert({
            title: '提示',
            content: sessionExpired ? '请先登录 115' : '新建文件夹失败，请重试',
            keepPreviousVisible: true,
          }).catch(() => undefined)
          return sessionExpired ? false : newFolder(pid, dialogRes)
        }
      }

      function showItemInfo(item: Share.Entity.FilesItem): void {
        const id = getFilesItemId(item)
        if (!active() || !id || id === '0')
          return
        closeInfo()
        const target = { id, n: item.n, fc: item.fc, ico: item.ico, iv: item.iv, pc: item.pc, u: item.u }
        const controller = new AbortController()
        const state = reactive<FileInfoState>({ loading: true })
        let pending = false

        async function load() {
          if (pending || controller.signal.aborted)
            return
          pending = true
          state.loading = true
          state.error = undefined
          try {
            const result = await callApi<Api.FileApi.Res.FileInfo>(getFileInfo(request, { cid: target.id }, controller.signal))
            await checkAccount()
            if (controller.signal.aborted)
              return
            if (!result.state || !result.data) {
              state.error = isSessionExpiredResponse(result) ? '请先登录 115' : '读取文件信息失败，请重试'
              return
            }
            state.data = result.data
          }
          catch (error) {
            if (!controller.signal.aborted)
              state.error = isSessionExpiredError(error) ? '请先登录 115' : '读取文件信息失败，请重试'
          }
          finally {
            pending = false
            if (!controller.signal.aborted)
              state.loading = false
          }
        }

        const handle = modal.open({
          title: target.fc === 0 ? '文件夹信息' : '文件信息',
          keepPreviousVisible: !isMobile(),
          size: 'lg',
          inset: false,
          showConfirm: false,
          showCancel: false,
          onCancel: () => controller.abort(),
          content: () => (
            <FileInfo
              item={target}
              state={state}
              closable
              onRetry={load}
              onClose={closeInfo}
              onNavigate={(cid: string) => {
                closeInfo()
                onOpenLocation(cid)
              }}
            />
          ),
        })
        infoSession = { handle, controller }
        void handle.closed.then(() => {
          controller.abort()
          if (infoSession?.handle === handle)
            infoSession = undefined
        }, () => controller.abort())
        void load()
      }

      return {
        newFolder,
        renameItem: async () => false,
        deleteBatch: async () => false,
        showItemInfo,
        showFeedback: () => {},
      }
    },
  }

  return { runtime, prefs }
}
