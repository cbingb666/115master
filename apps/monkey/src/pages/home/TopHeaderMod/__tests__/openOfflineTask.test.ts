// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { openOfflineTask } from '../openOfflineTask'

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

it('loads the official offline plugin once and fills the link on cold start', () => {
  const plugin = { AddClient: vi.fn(), OpenLink: vi.fn() }
  const Core: { OFFL5Plug?: typeof plugin } = {}
  const getScript = vi.fn((_url: string, loaded: () => void) => {
    Core.OFFL5Plug = plugin
    loaded()
  })
  vi.stubGlobal('top', { Core, document, $: { getScript } })
  const input = document.createElement('input')
  input.id = 'js_offline_new_add'
  document.body.append(input)

  openOfflineTask('magnet:?xt=example')
  expect(getScript).toHaveBeenCalledWith('https://cdnres.115.com/site/static/plug/offline_wl/offline5.0.js', expect.any(Function))
  expect(input.value).toBe('magnet:?xt=example')
  openOfflineTask()
  expect(input.value).toBe('')
  expect(getScript).toHaveBeenCalledOnce()
  expect(plugin.AddClient).toHaveBeenCalledOnce()
  expect(plugin.OpenLink).toHaveBeenCalledTimes(2)
})
