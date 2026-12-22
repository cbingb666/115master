import type { Api, Core, Share } from '@115master/drive115'
import type { IRequest } from '@115master/shared'
import type { ModalHandle } from '@115master/ui'
import type { Ref } from 'vue'
import type { FileBrowserRuntime } from '@/components/FileBroswer/runtime'
import type { FileInfoState } from '@/components/FileInfo/types'
import type { DriveView } from '@/components/FileViewType/driveViews'
import type { RenameFormHandle } from '@/components/RenameForm/RenameForm'
import type { DriveListMode } from '@/hooks/useDriveListMode'
import { GM_getValue, GM_setValue } from '$'
import {
  addFolder,
  batchRenameFiles,
  deleteFiles,
  Drive115Error,
  Drive115ErrorCode,
  getFileInfo,
  listFiles,
  listNatsortFiles,
  searchFiles,
  setFilesOrder,
} from '@115master/drive115/offline-web'
import { useToast } from '@115master/ui'
import { onScopeDispose, reactive, ref, shallowRef, watch } from 'vue'
import { useAppModal } from '@/app/modalContext'
import FileFeedback from '@/components/FileFeedback/FileFeedback'
import FileInfo from '@/components/FileInfo/FileInfo'
import RenameForm from '@/components/RenameForm/RenameForm'
import { PAGINATION_DEFAULT_PAGE_SIZE, PAGINATION_PAGE_SIZE_OPTIONS } from '@/constants'
import GM_VALUE_KEY from '@/constants/gm.value.key'
import { composeRenamedName, splitRenameName } from '@/hooks/useDriveAction/helpers'
import { getFilesItemId } from '@/utils/filesItem'
import { magnetRequest } from './request'
import { readMagnetResponse } from './service'

interface OffsiteBrowserPrefs {
  layout: DriveView
  mode: DriveListMode
  pageSize: number
}

const VALID_LAYOUTS = new Set<DriveView>(['list', 'card', 'gallery'])
const VALID_MODES = new Set<DriveListMode>(['pagination', 'infinite'])
const VALID_PAGE_SIZES = new Set<number>(PAGINATION_PAGE_SIZE_OPTIONS)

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
 * - 所有 115 网络调用均经白名单 magnetRequest + document-start 原生 JSON.parse；
 * - 所有浏览偏好均经 GM_getValue / GM_setValue，绝不触碰第三方网页 localStorage；
 * - 完整保留原装弹窗的新建文件夹、搜索、排序、布局切换、重命名、删除、文件夹信息、错误反馈能力。
 */
export function createOffsiteFileBrowserRuntime(options: {
  request?: IRequest
  prefs?: OffsiteBrowserPrefsState
  ensureAccount?: () => Promise<string | null>
} = {}): {
  runtime: FileBrowserRuntime
  prefs: OffsiteBrowserPrefsState
} {
  const request = options.request ?? magnetRequest
  const prefs = options.prefs ?? createOffsiteBrowserPrefs()

  async function callApi<T>(promise: Promise<Response>): Promise<Core.Drive115Response<T>> {
    return promise.then(readMagnetResponse<T>)
  }

  async function getFiles(
    params: Api.FileApi.Req.GetFiles,
    signal?: AbortSignal,
  ): Promise<Core.Drive115Response<Api.FileApi.Res.Files>> {
    if (options.ensureAccount) {
      const uid = await options.ensureAccount()
      if (!uid)
        throw new Drive115Error('请先登录 115 账号', Drive115ErrorCode.Unknown)
    }
    return callApi<Api.FileApi.Res.Files>(listFiles(request, params, signal))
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
    const fallback = await callApi<Api.FileApi.Res.Files>(listNatsortFiles(request, {
      ...params,
      ...(primary.order !== undefined && { o: primary.order }),
      ...(primary.is_asc !== undefined && { asc: primary.is_asc }),
    }, signal))
    if (fallback.state)
      return fallback
    throw new Drive115Error('目录读取失败，请重试', Drive115ErrorCode.Unknown)
  }

  async function search(
    params: Api.FileApi.Req.GetFilesSearch,
    signal?: AbortSignal,
  ): Promise<Core.Drive115Response<Api.FileApi.Res.GetFilesSearch>> {
    if (options.ensureAccount) {
      const uid = await options.ensureAccount()
      if (!uid)
        throw new Drive115Error('请先登录 115 账号', Drive115ErrorCode.Unknown)
    }
    return callApi<Api.FileApi.Res.GetFilesSearch>(searchFiles(request, params, signal))
  }

  const runtime: FileBrowserRuntime = {
    offsite: true,
    driveList: {
      getFiles,
      getFilesWithFallback,
      searchFiles: search,
      setFilesOrder: params => callApi<Api.FileApi.Res.PostFilesOrder>(setFilesOrder(request, params)),
    },
    usePageSize: () => prefs.pageSize,
    useLoadMode: () => prefs.loadMode,
    useLayout: () => prefs.layout,
    useActions({ active, isMobile, onOpenLocation }) {
      const modal = useAppModal()
      const toast = useToast()
      let infoSession: { handle: ModalHandle, controller: AbortController } | undefined
      let feedbackHandle: ModalHandle | undefined

      function closeInfo() {
        const previous = infoSession
        infoSession = undefined
        previous?.controller.abort()
        previous?.handle.close()
      }

      function closeFeedback() {
        feedbackHandle?.close()
        feedbackHandle = undefined
      }

      watch(active, (isActive) => {
        if (!isActive) {
          closeInfo()
          closeFeedback()
        }
      }, { flush: 'sync' })
      onScopeDispose(() => {
        closeInfo()
        closeFeedback()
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

        try {
          const res = await callApi<Api.FileApi.Res.PostFilesAdd>(addFolder(request, { pid, cname: dialogRes }))
          if (res.state)
            return true
          await modal.alert({
            title: '提示',
            content: res.message || '新建文件夹失败，请重试',
            keepPreviousVisible: true,
          }).catch(() => undefined)
          return newFolder(pid, dialogRes)
        }
        catch {
          await modal.alert({
            title: '提示',
            content: '新建文件夹失败，请重试',
            keepPreviousVisible: true,
          }).catch(() => undefined)
          return newFolder(pid, dialogRes)
        }
      }

      async function renameItem(item: Share.Entity.FilesItem): Promise<string | false> {
        const original = { fc: item.fc, n: item.n }
        const { name, extension } = splitRenameName(original)
        const input = ref(name)
        const error = ref('')
        const invalid = ref(false)
        const busy = ref(false)
        const editor = shallowRef<RenameFormHandle>()
        let renamed: string | false = false
        const fid = getFilesItemId(item)

        async function submit() {
          if (busy.value)
            return false
          error.value = ''
          invalid.value = false
          if (!input.value.trim() || /[\r\n]/.test(input.value)) {
            invalid.value = true
            error.value = !input.value.trim()
              ? (item.fc === 0 ? '文件夹名称不能为空' : '文件名不能为空')
              : '名称不能包含换行。'
            editor.value?.element?.focus()
            return false
          }
          if (input.value === name)
            return

          busy.value = true
          try {
            const fullName = composeRenamedName(original, input.value)
            const res = await callApi<Api.FileApi.Res.PostFilesBatchRename>(batchRenameFiles(request, {
              [`files_new_name[${fid}]`]: fullName,
            }))
            if (!res.state) {
              error.value = res.message || '保存失败，请重试。'
              return false
            }
            const actualName = 'data' in res && res.data && typeof res.data === 'object' && fid in res.data
              ? Reflect.get(res.data, fid)
              : undefined
            renamed = typeof actualName === 'string' && actualName ? actualName : fullName
          }
          catch {
            error.value = '保存失败，请重试。'
            return false
          }
          finally {
            busy.value = false
          }
        }

        const instance = modal.open({
          label: item.fc === 0 ? '重命名文件夹' : '重命名',
          keepPreviousVisible: true,
          immersive: false,
          initialFocus: () => editor.value?.element,
          showConfirm: false,
          showCancel: false,
          confirmOnEnter: false,
          content: () => (
            <RenameForm
              ref={editor}
              name={input.value}
              extension={extension}
              folder={item.fc === 0}
              busy={busy.value}
              error={error.value}
              invalid={invalid.value}
              retry={!!error.value && !invalid.value}
              onCancel={() => instance.close()}
              onInput={(value) => {
                input.value = value
                error.value = ''
                invalid.value = false
              }}
              onSubmit={async () => {
                if (busy.value)
                  return
                if (await submit() !== false)
                  instance.close()
              }}
            />
          ),
          get closeOnEscape() { return !busy.value },
          get closeOnBackdrop() { return !busy.value },
          get closeOnSwipe() { return !busy.value },
        })
        await instance.closed.catch(() => undefined)
        return renamed
      }

      async function deleteBatch(pid: string, items: Share.Entity.FilesItem[]): Promise<boolean> {
        const targets = items.map(item => ({ id: getFilesItemId(item), name: item.n }))
        const confirmed = await modal.confirm({
          title: '删除文件',
          keepPreviousVisible: true,
          content: `确定删除所选的 ${targets.length} 项吗？`,
          confirmText: '删除',
          confirmColor: 'error',
        }).catch(() => false)
        if (!confirmed)
          return false

        const fids = Object.fromEntries(targets.map(({ id }, index) => [`fid[${index}]`, id]))
        try {
          const res = await callApi<Api.FileApi.Res.PostRbDelete>(deleteFiles(request, { pid, ...fids }))
          if (res.state) {
            toast.success('已移入回收站', { compact: true })
            return true
          }
          toast.error(res.message || '删除失败', { compact: true })
          return false
        }
        catch {
          toast.error('删除失败，请重试', { compact: true })
          return false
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
            if (controller.signal.aborted)
              return
            if (!result.state || !result.data)
              throw new Error(result.message || '读取文件信息失败，请重试')
            state.data = result.data
          }
          catch (error) {
            if (!controller.signal.aborted)
              state.error = error instanceof Error ? error.message : '读取文件信息失败，请重试'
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

      function showFeedback(filename: string): void {
        if (!active())
          return
        closeFeedback()
        const handle = modal.open({
          label: '反馈错误',
          keepPreviousVisible: true,
          size: 'md',
          immersive: false,
          inset: false,
          showConfirm: false,
          showCancel: false,
          confirmOnEnter: false,
          closeOnBackdrop: true,
          content: () => <FileFeedback filename={filename} onSelect={() => handle.close()} onClose={() => handle.close()} />,
        })
        feedbackHandle = handle
        void handle.closed.then(() => {
          if (feedbackHandle === handle)
            feedbackHandle = undefined
        })
      }

      return {
        newFolder,
        renameItem,
        deleteBatch,
        showItemInfo,
        showFeedback,
      }
    },
  }

  return { runtime, prefs }
}
