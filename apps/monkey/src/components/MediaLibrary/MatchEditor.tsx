import type { MediaRecordRow } from '@115master/media-library'
import type { PropType } from 'vue'
import { Button, Input, useToast } from '@115master/ui'
import { defineComponent, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useMediaLibraryStore } from '@/mediaLibrary'

const CandidatePoster = defineComponent({
  props: { record: { type: Object as PropType<MediaRecordRow>, required: true } },
  setup(props) {
    const src = ref<string>()
    watch(() => props.record, async (record, _, cleanup) => {
      src.value = undefined
      if (!record.poster)
        return
      if (record.mediaType !== 'jav') {
        src.value = record.poster.url
        return
      }
      const controller = new AbortController()
      let url: string | undefined
      cleanup(() => {
        controller.abort()
        if (url)
          URL.revokeObjectURL(url)
      })
      try {
        const { readCandidatePoster } = await import('@/pages/library/artwork')
        const blob = await readCandidatePoster(record, controller.signal)
        if (blob && !controller.signal.aborted) {
          url = URL.createObjectURL(blob)
          src.value = url
        }
      }
      catch {
        // 图片不可用时仍允许根据片名、年份、来源核对。
      }
    }, { immediate: true })
    return () => src.value
      ? <img class="h-20 w-14 shrink-0 rounded object-cover" src={src.value} alt="候选海报" referrerpolicy="no-referrer" />
      : <span class="ui-text-muted w-14 shrink-0 text-xs">暂无海报</span>
  },
})

export default defineComponent({
  name: 'MatchEditor',
  props: {
    fileUid: { type: String, required: true },
    fileName: { type: String, required: true },
    title: String,
    year: Number,
    ignored: Boolean,
  },
  emits: ['close', 'saved'],
  setup(props, { emit }) {
    const store = useMediaLibraryStore()
    const toast = useToast()
    const title = ref(props.title ?? '')
    const year = ref(props.year ? String(props.year) : '')
    const candidates = shallowRef<MediaRecordRow[]>([])
    const message = ref('')
    const busy = ref(false)
    const controller = new AbortController()
    const { signal } = controller
    onBeforeUnmount(() => controller.abort())

    async function run(task: () => Promise<void>) {
      if (busy.value)
        return
      busy.value = true
      message.value = ''
      try {
        await task()
      }
      catch (error) {
        message.value = error instanceof Error && /[\u4E00-\u9FFF]/.test(error.message) ? error.message : '暂时无法完成，请稍后重试。'
      }
      finally {
        busy.value = false
      }
    }

    function search(local: boolean) {
      void run(async () => {
        const name = title.value.trim()
        const date = year.value.trim()
        if (!name && !local)
          throw new Error('请输入片名。')
        if (date && (!/^\d{4}$/.test(date) || Number(date) < 1880 || Number(date) > 2100))
          throw new Error('请填写有效的四位年份，或留空。')
        const value = date ? Number(date) : undefined
        candidates.value = local
          ? await store.findLibraryMatches(name, value)
          : [await store.previewMatch(props.fileUid, name, value, signal)]
        if (!candidates.value.length)
          message.value = '影库中没有符合条件的影片，请修改片名或年份。'
      })
    }

    function save(change: MediaRecordRow | 'ignore' | 'restore') {
      void run(async () => {
        await store.correctMatch(props.fileUid, change)
        toast.info(change === 'ignore' ? '已忽略此视频' : change === 'restore' ? '已恢复自动匹配' : '已更正影库匹配')
        emit('saved')
      })
    }

    function edit() {
      candidates.value = []
      void nextTick(() => document.querySelector<HTMLInputElement>('[data-ml-edit-title]')?.focus())
    }

    return () => (
      <section
        class="bg-base-200 text-base-content my-2 grid w-full min-w-0 gap-3 rounded-xl p-3 text-left text-sm"
        data-ml-editor=""
        onKeydown={(event) => {
          if (event.key === 'Escape' && !event.isComposing) {
            event.preventDefault()
            emit('close')
          }
        }}
      >
        <strong class="wrap-anywhere">{props.fileName}</strong>
        <p class="ui-text-muted text-xs">只修改影库识别信息，不改网盘文件名。</p>
        {candidates.value.length
          ? (
              <>
                {candidates.value.map(item => (
                  <div key={item.mediaKey} class="flex min-w-0 items-center gap-3" data-ml-candidate="">
                    <CandidatePoster record={item} />
                    <div class="min-w-0 flex-1 wrap-anywhere">
                      <b>{item.title}</b>
                      <p class="ui-text-muted text-xs">{`${item.year ?? '年份未知'} · ${item.sources.join('、') || '本地影库'}`}</p>
                    </div>
                    <Button size="sm" color="primary" disabled={busy.value} onClick={() => save(item)}>确认绑定</Button>
                  </div>
                ))}
                <Button size="sm" disabled={busy.value} onClick={edit}>返回修改</Button>
              </>
            )
          : (
              <>
                <div class="flex min-w-0 gap-2">
                  <Input data-ml-edit-title="" class="min-w-0 flex-1" aria-label="匹配片名" placeholder="片名" modelValue={title.value} disabled={busy.value} onUpdate:modelValue={v => title.value = String(v)} />
                  <Input class="w-24" aria-label="匹配年份" placeholder="年份可选" inputmode="numeric" maxlength={4} modelValue={year.value} disabled={busy.value} onUpdate:modelValue={v => year.value = String(v)} />
                </div>
                <div class="flex flex-wrap gap-2">
                  <Button size="sm" color="primary" disabled={busy.value} onClick={() => search(false)}>查询影片</Button>
                  <Button size="sm" disabled={busy.value} onClick={() => search(true)}>从影库选片</Button>
                  <Button size="sm" variant="ghost" disabled={busy.value} onClick={() => save(props.ignored ? 'restore' : 'ignore')}>{props.ignored ? '恢复匹配' : '忽略此视频'}</Button>
                </div>
              </>
            )}
        {message.value && <p role="alert" class="text-warning text-xs wrap-anywhere">{message.value}</p>}
        <Button size="sm" variant="ghost" onClick={() => emit('close')}>取消</Button>
      </section>
    )
  },
})
