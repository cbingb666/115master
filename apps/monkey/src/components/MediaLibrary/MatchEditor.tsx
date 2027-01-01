import type { MediaRecordRow } from '@115master/media-library'
import type { PropType } from 'vue'
import { Button, Input } from '@115master/ui'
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
  },
  emits: ['saved'],
  setup(props, { emit, expose }) {
    const store = useMediaLibraryStore()
    const selected = ref(0)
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

    function save(change: MediaRecordRow | 'ignore') {
      void run(async () => {
        await store.correctMatch(props.fileUid, change)
        if (!signal.aborted)
          emit('saved')
      })
    }

    expose({
      back() {
        if (!candidates.value.length)
          return false
        candidates.value = []
        selected.value = 0
        message.value = ''
        void nextTick(() => document.querySelector<HTMLInputElement>('[data-ml-edit-title]')?.focus())
        return true
      },
    })

    return () => (
      <form
        class="ml-editor"
        data-ml-editor=""
        onSubmit={(event) => {
          event.preventDefault()
          const item = candidates.value[selected.value]
          if (item)
            save(item)
          else
            search(false)
        }}
      >
        <div class="ml-body">
          <p class="ui-text-muted text-xs">网盘文件</p>
          <h3 class="mt-1 mb-6 text-sm font-semibold wrap-anywhere">{props.fileName}</h3>
          {candidates.value.length
            ? (
                <fieldset class="grid min-w-0 gap-2">
                  <legend class="ui-text-muted mb-2 text-xs">核对影片</legend>
                  {candidates.value.map((item, index) => (
                    <label key={item.mediaKey} class="ml-candidate" data-ml-candidate="">
                      <CandidatePoster record={item} />
                      <span class="min-w-0 flex-1 wrap-anywhere">
                        <strong class="text-base">{item.title}</strong>
                        <span class="ui-text-muted mt-1 block text-xs">{`${item.year ?? '年份未知'} · ${item.sources.join('、') || '本地影库'}`}</span>
                      </span>
                      {candidates.value.length > 1 && (
                        <input type="radio" name="candidate" checked={selected.value === index} disabled={busy.value} onChange={() => selected.value = index} />
                      )}
                    </label>
                  ))}
                </fieldset>
              )
            : (
                <>
                  <div class="grid grid-cols-[minmax(0,1fr)_6rem] gap-3">
                    <label class="grid min-w-0 gap-2 text-sm">
                      片名
                      <Input data-ml-edit-title="" aria-label="匹配片名" placeholder="输入片名" modelValue={title.value} disabled={busy.value} onUpdate:modelValue={v => title.value = String(v)} />
                    </label>
                    <label class="grid min-w-0 gap-2 text-sm">
                      年份
                      <Input aria-label="匹配年份" placeholder="可选" inputmode="numeric" maxlength={4} modelValue={year.value} disabled={busy.value} onUpdate:modelValue={v => year.value = String(v)} />
                    </label>
                  </div>
                  <button type="button" class="ml-text-action mt-3" disabled={busy.value} onClick={() => search(true)}>从影库选片</button>
                </>
              )}
          {message.value && <p role="alert" class="text-error mt-4 text-sm wrap-anywhere">{message.value}</p>}
        </div>
        <footer>
          <p class="ui-text-muted mb-3 text-xs">只修改影库识别信息，不改网盘文件名。</p>
          <div class="flex items-center gap-4">
            {!candidates.value.length && <button type="button" class="ml-text-action ui-text-muted" disabled={busy.value} onClick={() => save('ignore')}>忽略此视频</button>}
            <Button type="submit" class="flex-1" color="primary" loading={busy.value} disabled={busy.value}>{candidates.value.length ? '确认绑定' : '查询影片'}</Button>
          </div>
        </footer>
      </form>
    )
  },
})
