import type { PropType } from 'vue'
import type { JavOrigins } from '@/preferences/jav'
import { Button, Input } from '@115master/ui'
import { defineComponent, ref, useId } from 'vue'
import { DEFAULT_JAV_ORIGINS, normalizeJavOrigin } from '@/preferences/jav'
import { userSettings } from '@/utils/userSettings'

export default defineComponent({
  name: 'MovieSourcePreferences',

  props: {
    source: { type: String as PropType<keyof JavOrigins>, required: true },
  },

  setup({ source }) {
    const defaultOrigin = DEFAULT_JAV_ORIGINS[source]
    const origin = ref(userSettings.value.javOrigins[source])
    const originError = ref('')
    const feedback = ref<'saved' | 'failed'>()
    const inputId = useId()
    const errorId = `${inputId}-error`

    function edit(value: string) {
      origin.value = value
      originError.value = ''
      feedback.value = undefined
    }

    function commit(value: string) {
      const target = normalizeJavOrigin(value)
      if (!target) {
        originError.value = '请输入 http(s):// 开头的网址。'
        feedback.value = undefined
        return
      }
      originError.value = ''
      origin.value = target
      if (target === userSettings.value.javOrigins[source]) {
        feedback.value = undefined
        return
      }
      if (!userSettings.saveJavOrigin(source, target)) {
        feedback.value = 'failed'
        return
      }
      feedback.value = 'saved'
    }

    return () => (
      <form
        novalidate
        data-source-config={source}
        class="flex flex-col gap-2 py-3"
        onSubmit={(event) => {
          event.preventDefault()
          commit(origin.value)
        }}
      >
        <div class="flex items-center justify-between gap-2">
          <label for={inputId} class="text-sm">{source}</label>
          <Button
            size="xs"
            type="button"
            variant="ghost"
            class="shrink-0"
            disabled={origin.value === defaultOrigin}
            onClick={() => commit(defaultOrigin)}
          >
            恢复默认
          </Button>
        </div>
        <Input
          id={inputId}
          size="sm"
          class="w-full"
          type="url"
          data-origin-input={source}
          aria-describedby={originError.value ? errorId : undefined}
          aria-invalid={originError.value ? true : undefined}
          autocomplete="off"
          spellcheck={false}
          modelValue={origin.value}
          onUpdate:modelValue={value => edit(String(value))}
        />
        <Button
          type="submit"
          size="sm"
          variant="soft"
          class="self-end rounded-full"
          disabled={origin.value === userSettings.value.javOrigins[source]}
        >
          保存
        </Button>
        {originError.value && <p id={errorId} role="alert" class="text-error mt-1.5 text-xs">{originError.value}</p>}
        {feedback.value && (
          <p
            role={feedback.value === 'failed' ? 'alert' : 'status'}
            class={['mt-1.5 text-xs', feedback.value === 'failed' ? 'text-error' : 'ui-text-muted']}
          >
            {feedback.value === 'saved' ? '已保存' : '保存失败，请重试'}
          </p>
        )}
      </form>
    )
  },
})
