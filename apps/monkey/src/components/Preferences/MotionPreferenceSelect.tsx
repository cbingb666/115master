import type { MotionPreference, SelectOption } from '@115master/ui'
import { Select } from '@115master/ui'
import { defineComponent, onScopeDispose, ref } from 'vue'
import { initMotionPreference } from '@/utils/motion'
import { userSettings } from '@/utils/userSettings'

const options: readonly SelectOption<MotionPreference>[] = [
  { value: 'system', label: '跟随系统' },
  { value: 'reduce', label: '减少动画' },
  { value: 'standard', label: '标准动画' },
]

export const MotionPreferenceSelect = defineComponent({
  name: 'MotionPreferenceSelect',

  props: {
    id: {
      type: String,
      default: undefined,
    },
  },

  setup(props) {
    initMotionPreference()
    const current = ref(userSettings.value.motion)
    onScopeDispose(userSettings.watch('motion', (_, mode) => current.value = mode))

    return () => (
      <Select<MotionPreference>
        id={props.id}
        aria-label="动画"
        size="sm"
        class="w-full"
        options={options}
        modelValue={current.value}
        onUpdate:modelValue={mode => userSettings.value.motion = mode}
      />
    )
  },
})
