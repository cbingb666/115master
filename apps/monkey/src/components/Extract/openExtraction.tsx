import type { Share } from '@115master/drive115'
import type { AppModalService } from '@/app/modal'
import { ref, watch } from 'vue'
import { createExtraction } from '@/hooks/useExtraction'
import ExtractContent from './ExtractContent.vue'

interface ExtractOptions {
  file: Share.Entity.FilesItem
  api: Parameters<typeof createExtraction>[0]
  modal: Pick<AppModalService, 'open'>
  pick: (cid: string) => Promise<{ cid: string } | false>
}

/** 弹窗生命周期与目录选择；返回 true 表示文件已保存，可刷新调用方列表。 */
export async function openExtraction(options: ExtractOptions): Promise<boolean> {
  const extraction = createExtraction(options.api, options.file.pc)
  const picking = ref(false)
  const error = ref('')
  let saved = false

  async function save() {
    if (picking.value || extraction.state.phase !== 'ready' || !extraction.state.selected.size)
      return
    picking.value = true
    error.value = ''
    try {
      const target = await options.pick(options.file.pid || '0')
      if (target)
        await extraction.save(target.cid)
    }
    catch (cause) {
      error.value = cause instanceof Error ? cause.message : '无法选择保存目录，请重试'
    }
    finally {
      picking.value = false
    }
  }

  const handle = options.modal.open({
    title: '解压缩',
    size: 'xl',
    history: true,
    confirmOnEnter: false,
    showConfirm: false,
    cancelText: '关闭',
    onCancel: extraction.close,
    content: () => (
      <>
        {error.value && <p role="alert" class="bg-error/10 mb-3 rounded-xl p-3">{error.value}</p>}
        <ExtractContent
          name={options.file.n}
          state={extraction.state}
          picking={picking.value}
          onToggle={extraction.toggle}
          onSelectAll={extraction.selectAll}
          onNavigate={extraction.browse}
          onMore={extraction.loadMore}
          onUnlock={extraction.unlock}
          onRetry={extraction.retry}
          onSave={save}
        />
      </>
    ),
  })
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
