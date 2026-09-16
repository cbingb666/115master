import type { Drive115, Share } from '@115master/drive115'
import type { AppModalService } from '@/app/modal'
import type { ExtractionState } from '@/hooks/useExtraction'
import { ref, watch } from 'vue'
import { createExtraction } from '@/hooks/useExtraction'
import ExtractActions from './ExtractActions.vue'
import ExtractContent from './ExtractContent.vue'

interface ExtractOptions {
  file: Share.Entity.FilesItem
  api: Parameters<typeof createExtraction>[0]
  folders: Pick<Drive115['file'], 'addFolder' | 'getFilesWithFallback'>
  modal: Pick<AppModalService, 'open'>
  pick: (cid: string) => Promise<{ cid: string } | false>
}

/** 弹窗生命周期与目录选择；返回 true 表示文件已保存，可刷新调用方列表。 */
export async function openExtraction(options: ExtractOptions): Promise<boolean> {
  const extraction = createExtraction(options.api, options.file.pc)
  const password = ref('')
  const picking = ref(false)
  const preparing = ref(false)
  const error = ref('')
  const parent = options.file.fc === 1 ? options.file.cid ?? options.file.pid ?? '0' : options.file.pid || '0'
  const name = options.file.n.replace(/(?:\.tar)?\.(?:zip|rar|7z|tar|gz|bz2|xz|part)$/i, '') || options.file.n
  const form = `extract-password-${options.file.pc}`
  let folder: string | undefined
  let saved = false

  async function contents(path: string[] = []) {
    const items: ExtractionState['items'] = []
    let marker = ''
    do {
      const response = await options.api.getExtractInfo({
        pick_code: options.file.pc,
        paths: '文件',
        file_name: path.join('/'),
        page_count: 100,
        next_marker: marker,
      })
      if (extraction.state.phase !== 'ready')
        return { path, items: [] }
      if (!response.state)
        throw new Error(response.message || '读取压缩包内容失败，请重试')
      items.push(...response.data.list)
      marker = response.data.has_file === 'true' ? response.data.next_marker : ''
    } while (marker)
    return { path, items }
  }

  async function names() {
    const occupied = new Set<string>()
    let offset = 0
    while (extraction.state.phase === 'ready') {
      const response = await options.folders.getFilesWithFallback({
        aid: 1,
        cid: parent,
        offset,
        limit: 1150,
        show_dir: 1,
        o: 'file_name',
        asc: 1,
        fc_mix: 0,
        custom_order: 1,
      })
      if (!response.state)
        throw new Error(response.message || '读取当前目录失败，请重试')
      response.data.forEach(item => occupied.add(item.n))
      offset += response.data.length
      if (offset >= response.count)
        return occupied
      if (!response.data.length)
        throw new Error('当前目录列表不完整，请重试')
    }
    return occupied
  }

  async function create() {
    let occupied = await names()
    let index = 0
    while (extraction.state.phase === 'ready') {
      while (occupied.has(index ? `${name} (${index})` : name))
        index++
      const cname = index ? `${name} (${index})` : name
      const response = await options.folders.addFolder({ pid: parent, cname })
      if (response.state) {
        if (!('cid' in response) || !['string', 'number'].includes(typeof response.cid) || !response.cid)
          throw new Error('未收到新文件夹编号，请检查当前目录后重试')
        return String(response.cid)
      }
      // 通过目录内容确认重名，不将权限、配额等失败当成重名继续请求。
      occupied = await names()
      if (!occupied.has(cname))
        throw new Error(response.message || '创建同名文件夹失败，请重试')
    }
  }

  const handle = options.modal.open({
    label: '解压缩',
    get size() {
      return extraction.state.phase === 'ready' ? 'xl' as const : 'md' as const
    },
    inset: false,
    history: true,
    confirmOnEnter: false,
    showConfirm: false,
    showCancel: false,
    onCancel: extraction.close,
    actions: () => (
      <ExtractActions
        state={extraction.state}
        form={form}
        password={password.value}
        picking={picking.value}
        quick={preparing.value}
        onClose={() => {
          extraction.close()
          handle.close()
        }}
        onSave={() => save()}
        onQuick={() => save(true)}
      />
    ),
    content: () => (
      <ExtractContent
        name={options.file.n}
        state={extraction.state}
        form={form}
        password={password.value}
        onUpdate:password={(value: string) => password.value = value}
        picking={picking.value}
        error={error.value}
        onToggle={extraction.toggle}
        onNavigate={extraction.browse}
        onMore={extraction.loadMore}
        onUnlock={extraction.unlock}
        onRetry={extraction.retry}
        onQuick={() => save(true)}
      />
    ),
  })
  async function save(quick = false) {
    if (picking.value || extraction.state.phase !== 'ready' || extraction.state.loading || !extraction.state.items.length)
      return
    picking.value = true
    preparing.value = quick
    error.value = ''
    try {
      if (quick) {
        const root = await contents()
        if (extraction.state.phase !== 'ready' || !root.items.length)
          return
        const only = root.items.length === 1 ? root.items[0] : undefined
        const source = only?.file_category === 0 && only.file_name === name ? await contents([name]) : root
        if (extraction.state.phase !== 'ready')
          return
        folder ??= await create()
        if (!folder || extraction.state.phase !== 'ready')
          return
        if (!source.items.length) {
          saved = true
          handle.close()
          return
        }
        await extraction.save(folder, source)
        return
      }
      const target = await options.pick(parent)
      if (target)
        await extraction.save(target.cid)
    }
    catch (cause) {
      error.value = cause instanceof Error ? cause.message : quick ? '创建同名文件夹失败，请重试' : '无法选择保存目录，请重试'
    }
    finally {
      picking.value = false
      preparing.value = false
    }
  }

  const stop = watch(() => extraction.state.phase, (phase) => {
    if (phase !== 'done')
      return
    saved = true
    handle.close()
  })
  void extraction.start()
  try {
    await handle.closed
    return saved
  }
  finally {
    stop()
    extraction.close()
  }
}
