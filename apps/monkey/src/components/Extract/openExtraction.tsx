import type { Share } from '@115master/drive115'
import type { AppModalService } from '@/app/modal'
import { ref, watch } from 'vue'
import { createExtraction } from '@/hooks/useExtraction'
import ExtractActions from './ExtractActions.vue'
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
    if (picking.value || extraction.state.phase !== 'ready' || extraction.state.loading || !extraction.state.items.length)
      return
    picking.value = true
    error.value = ''
    try {
      const target = await options.pick(options.file.fc === 1 ? options.file.cid ?? options.file.pid ?? '0' : options.file.pid || '0')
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
        picking={picking.value}
        onClose={() => {
          extraction.close()
          handle.close()
        }}
        onSave={save}
      />
    ),
    content: () => (
      <ExtractContent
        name={options.file.n}
        state={extraction.state}
        picking={picking.value}
        error={error.value}
        onToggle={extraction.toggle}
        onNavigate={extraction.browse}
        onMore={extraction.loadMore}
        onUnlock={extraction.unlock}
        onRetry={extraction.retry}
        onSave={save}
      />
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
