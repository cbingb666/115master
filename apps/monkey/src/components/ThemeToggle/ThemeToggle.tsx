import type { SelectOption } from '@115master/ui'
import type { ThemeMode } from '@/utils/theme'
import { Select } from '@115master/ui'
import { defineComponent, onScopeDispose, ref } from 'vue'
import { userSettings } from '@/utils/userSettings'

const OPTIONS: readonly SelectOption<ThemeMode>[] = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
]

const ThemeToggle = defineComponent({
  name: 'ThemeToggle',
  props: {
    id: {
      type: String,
      default: undefined,
    },
  },
  setup(props) {
    const currentMode = ref(userSettings.value.theme)
    onScopeDispose(userSettings.watch('theme', (_, mode) => currentMode.value = mode))

    return () => (
      <Select<ThemeMode>
        id={props.id}
        aria-label="主题"
        size="sm"
        class="w-full"
        options={OPTIONS}
        modelValue={currentMode.value}
        onUpdate:modelValue={mode => userSettings.value.theme = mode}
      />
    )
  },
})

export default ThemeToggle
