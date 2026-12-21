import type { Forest } from '@115master/ad-classifier/tree'
import type { Share } from '@115master/drive115'
import { createTree } from '@115master/ad-classifier/tree'
import { shallowRef, watchEffect } from 'vue'

declare const __LOCAL_AD_FOREST__: Forest | null

type FileRow = Pick<Share.Entity.FilesItem, 'fc' | 'n' | 's'>

export function badgeQueue(forest: Forest) {
  const classify = createTree(forest)
  const cache = new Map<string, boolean>()
  const pending = new Set<() => void>()
  let scheduled = false

  function flush() {
    let count = 0
    for (const task of pending) {
      pending.delete(task)
      task()
      if (++count === 64)
        break
    }
    scheduled = pending.size > 0
    if (scheduled)
      requestAnimationFrame(flush)
  }

  return (row: FileRow, update: (hit: boolean) => void) => {
    const { n: name, s, fc } = row
    const size = Number(s)
    if (fc !== 1 || !name?.trim() || !/^\d+$/.test(String(s)) || !Number.isSafeInteger(size))
      return
    const key = JSON.stringify([name, size])
    const hit = cache.get(key)
    if (hit !== undefined) {
      update(hit)
      return
    }
    const task = () => {
      try {
        const candidate = cache.get(key) ?? classify({ name, size }).candidate
        if (cache.size >= 1024)
          cache.delete(cache.keys().next().value!)
        cache.set(key, candidate)
        update(candidate)
      }
      catch {
        update(false)
      }
    }
    pending.add(task)
    if (!scheduled) {
      scheduled = true
      queueMicrotask(flush)
    }
    return () => pending.delete(task)
  }
}

function load() {
  try {
    if (typeof __LOCAL_AD_FOREST__ !== 'undefined' && __LOCAL_AD_FOREST__)
      return badgeQueue(__LOCAL_AD_FOREST__)
  }
  catch {
    return undefined
  }
}

const schedule = load()

export function useAdBadge(file: () => FileRow | undefined, queue = schedule) {
  const hit = shallowRef(false)
  if (queue) {
    watchEffect((cleanup) => {
      hit.value = false
      const row = file()
      const cancel = row && queue(row, value => hit.value = value)
      if (cancel)
        cleanup(cancel)
    }, { flush: 'sync' })
  }
  return hit
}
