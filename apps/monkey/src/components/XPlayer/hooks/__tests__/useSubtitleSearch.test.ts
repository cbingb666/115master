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
it('retry prioritizes a newly available complete copy without discarding the original result', async () => {
  const damaged: Subtitle = { ...subtitle('damaged'), label: '虚构纸船.srt', raw: new Blob(['1\n00:00:01,000 --> 00:00:04,000\n纸�']), textIntegrity: { kind: 'replacement-characters', count: 1 } }
  const clean: Subtitle = { ...subtitle('clean'), label: '虚构纸船.srt', raw: new Blob(['1\n00:00:01,000 --> 00:00:04,000\n纸船']), textIntegrity: { kind: 'no-replacements' } }
  const search = vi.fn<NonNullable<XPlayerProps['onSubtitleSearch']>>()
    .mockResolvedValueOnce({ subtitles: [damaged], failedSources: ['迅雷'] })
    .mockResolvedValueOnce({ subtitles: [clean, damaged], failedSources: [] })
  const { state } = setup(search)
  await state.run()
  expect(state.results.value).toEqual([damaged])
  await state.run()
  expect(state.results.value).toEqual([clean, damaged])
  expect(state.results.value[1]).toBe(damaged)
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

it('starting another video clears the search context and ignores the previous response', async () => {
  let finish!: (value: { subtitles: Subtitle[], failedSources: string[] }) => void
  const search = vi.fn<NonNullable<XPlayerProps['onSubtitleSearch']>>()
    .mockResolvedValueOnce({ subtitles: [subtitle('available')], failedSources: ['迅雷'] })
    .mockImplementationOnce(() => new Promise(resolve => finish = resolve))
  const { state } = setup(search)
  await state.run()
  state.scrollTop.value = 120
  const previous = state.run()
  state.reset('another video')
  expect(search.mock.calls[1][1].aborted).toBe(true)
  finish({ subtitles: [subtitle('old')], failedSources: ['迅雷'] })
  await previous
  expect(state.keyword.value).toBe('another video')
  expect(state.searchedKeyword.value).toBe('')
  expect(state.results.value).toEqual([])
  expect(state.failedSources.value).toEqual([])
  expect(state.scrollTop.value).toBe(0)
  expect(state.loading.value).toBe(false)
  expect(state.stopped.value).toBe(false)
})
