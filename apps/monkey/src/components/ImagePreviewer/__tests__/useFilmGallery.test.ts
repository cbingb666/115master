// @vitest-environment jsdom
import type { LightboxInstance, openLightbox } from '@115master/ui'
import { expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import { useFilmGallery } from '../useFilmGallery'

const open = vi.hoisted(() => vi.fn<typeof openLightbox>())
vi.mock('@115master/ui', async importOriginal => ({
  ...await importOriginal<typeof import('@115master/ui')>(),
  openLightbox: open,
  useModalAdapter: () => ({ open() {}, settle() {} }),
}))

it('图集只补挂载的缩略图，与当前图共用读取，关闭后中止', async () => {
  const session = new AbortController()
  const load = vi.fn(async (signal: AbortSignal) => {
    signal.throwIfAborted()
    return 'blob:still'
  })
  const pictures = Array.from({ length: 14 }, (_, i) => ({ id: String(i), src: i < 5 ? 'blob:ready' : undefined, load }))
  const root = document.body.appendChild(document.createElement('div'))
  const app = createApp({
    setup() {
      const gallery = useFilmGallery(() => ({ pictures, signal: session.signal }), () => '岸')
      return () => h('button', { onClick: () => gallery.open(0, root) })
    },
  })
  app.mount(root)
  try {
    expect(load).not.toHaveBeenCalled()
    root.querySelector('button')!.click()
    const options = open.mock.calls[0]![1]!
    const api = { element: root, index: 0, image: { whenReady: vi.fn(), setPendingImage: vi.fn() }, destroy: options.onDestroy } as unknown as LightboxInstance
    options.toolbarStart?.(document.createElement('div'))
    const thumbs = pictures.map(() => root.appendChild(document.createElement('img')))
    for (let i = 0; i < 8; i++)
      options.resolveThumbnail?.(i, thumbs[i])
    options.onReady?.(api)
    await vi.waitFor(() => expect(thumbs[7].src).toBe('blob:still'))
    expect(load).toHaveBeenCalledTimes(3)
    for (let i = 8; i < 14; i++)
      options.resolveThumbnail?.(i, thumbs[i])
    options.onChange?.({ ...api, index: 13 }, 0)
    await vi.waitFor(() => expect(thumbs.slice(5).every(image => image.src === 'blob:still')).toBe(true))
    expect(load).toHaveBeenCalledTimes(9)
    session.abort()
    expect(load.mock.calls.every(([signal]) => signal.aborted)).toBe(true)
  }
  finally {
    app.unmount()
    root.remove()
  }
})
