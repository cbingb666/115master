import { describe, expect, it } from 'vitest'
import { shallowRef } from 'vue'
import { useVideoZoom } from '../useVideoZoom'

const LANDSCAPE = { viewportWidth: 800, viewportHeight: 600, fittedWidth: 800, fittedHeight: 300 }
const CENTER = { x: 0, y: 0 }
const DOUBLE_ZOOM = -Math.log(2) / 0.002

describe('画面缩放', () => {
  it('从鼠标指向的位置放大，并将仍然放得下的方向保持居中', () => {
    const zoom = useVideoZoom(shallowRef(LANDSCAPE))
    zoom.adjust({ wheelPixels: DOUBLE_ZOOM, anchor: { x: 120, y: 100 } })

    expect(zoom.isZoomed.value).toBe(true)
    expect(zoom.view.value).toEqual({ scale: 2, x: -120, y: 0 })

    zoom.pan({ x: -1000, y: 1000 })
    expect(zoom.view.value).toEqual({ scale: 2, x: -400, y: 0 })
    zoom.pan({ x: 10, y: -10 })
    expect(zoom.view.value).toEqual({ scale: 2, x: -390, y: 0 })
  })

  it('连续放大和拖动即时更新画面，重置时恢复原始倍率和位置', () => {
    const zoom = useVideoZoom(shallowRef(LANDSCAPE))
    zoom.adjust({ wheelPixels: DOUBLE_ZOOM, anchor: { x: 80, y: 80 } })
    expect(zoom.view.value).toEqual({ scale: 2, x: -80, y: 0 })

    zoom.adjust({ wheelPixels: DOUBLE_ZOOM, anchor: CENTER })
    zoom.pan({ x: 500, y: 500 })
    expect(zoom.view.value).toEqual({ scale: 4, x: 340, y: 300 })
    zoom.reset()
    expect(zoom.isZoomed.value).toBe(false)
    expect(zoom.view.value).toEqual({ scale: 1, x: 0, y: 0 })
  })

  it('原始大小无法继续缩小，滚回原始大小时清除偏移', () => {
    const zoom = useVideoZoom(shallowRef(LANDSCAPE))
    zoom.adjust({ wheelPixels: 63, anchor: CENTER })
    zoom.pan({ x: 20, y: 20 })
    expect(zoom.isZoomed.value).toBe(false)
    expect(zoom.view.value).toEqual({ scale: 1, x: 0, y: 0 })

    zoom.adjust({ wheelPixels: -63, anchor: { x: 80, y: 0 } })
    expect(zoom.isZoomed.value).toBe(true)
    expect(zoom.view.value.scale).toBeGreaterThan(1)
    expect(zoom.view.value.x).toBeLessThan(0)

    zoom.adjust({ wheelPixels: 63, anchor: CENTER })
    expect(zoom.isZoomed.value).toBe(false)
    expect(zoom.view.value).toEqual({ scale: 1, x: 0, y: 0 })
  })

  it('旋转或改变窗口尺寸后重新限制画面位置，倍率保持在 1 到 4 倍', () => {
    const geometry = shallowRef(LANDSCAPE)
    const zoom = useVideoZoom(geometry)
    zoom.adjust({ wheelPixels: -5000, anchor: CENTER })
    zoom.pan({ x: 1000, y: 1000 })
    expect(zoom.view.value).toEqual({ scale: 4, x: 1000, y: 300 })
    geometry.value = { viewportWidth: 600, viewportHeight: 400, fittedWidth: 150, fittedHeight: 400 }
    expect(zoom.view.value).toEqual({ scale: 4, x: 0, y: 300 })
    zoom.adjust({ wheelPixels: 5000, anchor: CENTER })
    expect(zoom.view.value).toEqual({ scale: 1, x: 0, y: 0 })
  })
})
