import type { HistoryNav, NavEntry } from './types'
import { computed, shallowRef } from 'vue'

/** 内存导航为每次访问保留独立页面，后退只切换当前访问。 */
export function useStackNav(initial: string): HistoryNav {
  let serial = 0
  function create(cid: string): NavEntry {
    return { id: ++serial, cid: shallowRef(cid), area: shallowRef(''), active: shallowRef(false), refresh: shallowRef(0) }
  }
  const entries = shallowRef([create(initial)])
  const cursor = shallowRef(0)
  const current = computed(() => entries.value[cursor.value])
  current.value!.active.value = true
  const cid = computed(() => current.value?.cid.value ?? initial)
  const area = computed(() => '')
  const canBack = computed(() => cursor.value > 0)
  const canForward = computed(() => cursor.value < entries.value.length - 1)

  function push(target: string) {
    current.value!.active.value = false
    entries.value = [...entries.value.slice(0, cursor.value + 1), create(target)]
    cursor.value = entries.value.length - 1
    current.value!.active.value = true
  }

  function back() {
    if (!canBack.value)
      return
    current.value!.active.value = false
    cursor.value--
    current.value!.active.value = true
  }

  function forward() {
    if (!canForward.value)
      return
    current.value!.active.value = false
    cursor.value++
    current.value!.active.value = true
    current.value!.refresh.value++
  }

  function returnTo(target: string) {
    if (target === cid.value)
      return
    for (let index = cursor.value - 1; index >= 0; index--) {
      if (entries.value[index]!.cid.value === target) {
        current.value!.active.value = false
        cursor.value = index
        current.value!.active.value = true
        return
      }
    }
    push(target)
  }

  return { cid, area, entries, current, push, returnTo, back, forward, canBack, canForward }
}
