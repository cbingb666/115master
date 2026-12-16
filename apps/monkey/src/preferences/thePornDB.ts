import { GM_addValueChangeListener, GM_getValue, GM_removeValueChangeListener, GM_setValue } from 'vite-plugin-monkey/dist/client'
import GM_VALUE_KEY from '@/constants/gm.value.key'

export interface ThePornDBConfig {
  apiKey: string
}

export const DEFAULT_THEPORNDB_CONFIG: Readonly<ThePornDBConfig> = Object.freeze({ apiKey: '' })

function normalize(value: unknown): Readonly<ThePornDBConfig> {
  return typeof value === 'string' && value.trim()
    ? Object.freeze({ apiKey: value.trim() })
    : DEFAULT_THEPORNDB_CONFIG
}

export function readThePornDB() {
  try {
    return normalize(GM_getValue(GM_VALUE_KEY.THEPORNDB_API_KEY))
  }
  catch {
    return undefined
  }
}

export function getEffectiveThePornDBConfig(config: Readonly<ThePornDBConfig> | undefined): Readonly<ThePornDBConfig> {
  if (!config || config.apiKey || !import.meta.env.DEV)
    return config ?? DEFAULT_THEPORNDB_CONFIG

  return normalize(import.meta.env.THEPORNDB_API_KEY)
}

export function saveThePornDB(expected: ThePornDBConfig, draft: ThePornDBConfig) {
  const current = readThePornDB()
  if (!current)
    return { status: 'failed' } as const
  if (current.apiKey !== expected.apiKey)
    return { status: 'changed', config: current } as const

  const config = normalize(draft.apiKey)
  try {
    GM_setValue(GM_VALUE_KEY.THEPORNDB_API_KEY, config.apiKey)
    return { status: 'saved', config } as const
  }
  catch {
    return { status: 'failed' } as const
  }
}

export function watchThePornDB(onChange: (config: Readonly<ThePornDBConfig>) => void) {
  if (typeof GM_addValueChangeListener !== 'function' || typeof GM_removeValueChangeListener !== 'function')
    return () => {}

  const id = GM_addValueChangeListener(GM_VALUE_KEY.THEPORNDB_API_KEY, (_, previous, next) => {
    if (previous !== next)
      onChange(normalize(next))
  })
  return () => GM_removeValueChangeListener(id)
}
