// @vitest-environment jsdom
import type { Permit } from '../channel'
import { mountHostToast } from '@115master/ui'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { landing, lifetime, randomId } from '../channel'
import { toast } from '../feedback'
import { send } from '../transfer'

const gm = vi.hoisted(() => ({
  get: vi.fn(),
  open: vi.fn(),
  snapshot: vi.fn(),
  save: vi.fn(),
}))

vi.mock('$', () => ({
  GM: { getValue: gm.get, setValue: vi.fn() },
  GM_addValueChangeListener: vi.fn(),
  GM_getTabs: gm.snapshot,
  GM_saveTab: gm.save,
  GM_openInTab: gm.open,
  GM_info: { scriptHandler: 'ScriptCat', version: '1.5.2' },
  GM_registerMenuCommand: vi.fn(),
}))

const raw = `magnet:?xt=urn:btih:${'ba'.repeat(20)}`
let offer: Permit | undefined
const target = randomId()
const other = randomId()

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(window, 'open').mockReturnValue(null)
  gm.open.mockClear()
  gm.get.mockResolvedValue(true)
  gm.save.mockReset().mockImplementation(tab => offer = tab.offer)
  gm.snapshot.mockReset()
})
afterEach(() => {
  const host = mountHostToast({ id: '115master-magnet-toast' })
  host.service.clear()
  host.unmount()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function peer(id: string, result: string) {
  return { receiver: { target: id, documentTime: 10, awake: Date.now(), replies: offer ? { [offer.id]: result } : {} } }
}

it.each(['accepted', 'rejected', 'unknown'] as const)('只向一个接收端交接，关联 %s 并原位更新通用 Toast', async (result) => {
  gm.snapshot.mockImplementation(cb => cb({ 1: peer(target, result), 2: peer(other, 'login') }))
  const run = send(raw)
  await vi.advanceTimersByTimeAsync(100)
  expect(offer).toMatchObject({ raw, target, direct: true })
  const id = toast().entries.value[0]!.id
  await send(raw)
  await vi.advanceTimersByTimeAsync(300)
  await run
  expect(gm.open).not.toHaveBeenCalled()
  expect(window.open).not.toHaveBeenCalled()
  expect(offer).toBeUndefined()
  expect(toast().entries.value).toHaveLength(1)
  const type = { accepted: 'success', rejected: 'error', unknown: 'warning' }[result]
  expect(toast().entries.value[0]).toMatchObject({ type, id, count: 1 })
  const root = document.querySelector('[data-ui-toast-shadow-host]')!.shadowRoot!
  expect(root.querySelectorAll('[data-ui-toast]')).toHaveLength(1)
  expect(root.querySelector('[data-ui-toast]')?.getAttribute('data-ui-toast-type')).toBe(type)
  expect(root.textContent).not.toContain(raw)
  await vi.advanceTimersByTimeAsync(7000)
  expect(root.querySelector('[data-ui-toast]')).toBeNull()
})

it('无接收端只申请一次非激活页，不向 URL 写入候选', async () => {
  gm.snapshot.mockImplementation(cb => cb(gm.open.mock.calls.length ? { 1: peer(target, 'accepted') } : {}))
  const run = send(raw)
  await vi.advanceTimersByTimeAsync(2500)
  await run
  expect(gm.open).toHaveBeenCalledExactlyOnceWith(landing, { active: false, insert: true })
  expect(window.open).not.toHaveBeenCalled()
})

it('回执丢失不改投第二个标签，清除原串并提示未知', async () => {
  gm.snapshot.mockImplementation(cb => cb(offer ? { 2: peer(other, 'accepted') } : { 1: peer(target, 'claimed') }))
  const run = send(raw)
  await vi.advanceTimersByTimeAsync(12000)
  expect(offer?.target).toBe(target)
  await vi.advanceTimersByTimeAsync(lifetime - 11900)
  await run
  expect(offer).toBeUndefined()
  expect(toast().entries.value[0]?.content).toContain('结果未知')
  expect(toast().entries.value.some(item => item.type === 'success')).toBe(false)
  expect(gm.open).not.toHaveBeenCalled()
})

it('休眠接收端没有本次唤醒回应，停止提交并提示，不反复开页', async () => {
  gm.snapshot.mockImplementation(cb => cb({ 1: { receiver: { target, awake: 1 } } }))
  const run = send(raw)
  await vi.advanceTimersByTimeAsync(11000)
  await run
  expect(gm.open).not.toHaveBeenCalled()
  expect(offer).toBeUndefined()
  expect(toast().entries.value[0]?.content).toContain('后台连接不可用')
})
