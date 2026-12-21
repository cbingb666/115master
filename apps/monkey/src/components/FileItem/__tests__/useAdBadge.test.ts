import type { Forest } from '@115master/ad-classifier/tree'
import { describe, expect, it } from 'vitest'
import { effectScope, reactive } from 'vue'
import { badgeQueue, useAdBadge } from '../useAdBadge'

const forest: Forest = {
  version: 1,
  threshold: 0.5,
  kind: 'shape',
  mean: Array.from({ length: 28 }, () => 0),
  scale: Array.from({ length: 28 }, () => 1),
  trees: [[11, 0.5, -1, 1]],
}

describe('文件名旁的本机广告提示', () => {
  it('复用行时取消旧任务，修改名称立即清除标记，文件夹不参与', async () => {
    const item = reactive({ n: '春日.url', fc: 1 as 1 | 0, s: '2048' })
    const scope = effectScope()
    const hit = scope.run(() => useAdBadge(() => item, badgeQueue(forest)))!
    item.n = '春日.mkv'
    await Promise.resolve()
    expect(hit.value).toBe(false)
    item.n = '活动.url'
    await Promise.resolve()
    expect(hit.value).toBe(true)
    item.n = '活动.txt'
    expect(hit.value).toBe(false)
    item.n = '活动.url'
    expect(hit.value).toBe(true)
    item.fc = 0
    expect(hit.value).toBe(false)
    item.fc = 1
    item.s = ''
    expect(hit.value).toBe(false)
    item.s = '512'
    scope.stop()
    await Promise.resolve()
    expect(hit.value).toBe(false)
  })

  it('默认构建没有模型不提示', async () => {
    const hit = useAdBadge(() => ({ n: '活动.url', fc: 1, s: 1024 }))
    await Promise.resolve()
    expect(hit.value).toBe(false)
  })
})
