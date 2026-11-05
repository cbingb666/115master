import type { TextareaHandle } from '@115master/ui'
import { Button, Textarea } from '@115master/ui'
import { computed, defineComponent, shallowRef, useId } from 'vue'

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
    const field = shallowRef<TextareaHandle>()
    const errorId = `rename-error-${useId()}`
    const duplicateExtension = computed(() => props.extension && props.name.toLowerCase().endsWith(props.extension.toLowerCase()))
    expose({
      get element() { return field.value?.element },
      select: () => field.value?.select(),
    } satisfies RenameFormHandle)

    return () => (
      <div aria-busy={props.busy || undefined}>
        <div class="ui-field app-field-soft flex items-start gap-2 px-3 py-2" aria-invalid={props.invalid || undefined}>
          <Textarea
            ref={field}
            value={props.name}
            rows={1}
            class="field-sizing-content min-h-6! min-w-0 flex-1 resize-none border-0! bg-transparent! p-0! outline-none!"
            aria-label={props.folder ? '文件夹名称' : '文件名'}
            aria-invalid={props.invalid || undefined}
            aria-describedby={props.error ? errorId : undefined}
            readonly={props.busy}
            spellcheck={false}
            onInput={event => emit('input', (event.currentTarget as HTMLTextAreaElement).value)}
            onKeydown={(event) => {
              if (event.key !== 'Enter' || event.isComposing)
                return
              event.preventDefault()
              event.stopPropagation()
              emit('submit')
            }}
          />
          {props.extension && <span class="text-base-content/60 shrink-0" aria-label={`保留扩展名 ${props.extension}`}>{props.extension}</span>}
        </div>
        {props.error && <p id={errorId} role="alert" class="text-error mt-2 text-sm">{props.error}</p>}
        {duplicateExtension.value && (
          <div class="text-base-content/60 mt-2 text-sm">
            <p class="wrap-anywhere">
              将保存为：
              {props.name}
              {props.extension}
            </p>
            <Button
              class="mt-2"
              size="sm"
              variant="ghost"
              disabled={props.busy}
              onClick={() => {
                emit('input', props.name.slice(0, -props.extension.length))
                field.value?.focus()
              }}
            >
              去掉重复后缀
            </Button>
          </div>
        )}
        <div class="mt-6 flex justify-end gap-2">
          <Button variant="ghost" disabled={props.busy} onClick={() => emit('cancel')}>取消</Button>
          <Button color="primary" loading={props.busy} onClick={() => emit('submit')}>{props.busy ? '保存中…' : props.retry ? '重试' : '保存'}</Button>
        </div>
      </div>
    )
  },
})
