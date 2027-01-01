import type { MediaRecordRow } from '@115master/media-library'
import type { ScrapableMediaCategory } from '@115master/movie-source'
import type { InputHandle } from '@115master/ui'
import type { PropType } from 'vue'
import { identifyMedia } from '@115master/movie-code'
import { getMovieSourceMeta, isMovieSourceId } from '@115master/movie-source'
import { Button, Input, Select } from '@115master/ui'
import { computed, defineComponent, nextTick, onBeforeUnmount, ref, shallowRef, useId, watch } from 'vue'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { identifyMatchQuery } from '@/mediaLibrary/store'
import { filmCode, LIBRARY_CATEGORY_LABELS } from '@/pages/library/model'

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
      ? <img class="ml-candidate-poster" src={src.value} alt="" referrerpolicy="no-referrer" />
      : <span class="ml-candidate-poster" aria-hidden="true" />
  },
})

type SearchSource = 'online' | 'library'
type EditorAction = SearchSource | 'save' | 'ignore'
type CategoryOption = 'auto' | ScrapableMediaCategory

const queryCategories = [
  { value: 'movie', label: '电影' },
  { value: 'tv_episode', label: '剧集' },
  { value: 'anime', label: '动画' },
  { value: 'jav_code', label: '番号' },
] as const

interface CandidateList {
  source: SearchSource
  records: MediaRecordRow[]
  selected?: MediaRecordRow['mediaKey']
}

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
    const detected = identifyMedia({ filename: props.fileName }, { mode: 'strict' }).parsed
    const title = ref(detected.javCode ?? props.title ?? '')
    const year = ref(props.year ? String(props.year) : '')
    const original = shallowRef<Awaited<ReturnType<typeof store.getMatchFileContext>>>(detected)
    const category = ref<CategoryOption>('auto')
    const categories = computed(() => {
      const inferred = identifyMatchQuery(title.value.trim(), undefined, original.value).parsed.category
      const label = queryCategories.find(option => option.value === inferred)?.label ?? '电影'
      return [{ value: 'auto' as const, label: `自动（${label}）` }, ...queryCategories]
    })
    const titleInput = ref<InputHandle>()
    const yearInput = ref<InputHandle>()
    const candidateHeading = ref<HTMLElement>()
    const candidateName = useId()
    const candidates = shallowRef<CandidateList>()
    const notice = shallowRef<{ tone: 'error' | 'empty', text: string }>()
    const pending = ref<EditorAction>()
    const controller = new AbortController()
    const { signal } = controller
    onBeforeUnmount(() => controller.abort())
    void store.getMatchFileContext(props.fileUid).then((context) => {
      if (context && !signal.aborted) {
        original.value = context
        if (context.candidates?.length && !pending.value)
          candidates.value = { source: 'online', records: context.candidates }
      }
    }, () => {})

    async function run(action: EditorAction, task: () => Promise<void>) {
      if (pending.value)
        return
      pending.value = action
      notice.value = undefined
      try {
        await task()
      }
      catch (error) {
        if (!signal.aborted) {
          const text = error instanceof Error && /[\u4E00-\u9FFF]/.test(error.message)
            ? error.message
            : '暂时无法完成，请稍后重试。'
          notice.value = { tone: 'error', text }
        }
      }
      finally {
        pending.value = undefined
      }
    }

    function search(source: SearchSource) {
      if (pending.value)
        return
      const name = title.value.trim()
      const date = year.value.trim()
      if (!name && source === 'online') {
        notice.value = { tone: 'error', text: '请输入片名或番号。' }
        titleInput.value?.focus()
        return
      }
      if (date && (!/^\d{4}$/.test(date) || Number(date) < 1880 || Number(date) > 2100)) {
        notice.value = { tone: 'error', text: '请填写有效的四位年份，或留空。' }
        yearInput.value?.focus()
        return
      }
      const value = date ? Number(date) : undefined
      const override = category.value === 'auto' ? undefined : category.value
      void run(source, async () => {
        const records = source === 'library'
          ? await store.findLibraryMatches(name, value)
          : await store.previewMatchCandidates(props.fileUid, name, value, signal, override)
        if (signal.aborted)
          return
        if (!records.length) {
          notice.value = { tone: 'empty', text: '影库中没有符合条件的影片，请修改片名或年份。' }
          return
        }
        candidates.value = {
          source,
          records,
          selected: records.length === 1 ? records[0].mediaKey : undefined,
        }
        await nextTick()
        candidateHeading.value?.focus()
      })
    }

    function save(change: MediaRecordRow | 'ignore') {
      void run(change === 'ignore' ? 'ignore' : 'save', async () => {
        await store.correctMatch(props.fileUid, change)
        if (!signal.aborted)
          emit('saved')
      })
    }

    function back() {
      if (!candidates.value)
        return false
      if (!pending.value) {
        candidates.value = undefined
        notice.value = undefined
        void nextTick(() => titleInput.value?.focus())
      }
      return true
    }

    expose({ back })

    return () => {
      const selection = candidates.value
      const selected = selection?.records.find(item => item.mediaKey === selection.selected)
      const busy = !!pending.value
      return (
        <form
          class="ml-editor"
          data-ml-editor=""
          onSubmit={(event) => {
            event.preventDefault()
            if (!selection)
              search('online')
            else if (selected)
              save(selected)
          }}
        >
          <div class="ml-body">
            <div class="ml-editor-file">
              <p class="ui-text-muted text-xs">网盘文件</p>
              <p class="mt-1 text-sm font-semibold wrap-anywhere select-text">{props.fileName}</p>
            </div>
            {selection
              ? (
                  <>
                    <h3 ref={candidateHeading} tabindex={-1} class="mb-2 text-sm font-semibold">
                      {selection.source === 'library' ? '选择影库影片' : '核对查询结果'}
                    </h3>
                    <fieldset class="grid min-w-0 gap-2">
                      <legend class="sr-only">匹配影片</legend>
                      {selection.records.map((item) => {
                        const sources = item.sources.map(source => isMovieSourceId(source) ? getMovieSourceMeta(source).name : source)
                        const code = item.mediaType === 'jav' ? filmCode(item.ids.javCode) : undefined
                        const details = [LIBRARY_CATEGORY_LABELS[item.mediaType], code, item.year ?? '年份未知', sources.join('、') || '本地影库']
                        return (
                          <label key={item.mediaKey} class="ml-candidate" data-ml-candidate="">
                            <input
                              type="radio"
                              name={candidateName}
                              checked={selection.selected === item.mediaKey}
                              disabled={busy}
                              onChange={() => candidates.value = { ...selection, selected: item.mediaKey }}
                            />
                            <CandidatePoster record={item} />
                            <span class="min-w-0 flex-1 wrap-anywhere">
                              <strong class="text-sm">{item.title}</strong>
                              {item.originalTitle && item.originalTitle !== item.title && (
                                <span class="ui-text-muted block text-xs">{item.originalTitle}</span>
                              )}
                              <span class="ui-text-muted mt-1 block text-xs">{details.filter(Boolean).join(' · ')}</span>
                            </span>
                          </label>
                        )
                      })}
                    </fieldset>
                  </>
                )
              : (
                  <>
                    <div class="grid grid-cols-[minmax(0,1fr)_5.5rem] gap-3">
                      <label class="grid min-w-0 gap-2 text-sm">
                        片名或番号
                        <Input ref={titleInput} data-ml-edit-title="" aria-label="匹配片名" placeholder="输入片名或番号" modelValue={title.value} disabled={busy} onUpdate:modelValue={v => title.value = String(v)} />
                      </label>
                      <label class="grid min-w-0 gap-2 text-sm">
                        年份
                        <Input ref={yearInput} aria-label="匹配年份" placeholder="可选" inputmode="numeric" maxlength={4} modelValue={year.value} disabled={busy} onUpdate:modelValue={v => year.value = String(v)} />
                      </label>
                    </div>
                    <label class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                      在线查询类型
                      <Select<CategoryOption> size="sm" class="max-w-full" options={categories.value} modelValue={category.value} disabled={busy} onUpdate:modelValue={value => category.value = value} />
                    </label>
                    <div class="ml-editor-buttons">
                      <Button type="button" variant="outline" loading={pending.value === 'library'} disabled={busy} onClick={() => search('library')}>从影库选片</Button>
                      <Button type="submit" color="primary" loading={pending.value === 'online'} disabled={busy}>在线查询</Button>
                    </div>
                    {pending.value && pending.value !== 'ignore' && <p role="status" class="sr-only">正在查询影片</p>}
                  </>
                )}
            {notice.value && (
              <p role={notice.value.tone === 'error' ? 'alert' : 'status'} class={['mt-4 text-sm wrap-anywhere', notice.value.tone === 'error' ? 'text-error' : 'ui-text-muted']}>
                {notice.value.text}
              </p>
            )}
          </div>
          <footer>
            {selection
              ? (
                  <div class="ml-editor-buttons">
                    <Button type="button" variant="outline" disabled={busy} onClick={back}>修改查询</Button>
                    <Button type="submit" color="primary" loading={pending.value === 'save'} disabled={busy || !selected}>保存匹配</Button>
                  </div>
                )
              : (
                  <div class="ml-editor-ignore">
                    <span>可在全部记录里恢复匹配</span>
                    <Button type="button" size="sm" variant="ghost" loading={pending.value === 'ignore'} disabled={busy} onClick={() => save('ignore')}>忽略此视频</Button>
                  </div>
                )}
          </footer>
        </form>
      )
    }
  },
})
