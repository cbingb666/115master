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
  /** 返回先前访问过的目录并恢复缓存；尚未访问时打开新目录。 */
  returnTo: (cid: string) => void
  back: () => void
  forward: () => void
  canBack: ComputedRef<boolean>
  canForward: ComputedRef<boolean>
}
