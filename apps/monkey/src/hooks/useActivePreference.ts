import type { MaybeRefOrGetter, Ref } from 'vue'
import { shallowRef, toValue, watch } from 'vue'

/** 当前访问响应和保存偏好；隐藏访问保留原值，重新激活时不追平全局偏好。 */
export function useActivePreference<T extends string | number>(
  saved: Ref<T>,
  active: MaybeRefOrGetter<boolean>,
  value: Ref<T> = shallowRef(saved.value) as Ref<T>,
): Ref<T> {
  watch(value, (next) => {
    if (toValue(active))
      saved.value = next
  }, { flush: 'sync' })
  watch(saved, (next) => {
    if (toValue(active))
      value.value = next
  }, { flush: 'sync' })
  return value
}
