import { GM_addValueChangeListener, GM_getValue, GM_removeValueChangeListener, GM_setValue } from 'vite-plugin-monkey/dist/client'
import GM_VALUE_KEY from '@/constants/gm.value.key'
import { randomUUID } from '@/utils/randomUUID'

const key = GM_VALUE_KEY.TMDB

function read() {
  const value = GM_getValue<{ token: string, id: string }>(key)
  if (typeof value?.token === 'string' && value.token && typeof value.id === 'string' && value.id)
    return value
}

export function tmdbConfigId() {
  try {
    return read()?.id
  }
  catch {}
}

export function tmdbToken(id: string) {
  const current = read()
  return current?.id === id ? current.token : undefined
}

export function saveTmdb(expected: string | undefined, input: string) {
  try {
    const current = read()
    if (current?.id !== expected)
      return 'changed'
    const token = input.trim()
    if (token !== (current?.token ?? ''))
      GM_setValue(key, token ? { token, id: randomUUID() } : null)
    return 'saved'
  }
  catch {
    return 'failed'
  }
}

export function watchTmdb(onChange: () => void) {
  if (typeof GM_addValueChangeListener !== 'function' || typeof GM_removeValueChangeListener !== 'function')
    return () => {}
  const id = GM_addValueChangeListener(key, onChange)
  return () => GM_removeValueChangeListener(id)
}
