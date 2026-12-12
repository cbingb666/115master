import type { PlayerContext } from './usePlayerProvide'
import { useCssVar as useCssVarCore } from '@vueuse/core'

/**
 * 使用 css 变量
 */
export function useCssVar(ctx: Pick<PlayerContext, 'refs'>) {
  const prefix = '--x-player'

  const keys = {
    safeAreaBottom: `${prefix}-safe-area-bottom`,
    safeAreaTop: `${prefix}-safe-area-top`,
  }

  const safeAreaBottom = useCssVarCore(keys.safeAreaBottom, ctx.refs.rootRef, {
    initialValue: '0px',
  })
  const safeAreaTop = useCssVarCore(keys.safeAreaTop, ctx.refs.rootRef, {
    initialValue: '0px',
  })

  return {
    safeAreaBottom,
    safeAreaTop,
    keys,
  }
}
