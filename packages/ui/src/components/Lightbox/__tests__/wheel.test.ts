import { describe, expect, it } from 'vitest'
import { createLightboxWheel } from '../wheel'

const consumed = { kind: 'consume' }

function wheel() {
  const read = createLightboxWheel()
  return (
    input: Partial<Parameters<typeof read>[0]> = {},
    zoomed = false,
  ) => read({
    deltaMode: 0,
    deltaX: 0,
    deltaY: 0,
    ctrlKey: false,
    shiftKey: false,
    timeStamp: 0,
    ...input,
  }, { width: 240, height: 120, zoomed })
}

describe('滚轮手势', () => {
  it('横滑起步的纵向偏移不会触发缩放', () => {
    const read = wheel()
    expect(read({ deltaX: 1, deltaY: -8 })).toBeUndefined()
    expect(read({ deltaX: 16, deltaY: -4, timeStamp: 16 })).toEqual({ kind: 'navigate', direction: 0 })
    expect(read({ deltaX: 44, timeStamp: 32 })).toEqual({ kind: 'navigate', direction: 1 })
  })

  it('贴合时已开始的横滑在翻页前也会吸收纵向偏移', () => {
    const read = wheel()
    expect(read({ deltaX: -16 })).toEqual({ kind: 'navigate', direction: 0 })
    expect(read({ deltaY: -20, timeStamp: 16 })).toEqual({ kind: 'navigate', direction: 0 })
    expect(read({ deltaX: -44, timeStamp: 32 })).toEqual({ kind: 'navigate', direction: -1 })
    expect(read({ deltaY: -120, timeStamp: 240 })).toEqual({ kind: 'zoom', factor: 1.5 })
  })

  it('累积横向位移翻一张，换页并缩放后仍吸收惯性尾巴', () => {
    const read = wheel()
    expect(read({ deltaX: 2, deltaY: 0.5 })).toEqual(consumed)
    expect(read({ deltaX: -2, timeStamp: 16 })).toEqual(consumed)
    expect(read({ deltaX: 32, deltaY: 3, timeStamp: 32 })).toEqual({ kind: 'navigate', direction: 0 })
    expect(read({ deltaX: 30, timeStamp: 48 })).toEqual({ kind: 'navigate', direction: 1 })
    expect(read({ deltaX: 60, timeStamp: 180 })).toEqual(consumed)
    expect(read({ deltaX: 50, timeStamp: 290 }, true)).toEqual(consumed)
    expect(read({ deltaX: -70, timeStamp: 500 })).toEqual({ kind: 'navigate', direction: -1 })
  })

  it('翻页后混合方向的惯性尾巴不会缩放新图片', () => {
    const read = wheel()
    expect(read({ deltaX: 80 })).toEqual({ kind: 'navigate', direction: 1 })
    const tail = [[18, -12], [7, -13], [3, -7], [1, -4], [0, -2]].map(
      ([deltaX, deltaY], index) => read({ deltaX, deltaY, timeStamp: (index + 1) * 16 }),
    )
    expect(tail).toEqual(Array.from({ length: 5 }, () => consumed))
  })

  it('细小来回抖动会被吸收，明确的反向横滑可立即返回', () => {
    const read = wheel()
    expect(read({ deltaX: 80 })).toEqual({ kind: 'navigate', direction: 1 })
    for (let index = 1; index <= 20; index++) {
      expect(read({ deltaX: index % 2 ? -3.5 : 3.5, timeStamp: index * 8 })).toEqual(consumed)
    }
    expect(read({ deltaX: -110, timeStamp: 176 })).toEqual({ kind: 'navigate', direction: -1 })
    expect(read({ deltaX: -80, timeStamp: 192 })).toEqual(consumed)
    expect(read({ deltaX: 80, timeStamp: 208 })).toEqual({ kind: 'navigate', direction: 1 })
  })

  it('累积高精度横向反转，正向尾巴会清除反转累计', () => {
    const read = wheel()
    expect(read({ deltaX: 80 })).toEqual({ kind: 'navigate', direction: 1 })
    const moves = [-30, -20, 4, -15, -20, -30, -45].map(
      (deltaX, index) => read({ deltaX, timeStamp: (index + 1) * 16 }),
    )
    expect(moves).toEqual([consumed, consumed, consumed, consumed, consumed, { kind: 'navigate', direction: -1 }, consumed])
  })

  it('细粒度的反向输入累积到相同距离会翻页', () => {
    const read = wheel()
    expect(read({ deltaX: 80 })).toEqual({ kind: 'navigate', direction: 1 })
    for (let index = 1; index <= 20; index++) {
      expect(read({ deltaX: -3.5, timeStamp: index * 8 })).toEqual(index === 18 ? { kind: 'navigate', direction: -1 } : consumed)
    }
  })

  it('保留平移次轴，并在同一连续输入中识别明确的方向变化', () => {
    const read = wheel()
    expect(read({ deltaX: 18, deltaY: 7 }, true)).toEqual({ kind: 'pan', x: 18, y: 7 })
    expect(read({ deltaY: -3, timeStamp: 16 }, true)).toBeUndefined()
    expect(read({ deltaX: 5, deltaY: 4, timeStamp: 32 }, true)).toEqual({ kind: 'pan', x: 5, y: 4 })
    expect(read({ deltaY: -6, timeStamp: 48 }, true)).toBeUndefined()
    expect(read({ deltaY: -10, timeStamp: 64 }, true)).toEqual({ kind: 'zoom', factor: Math.exp(Math.log(1.5) * 16 / 120) })
    expect(read({ deltaX: -20, deltaY: 2, timeStamp: 80 }, true)).toEqual({ kind: 'pan', x: -20, y: 2 })
  })

  it('接受细小的 Ctrl 捏合增量，并保留普通横滑手势', () => {
    const read = wheel()
    expect(read({ deltaX: 32 })).toEqual({ kind: 'navigate', direction: 0 })
    expect(read({ deltaX: 99, deltaY: -0.5, ctrlKey: true, timeStamp: 16 })).toEqual({
      kind: 'zoom',
      factor: expect.closeTo(1.5 ** (0.5 / 120), 8),
    })
    expect(read({ deltaX: 32, timeStamp: 32 })).toEqual({ kind: 'navigate', direction: 1 })
    expect(read({ deltaY: -120, ctrlKey: true, timeStamp: 48 })).toEqual({ kind: 'zoom', factor: 1.5 })
    expect(read({ deltaX: 100, timeStamp: 64 }, true)).toEqual(consumed)
  })

  it('竖向像素增量平滑可逆，并能转换行和页面单位', () => {
    const read = wheel()
    const inward = read({ deltaY: -120 })
    const outward = read({ deltaY: 120, timeStamp: 16 })
    expect(inward).toEqual({ kind: 'zoom', factor: 1.5 })
    expect(outward).toEqual({ kind: 'zoom', factor: 1 / 1.5 })
    expect(read({ deltaY: -7.5, deltaMode: 1, timeStamp: 32 })).toEqual(inward)
    expect(read({ deltaY: 1, deltaMode: 2, timeStamp: 48 })).toEqual(outward)
    expect(read({ deltaY: 1, deltaMode: 2, shiftKey: true, timeStamp: 250 }, true)).toEqual({ kind: 'pan', x: 240, y: 0 })
  })

  it('竖滚起步的横向偏移不会阻断缩放', () => {
    const read = wheel()
    expect(read({ deltaX: 8, deltaY: -1 })).toEqual(consumed)
    expect(read({ deltaY: -8, timeStamp: 16 })).toBeUndefined()
    expect(read({ deltaY: -8, timeStamp: 32 })).toEqual({ kind: 'zoom', factor: expect.closeTo(1.5 ** (16 / 120), 8) })
  })
})
