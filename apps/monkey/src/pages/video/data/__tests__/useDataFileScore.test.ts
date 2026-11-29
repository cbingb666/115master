import { expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { useDataFileScore } from '../useDataFileScore'

const getFileInfo = vi.hoisted(() => vi.fn())
vi.mock('@/utils/drive115Instance', () => ({ drive115: { file: { getFileInfo } } }))

function pendingRead() {
  let finish!: (result: { state: boolean, data: { score: number } }) => void
  const result = new Promise((resolve) => {
    finish = resolve
  })
  return { result, finish }
}

it.each([undefined, 0])('区分文件属性中缺失的评分和清除评分：%s', async (score) => {
  getFileInfo.mockResolvedValueOnce({ state: true, data: { score } })
  const scope = effectScope()
  try {
    const rating = scope.run(() => useDataFileScore(ref('video')))!
    await vi.waitFor(() => expect(rating.loading.value).toBe(false))
    expect(rating.score.value).toBe(score)
  }
  finally {
    scope.stop()
  }
})

it('切换视频和确认评分都会使此前的读取结果失效', async () => {
  const previous = pendingRead()
  const current = pendingRead()
  getFileInfo.mockReturnValueOnce(previous.result).mockReturnValueOnce(current.result)
  const fileId = ref('previous')
  const scope = effectScope()
  try {
    const rating = scope.run(() => useDataFileScore(fileId))!
    const [, previousSignal] = getFileInfo.mock.calls[0]!
    fileId.value = 'current'
    expect(previousSignal.aborted).toBe(true)
    previous.finish({ state: true, data: { score: 5 } })
    await previous.result
    expect(rating.score.value).toBeUndefined()
    expect(rating.loading.value).toBe(true)

    rating.apply({ id: 'previous', score: 1 })
    expect(rating.score.value).toBeUndefined()
    rating.apply({ id: 'current', score: 0 })
    const [, currentSignal] = getFileInfo.mock.calls[1]!
    expect(currentSignal.aborted).toBe(true)
    current.finish({ state: true, data: { score: 3 } })
    await current.result
    expect(rating.score.value).toBe(0)
    expect(rating.loading.value).toBe(false)
  }
  finally {
    scope.stop()
  }
})
