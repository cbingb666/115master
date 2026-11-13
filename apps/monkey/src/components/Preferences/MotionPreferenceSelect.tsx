import type { MotionPreference } from '@115master/ui'
import { defineComponent, onScopeDispose, ref } from 'vue'
import { initMotionPreference } from '@/utils/motion'
import { userSettings } from '@/utils/userSettings'

const options = [
  { value: 'system', label: '跟随系统' },
  { value: 'reduce', label: '减少动画' },
  { value: 'standard', label: '标准动画' },
] satisfies { value: MotionPreference, label: string }[]

export const MotionPreferenceSelect = defineComponent({
  name: 'MotionPreferenceSelect',

  setup() {
    initMotionPreference()
    const current = ref(userSettings.value.motion)
    onScopeDispose(userSettings.watch('motion', (_, mode) => current.value = mode))

    return () => (
      <select
        aria-label="动画"
        class="app-field-soft select select-sm w-full appearance-none"
        value={current.value}
        onChange={(event) => {
          const target = event.currentTarget
          if (!(target instanceof HTMLSelectElement))
            return
          const selected = options.find(option => option.value === target.value)
          if (selected)
            userSettings.value.motion = selected.value
        }}
      >
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    )
  },
})
