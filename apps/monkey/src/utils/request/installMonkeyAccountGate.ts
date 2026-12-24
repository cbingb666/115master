import { GM_deleteValue, GM_getValue, GM_setValue } from 'vite-plugin-monkey/dist/client'
import { installAccountGate, installFetchAccountGate } from './accountGate'

/** Install the persisted, cross-tab account gate used by all Monkey 115 transports. */
export function installMonkeyAccountGate(): void {
  installAccountGate({
    storage: {
      get: <T>(key: string) => GM_getValue<T>(key),
      set: (key: string, value: unknown) => GM_setValue(key, value),
      remove: (key: string) => {
        if (typeof GM_deleteValue === 'function')
          GM_deleteValue(key)
        else
          GM_setValue(key, undefined)
      },
    },
  })
  installFetchAccountGate()
}
