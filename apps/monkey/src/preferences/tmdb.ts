import { GM_addValueChangeListener, GM_getValue, GM_removeValueChangeListener, GM_setValue } from 'vite-plugin-monkey/dist/client'
import GM_VALUE_KEY from '@/constants/gm.value.key'
import { randomUUID } from '@/utils/randomUUID'

const key = GM_VALUE_KEY.TMDB

export const DEV_TMDB_CONFIG_ID = 'dev-env-tmdb'

export interface EffectiveTmdbConfig {
  configId: string | undefined
  token: string
  source: 'saved' | 'dev' | 'none'
}

function read() {
  const value = GM_getValue<{ token: string, id: string }>(key)
  if (typeof value?.token === 'string' && value.token && typeof value.id === 'string' && value.id)
    return value
}

function readSafe() {
  try {
    return read()
  }
  catch {
    return undefined
  }
}

export function tmdbConfigId() {
  return readSafe()?.id
}

export function tmdbToken(id: string) {
  const current = read()
  return current?.id === id ? current.token : undefined
}

export function getEffectiveTmdbConfig(): EffectiveTmdbConfig {
  const saved = readSafe()
  if (saved)
    return { configId: saved.id, token: saved.token, source: 'saved' }
  if (!import.meta.env.DEV)
    return { configId: undefined, token: '', source: 'none' }
  const devToken = import.meta.env.TMDB_API_KEY?.trim()
  if (devToken)
    return { configId: DEV_TMDB_CONFIG_ID, token: devToken, source: 'dev' }
  return { configId: undefined, token: '', source: 'none' }
}

export function getEffectiveTmdbConfigId(): string | undefined {
  return getEffectiveTmdbConfig().configId
}

export function getEffectiveTmdbToken(id: string): string | undefined {
  const saved = readSafe()
  if (saved)
    return saved.id === id ? saved.token : undefined
  if (import.meta.env.DEV && id === DEV_TMDB_CONFIG_ID) {
    const devToken = import.meta.env.TMDB_API_KEY?.trim()
    return devToken || undefined
  }
  return undefined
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
