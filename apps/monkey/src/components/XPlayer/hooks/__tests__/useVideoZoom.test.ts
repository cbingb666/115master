// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { useVideoZoom } from '../useVideoZoom'

const LANDSCAPE = { viewportWidth: 800, viewportHeight: 600, fittedWidth: 800, fittedHeight: 300 }
const CENTER = { x: 0, y: 0 }
const DOUBLE_ZOOM = -Math.log(2) / 0.002

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] })
})

afterEach(() => vi.useRealTimers())

describe('画面缩放', () => {
  it('分帧放大和移动，保留连续小滚轮输入的总量', () => {
    const zoom = useVideoZoom(shallowRef(LANDSCAPE))
    const anchor = { x: 80, y: 100 }
    zoom.adjust({ wheelPixels: DOUBLE_ZOOM, anchor })
    expect(zoom.isZoomed.value).toBe(true)
    vi.advanceTimersToNextFrame()
    expect(zoom.view.value.scale).toBeGreaterThan(1)
    expect(zoom.view.value.scale).toBeLessThan(2)
    expect(zoom.view.value.x).toBeCloseTo(anchor.x * (1 - zoom.view.value.scale))
    expect(zoom.view.value.y).toBe(0)

    for (let i = 0; i < 8; i++)
      zoom.adjust({ wheelPixels: -0.5, anchor })
    vi.advanceTimersByTime(300)
    expect(zoom.view.value.scale).toBeCloseTo(2 * Math.exp(4 * 0.002), 10)

    const beforePan = zoom.view.value.x
    zoom.pan({ x: 20, y: 0 })
    vi.advanceTimersToNextFrame()
    expect(zoom.view.value.x).toBeGreaterThan(beforePan)
    expect(zoom.view.value.x).toBeLessThan(beforePan + 20)
    vi.advanceTimersByTime(100)
    expect(zoom.view.value.x).toBeCloseTo(beforePan + 20, 10)
  })

  it('缩回原始大小前，以鼠标指向的位置为锚点', () => {
    const zoom = useVideoZoom(shallowRef(LANDSCAPE))
    zoom.adjust({ wheelPixels: DOUBLE_ZOOM, anchor: CENTER })
    vi.runAllTimers()

    const anchor = { x: 200, y: 0 }
    zoom.adjust({ wheelPixels: 1000, anchor })
    vi.advanceTimersToNextFrame()
    const { scale, x } = zoom.view.value
    expect(scale).toBeGreaterThan(1)
    expect(scale).toBeLessThan(2)
    expect(x).toBeCloseTo(anchor.x * (1 - scale / 2))
  })

  it('从鼠标指向的位置放大，并将仍然放得下的方向保持居中', () => {
    const zoom = useVideoZoom(shallowRef(LANDSCAPE))
    zoom.adjust({ wheelPixels: DOUBLE_ZOOM, anchor: { x: 120, y: 100 } })
    vi.runAllTimers()

    expect(zoom.isZoomed.value).toBe(true)
    expect(zoom.view.value).toEqual({ scale: 2, x: -120, y: 0 })

    zoom.pan({ x: -1000, y: 1000 })
    vi.runAllTimers()
    expect(zoom.view.value).toEqual({ scale: 2, x: -400, y: 0 })
    zoom.pan({ x: 10, y: -10 })
    vi.runAllTimers()
    expect(zoom.view.value).toEqual({ scale: 2, x: -390, y: 0 })
  })

  it('连续放大和拖动保留目标位置，重置时立即恢复原始倍率和位置', () => {
    const zoom = useVideoZoom(shallowRef(LANDSCAPE))
    zoom.adjust({ wheelPixels: DOUBLE_ZOOM, anchor: { x: 80, y: 80 } })
    vi.runAllTimers()
    expect(zoom.view.value).toEqual({ scale: 2, x: -80, y: 0 })

    zoom.adjust({ wheelPixels: DOUBLE_ZOOM, anchor: CENTER })
    zoom.pan({ x: 500, y: 500 })
    vi.runAllTimers()
    expect(zoom.view.value).toEqual({ scale: 4, x: 340, y: 300 })
    zoom.pan({ x: -20, y: -20 })
    zoom.reset()
    expect(zoom.isZoomed.value).toBe(false)
    expect(zoom.view.value).toEqual({ scale: 1, x: 0, y: 0 })
    vi.runAllTimers()
    expect(zoom.view.value).toEqual({ scale: 1, x: 0, y: 0 })
  })

  it('原始大小无法继续缩小，滚回原始大小时清除偏移', () => {
    const zoom = useVideoZoom(shallowRef(LANDSCAPE))
    zoom.adjust({ wheelPixels: 63, anchor: CENTER })
    zoom.pan({ x: 20, y: 20 })
    expect(zoom.isZoomed.value).toBe(false)
    expect(zoom.view.value).toEqual({ scale: 1, x: 0, y: 0 })

    zoom.adjust({ wheelPixels: -63, anchor: { x: 80, y: 0 } })
    vi.runAllTimers()
    expect(zoom.isZoomed.value).toBe(true)
    expect(zoom.view.value.scale).toBeGreaterThan(1)
    expect(zoom.view.value.x).toBeLessThan(0)

    zoom.adjust({ wheelPixels: 63, anchor: CENTER })
    expect(zoom.isZoomed.value).toBe(false)
    vi.advanceTimersToNextFrame()
    expect(zoom.view.value.scale).toBeGreaterThan(1)
    vi.runAllTimers()
    expect(zoom.isZoomed.value).toBe(false)
    expect(zoom.view.value).toEqual({ scale: 1, x: 0, y: 0 })
  })

  it('旋转或改变窗口尺寸后重新限制画面位置，倍率保持在 1 到 4 倍', () => {
    const geometry = shallowRef(LANDSCAPE)
    const zoom = useVideoZoom(geometry)
    zoom.adjust({ wheelPixels: -5000, anchor: CENTER })
    zoom.pan({ x: 1000, y: 1000 })
    vi.runAllTimers()
    expect(zoom.view.value).toEqual({ scale: 4, x: 1000, y: 300 })
    geometry.value = { viewportWidth: 600, viewportHeight: 400, fittedWidth: 150, fittedHeight: 400 }
    expect(zoom.view.value).toEqual({ scale: 4, x: 0, y: 300 })
    zoom.adjust({ wheelPixels: 5000, anchor: CENTER })
    vi.runAllTimers()
    expect(zoom.view.value).toEqual({ scale: 1, x: 0, y: 0 })
  })
})
