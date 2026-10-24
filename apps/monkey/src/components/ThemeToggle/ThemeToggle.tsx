import type { ThemeMode } from '@/utils/theme'
import { defineComponent, onScopeDispose, ref } from 'vue'
import { userSettings } from '@/utils/userSettings'

interface ThemeOption {
  value: ThemeMode
  label: string
}

const OPTIONS: ThemeOption[] = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
]

const ThemeToggle = defineComponent({
  name: 'ThemeToggle',
  setup() {
    const currentMode = ref(userSettings.value.theme)
    onScopeDispose(userSettings.watch('theme', (_, mode) => currentMode.value = mode))

    return () => (
      <select
        aria-label="主题"
        class="app-field-soft select select-sm w-full appearance-none"
        value={currentMode.value}
        onChange={event => userSettings.value.theme = (event.target as HTMLSelectElement).value as ThemeMode}
      >
        {OPTIONS.map(opt => (
          <option key={opt.value} value={opt.value}>{opt.label}</option>
        ))}
      </select>
    )
  },
})

export default ThemeToggle
