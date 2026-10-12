import type { ComputedRef, Ref, ShallowRef } from 'vue'

export interface NavSource {
  cid: Readonly<Ref<string>>
  area: Readonly<Ref<string>>
}

export interface NavEntry extends NavSource {
  id: number
  active: ShallowRef<boolean>
  refresh: ShallowRef<number>
}

export interface HistoryNav extends NavSource {
  entries: Readonly<Ref<NavEntry[]>>
  current: Readonly<Ref<NavEntry | undefined>>
  push: (cid: string) => void
  back: () => void
  forward: () => void
  canBack: ComputedRef<boolean>
  canForward: ComputedRef<boolean>
}
