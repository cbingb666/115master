import type { TextareaHandle } from '@115master/ui'
import { Button, Textarea } from '@115master/ui'
import { useEventListener } from '@vueuse/core'
import { computed, defineComponent, nextTick, onMounted, shallowRef, useId } from 'vue'
import { I, Icon } from '@/icons'
import { textOffsetAtPoint } from './textOffsetAtPoint'
import { useRenameEditor } from './useRenameEditor'
import { useReplacementDraft } from './useReplacementDraft'
import './RenameForm.css'

export interface RenameFormHandle {
  readonly element: HTMLTextAreaElement | undefined
  select: () => void
}

export default defineComponent({
  name: 'RenameForm',
  props: {
    name: { type: String, required: true },
    extension: { type: String, default: '' },
    folder: Boolean,
    busy: Boolean,
    error: { type: String, default: '' },
    invalid: Boolean,
    retry: Boolean,
  },
  emits: {
    input: (_value: string) => true,
    submit: () => true,
    cancel: () => true,
  },
  setup(props, { emit, expose }) {
    /** Keep the opening name's wrapped height; edits scroll instead of resizing the dialog. */
    const initialName = props.name
    const field = shallowRef<TextareaHandle>()
    const replacementField = shallowRef<HTMLInputElement>()
    const mirror = shallowRef<HTMLElement>()
    const editor = useRenameEditor(props, field, value => emit('input', value))
    // Native select fires after a mouse drag; keep the mirrored highlight in sync during it.
    useEventListener(() => field.value?.element, 'selectionchange', editor.readSelection)
    const replacementDraft = useReplacementDraft(editor.replacement, editor.replacing, replacementField, props)
    const history = computed(() => editor.replacing.value ? replacementDraft : editor)
    const canRestore = computed(() => editor.value.value !== initialName || editor.replacing.value)
    const id = useId()
    const errorId = `rename-error-${id}`
    const feedbackId = `rename-feedback-${id}`
    const hintId = `rename-hint-${id}`
    const replacementId = `rename-replacement-${id}`
    let drag: { pointerId: number, start: number } | undefined
    const modifier = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '') ? '⌘' : 'Ctrl'
    const duplicateExtension = computed(() => props.extension && editor.value.value.toLowerCase().endsWith(props.extension.toLowerCase()))
    const fragments = computed(() => {
      let offset = 0
      const result: { text: string, selected: boolean }[] = []
      for (const range of editor.displayRanges.value) {
        result.push({ text: editor.value.value.slice(offset, range.start), selected: false })
        result.push({ text: editor.value.value.slice(range.start, range.end), selected: true })
        offset = range.end
      }
      result.push({ text: `${editor.value.value.slice(offset)}\u200B`, selected: false })
      return result
    })
    onMounted(() => field.value?.element?.setSelectionRange(0, initialName.length))
    expose({
      get element() { return field.value?.element },
      select: () => {
        field.value?.select()
        editor.readSelection()
      },
    } satisfies RenameFormHandle)

    async function startReplacement() {
      editor.replacement.value = ''
      editor.replacing.value = true
      await nextTick()
      replacementField.value?.focus()
    }
    async function restoreInitialName() {
      if (props.busy || editor.composing.value || replacementDraft.composing.value)
        return
      editor.commit(initialName, initialName.length)
      await nextTick()
      field.value?.select()
      editor.readSelection()
    }
    function pointerOffset(event: PointerEvent) {
      return mirror.value ? textOffsetAtPoint(mirror.value, event.clientX, event.clientY, editor.value.value.length) : 0
    }
    function selectDrag(event: PointerEvent) {
      const input = field.value?.element
      if (!drag || drag.pointerId !== event.pointerId || !input)
        return
      const end = pointerOffset(event)
      input.setSelectionRange(Math.min(drag.start, end), Math.max(drag.start, end), end < drag.start ? 'backward' : 'forward')
      editor.readSelection()
    }
    function pointerdown(event: PointerEvent) {
      editor.pointerdown(event)
      const input = field.value?.element
      if (props.busy || editor.replacing.value || event.button !== 0 || !(event.ctrlKey || event.metaKey) || !input?.setPointerCapture)
        return
      // Ctrl/Cmd drag has browser-specific native behavior; only this gesture uses hit testing.
      event.preventDefault()
      drag = { pointerId: event.pointerId, start: pointerOffset(event) }
      input.focus()
      input.setPointerCapture(event.pointerId)
      selectDrag(event)
    }
    function pointerup(event: PointerEvent) {
      selectDrag(event)
      if (drag?.pointerId === event.pointerId) {
        field.value?.element?.releasePointerCapture(event.pointerId)
        drag = undefined
      }
      editor.readSelection()
    }
    function save() {
      if (props.busy || history.value.composing.value)
        return
      if (editor.replacing.value)
        editor.transform(editor.replacement.value)
      emit('submit')
    }
    function keydown(event: KeyboardEvent) {
      if (event.isComposing || history.value.composing.value || event.keyCode === 229)
        return
      history.value.keydown(event)
      if (event.key === 'Escape' && editor.replacing.value) {
        event.preventDefault()
        event.stopPropagation()
        editor.cancelReplacement()
      }
    }
    const icon = (name: typeof I[keyof typeof I]) => <Icon name={name} size="sm" aria-hidden="true" />

    return () => (
      <div class="rename-form" aria-busy={props.busy || undefined} onKeydown={keydown}>
        <header class="mb-5 flex items-center justify-between gap-3">
          <h2 class="m-0 text-lg font-semibold">{props.folder ? '重命名文件夹' : '重命名'}</h2>
          <div class="flex gap-1">
            <Button variant="ghost" size="sm" shape="square" aria-label="撤销" title={`撤销 (${modifier}+Z)`} disabled={props.busy || history.value.composing.value || !history.value.past.value.length} onClick={() => history.value.travel(false)}>{icon(I.RESTORE)}</Button>
            <Button variant="ghost" size="sm" shape="square" aria-label="重做" title={`重做 (${modifier}+Shift+Z)`} disabled={props.busy || history.value.composing.value || !history.value.future.value.length} onClick={() => history.value.travel(true)}>{icon(I.REDO)}</Button>
            <Button variant="ghost" size="sm" shape="square" aria-label="恢复初始名称" title="恢复初始名称" disabled={props.busy || editor.composing.value || replacementDraft.composing.value || !canRestore.value} onClick={restoreInitialName}>{icon(I.RESET)}</Button>
          </div>
        </header>
        <div class="rename-editor" aria-invalid={props.invalid || undefined}>
          <div class="rename-editor__name">
            <div class="rename-editor__text">
              <div class="rename-editor__sizer" aria-hidden="true">{initialName || '\u200B'}</div>
              <div ref={mirror} class="rename-editor__mirror" aria-hidden="true">{fragments.value.map((part, index) => part.selected ? <mark key={index}>{part.text}</mark> : part.text)}</div>
              <Textarea
                ref={field}
                value={editor.value.value}
                rows={1}
                class="rename-editor__control"
                aria-label={props.folder ? '文件夹名称' : '文件名'}
                aria-invalid={props.invalid || undefined}
                aria-describedby={props.error ? errorId : duplicateExtension.value ? feedbackId : !editor.ranges.value.length ? hintId : undefined}
                readonly={props.busy}
                spellcheck={false}
                onInput={editor.input}
                onBeforeinput={editor.beforeInput}
                onCompositionstart={editor.compositionStart}
                onCompositionend={editor.compositionEnd}
                onFocus={editor.focus}
                onBlur={editor.blur}
                onPointerdown={pointerdown}
                onPointermove={selectDrag}
                onPointercancel={() => { drag = undefined }}
                onClick={editor.click}
                onDblclick={editor.doubleClick}
                onSelect={editor.readSelection}
                onKeyup={editor.readSelection}
                onPointerup={pointerup}
                onPaste={editor.paste}
                onCopy={editor.copy}
                onCut={editor.cut}
                onScroll={() => {
                  if (mirror.value && field.value?.element)
                    mirror.value.scrollTop = field.value.element.scrollTop
                }}
                onKeydown={(event) => {
                  if (event.key !== 'Enter' || event.isComposing || editor.composing.value)
                    return
                  event.preventDefault()
                  event.stopPropagation()
                  save()
                }}
              />
            </div>
            {props.extension && <span dir="auto" class="app-file-name-wrap rename-editor__extension" aria-label={`保留扩展名 ${props.extension}`}>{props.extension}</span>}
          </div>
          <div class="rename-editor__context">
            <div class="rename-editor__replacement" aria-hidden={!editor.replacing.value} inert={!editor.replacing.value}>
              <label for={replacementId} class="ui-text-muted text-sm">{editor.ranges.value.length > 1 ? '每处替换为' : '替换为'}</label>
              <div class="rename-editor__replacement-row">
                <input
                  id={replacementId}
                  ref={replacementField}
                  class="rename-editor__replacement-input"
                  value={editor.replacement.value}
                  placeholder="输入新内容"
                  readonly={props.busy}
                  onBeforeinput={replacementDraft.beforeInput}
                  onInput={replacementDraft.input}
                  onCompositionstart={replacementDraft.compositionStart}
                  onCompositionend={replacementDraft.compositionEnd}
                  onKeydown={(event) => {
                    if (event.key !== 'Enter' || event.isComposing || replacementDraft.composing.value)
                      return
                    event.preventDefault()
                    event.stopPropagation()
                    editor.transform(editor.replacement.value)
                  }}
                />
                <div class="rename-editor__replacement-actions">
                  <Button variant="ghost" size="sm" disabled={props.busy} onClick={() => editor.transform(editor.replacement.value)}>
                    {icon(I.APPLY)}
                    替换
                  </Button>
                  <Button variant="ghost" size="sm" class="ui-text-muted rename-editor__cancel-replacement" aria-label="取消替换" disabled={props.busy} onClick={editor.cancelReplacement}>
                    {icon(I.CLOSE)}
                    取消
                  </Button>
                </div>
              </div>
            </div>
            <div class="rename-editor__actions" aria-hidden={editor.replacing.value || !editor.ranges.value.length} inert={editor.replacing.value || !editor.ranges.value.length}>
              <Button variant="ghost" size="sm" disabled={props.busy} onClick={startReplacement}>
                {icon(I.RENAME)}
                替换
              </Button>
              <Button variant="ghost" size="sm" disabled={props.busy} onClick={() => editor.transform('')}>
                {icon(I.BACKSPACE)}
                删除
              </Button>
            </div>
            <div id={hintId} class="rename-editor__hint text-base-content/65 text-xs leading-relaxed" aria-hidden={editor.replacing.value || !!editor.ranges.value.length} inert={editor.replacing.value || !!editor.ranges.value.length}>
              <div class="rename-editor__pointer-hint">
                {`双击选段，拖动选字，${modifier}＋拖动追加选区`}
              </div>
              <div class="rename-editor__touch-hint">长按选择文字，可删除或替换</div>
            </div>
          </div>
        </div>
        <span class="sr-only" role="status">{editor.displayRanges.value.length ? `已选 ${editor.displayRanges.value.length} 处` : ''}</span>
        <div class="rename-footer">
          <div class="rename-feedback text-sm">
            {props.error
              ? <p id={errorId} role="alert" tabindex={0} class="rename-feedback__message text-error">{props.error}</p>
              : duplicateExtension.value && (
                <>
                  <p id={feedbackId} role="status" tabindex={0} class="rename-feedback__message ui-text-muted">
                    将保存为：
                    {editor.value.value}
                    {props.extension}
                  </p>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={props.busy}
                    onClick={() => {
                      const name = editor.value.value.slice(0, -props.extension.length)
                      editor.commit(name, name.length)
                    }}
                  >
                    去掉重复后缀
                  </Button>
                </>
              )}
          </div>
          <div class="rename-footer__actions">
            <Button class="flex-auto sm:flex-none sm:rounded-lg" variant="ghost" disabled={props.busy} onClick={() => emit('cancel')}>取消</Button>
            <Button class="flex-auto sm:flex-none sm:rounded-lg" color="primary" loading={props.busy} onClick={save}>{props.busy ? '保存中…' : props.retry ? '重试' : '保存'}</Button>
          </div>
        </div>
      </div>
    )
  },
})
