import type { Subtitle, XPlayerProps } from '../../types'
import { afterEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { useSubtitleSearch } from '../useSubtitleSearch'

const scopes: ReturnType<typeof effectScope>[] = []
afterEach(() => scopes.splice(0).forEach(scope => scope.stop()))
function setup(search: NonNullable<XPlayerProps['onSubtitleSearch']>) {
  const scope = effectScope()
  scopes.push(scope)
  return { scope, state: scope.run(() => useSubtitleSearch(() => search, 'movie'))! }
}
function subtitle(id: string): Subtitle {
  return { id, label: id, format: 'srt', raw: new Blob(['subtitle']), kind: 'subtitles', srclang: 'zh' }
}
it('a later search replaces results and ignores a late cancelled response', async () => {
  let finish!: (value: { subtitles: Subtitle[], failedSources: string[] }) => void
  const search = vi.fn<NonNullable<XPlayerProps['onSubtitleSearch']>>()
    .mockImplementationOnce(() => new Promise(resolve => finish = resolve))
    .mockResolvedValueOnce({ subtitles: [subtitle('new')], failedSources: [] })
  const { state } = setup(search)
  const previous = state.run()
  state.keyword.value = 'new'
  await state.run()
  expect(search.mock.calls[0][1].aborted).toBe(true)
  finish({ subtitles: [subtitle('old')], failedSources: ['迅雷'] })
  await previous
  expect(state.results.value.map(item => item.id)).toEqual(['new'])
  expect(state.failedSources.value).toEqual([])
  expect(state.loading.value).toBe(false)
})
it('retry keeps available results when a source becomes unavailable', async () => {
  const search = vi.fn<NonNullable<XPlayerProps['onSubtitleSearch']>>()
    .mockResolvedValueOnce({ subtitles: [subtitle('available')], failedSources: ['Subtitle Cat'] })
    .mockResolvedValueOnce({ subtitles: [], failedSources: ['迅雷', 'Subtitle Cat'] })
  const { state } = setup(search)
  await state.run()
  await state.run()
  expect(state.results.value.map(item => item.id)).toEqual(['available'])
  expect(state.failedSources.value).toHaveLength(2)
})
it('leaving the search aborts requests and suppresses late failures', async () => {
  let fail!: (reason: Error) => void
  const search = vi.fn<NonNullable<XPlayerProps['onSubtitleSearch']>>(() => new Promise((_, reject) => fail = reject))
  const { state, scope } = setup(search)
  const pending = state.run()
  scope.stop()
  expect(search.mock.calls[0][1].aborted).toBe(true)
  fail(new Error('network'))
  await pending
  expect(state.error.value).toBeNull()
  expect(state.loading.value).toBe(false)
})
