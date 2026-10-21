// @vitest-environment jsdom

import type { PlayerContext } from '../usePlayerProvide'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { EventMitt } from '../../events'
import { xPlayerLogger } from '../../utils/logger'
import { useAvPlayerCore } from '../playerCore/useAvPlayerCore'

vi.mock('@libmedia/avplayer', () => ({ Events: {} }))

const scopes: ReturnType<typeof effectScope>[] = []
const cores: ReturnType<typeof useAvPlayerCore>[] = []

beforeEach(() => {
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return 'blob:avplayer' }
    static revokeObjectURL() {}
  })
  vi.stubGlobal('AVPlayer', class {
    canvas = document.createElement('canvas')
    listeners = {}
    constructor(options: { container: HTMLElement }) {
      options.container.append(this.canvas)
    }

    on() {}
    pause() {}
    async destroy() { this.canvas.remove() }
  })
})

afterEach(async () => {
  await Promise.all(cores.splice(0).map(core => core.destroy()))
  scopes.splice(0).forEach(scope => scope.stop())
  document.head.querySelectorAll('script[src="blob:avplayer"]').forEach(script => script.remove())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

it('销毁播放器后迟到的外部解码器加载不得重新创建渲染实例', async () => {
  const scope = effectScope()
  scopes.push(scope)
  const core = scope.run(() => useAvPlayerCore({
    logger: xPlayerLogger,
    rootProps: {},
    eventMitt: new EventMitt(),
  } as unknown as PlayerContext))!
  cores.push(core)
  const container = document.createElement('div')
  document.body.append(container)

  const pending = core.init(container)
  const script = document.head.querySelector<HTMLScriptElement>('script[src="blob:avplayer"]')!
  await core.destroy()
  script.dispatchEvent(new Event('load'))
  await pending

  expect(core.getRenderElement()).toBeNull()
  expect(container.children).toHaveLength(0)
})
