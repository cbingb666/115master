// @vitest-environment jsdom
import type { CoverMeta } from '../personCrop/queue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fastestDetWasm } from '../personCrop/fastestDetWasm'
import { faceBoxes, faceCrop, faceProjection, personBoxes, posterPosition, scanCoverFaces } from '../personCrop/position'
import { getPersonCrop, resetPersonCrops } from '../personCrop/queue'

const { worker, updateMeta, clear } = vi.hoisted(() => ({
  worker: {
    postMessage: vi.fn(),
    terminate: vi.fn(),
    onmessage: undefined as undefined | ((event: { data: number | string | { preview: number } }) => Promise<void>),
  },
  updateMeta: vi.fn<(_ns: string, key: string, update: (meta?: CoverMeta) => CoverMeta | undefined) => Promise<void>>(),
  clear: vi.fn(),
}))

vi.mock('../personCrop/detector.worker?worker&inline', () => ({
  default: class {
    constructor() {
      return worker
    }
  },
}))
vi.mock('@/utils/cache', () => ({
  imageCache: { updateMeta, onClear: clear },
  IMAGE_CACHE_NAMESPACES: { remote: 'remote' },
}))

describe('按人脸选取 2:3 海报', () => {
  const facePosition = (...args: Parameters<typeof faceCrop>) => faceCrop(...args)?.position
  const aspect = 16 / 9
  const face = { x: 0.59, y: 0.1, width: 0.16, height: 0.39, score: 0.92 }
  const cropWidth = 2 / 3 / aspect
  const cropStart = (position: number) => position / 100 * (1 - cropWidth)

  it('人脸框靠边或横跨中线时保留整张脸', () => {
    for (const x of [0.01, 0.45, 0.59, 0.83]) {
      const start = cropStart(facePosition([{ ...face, x }], aspect)!)
      expect(start).toBeLessThanOrEqual(x)
      expect(start + cropWidth).toBeGreaterThanOrEqual(x + face.width)
    }
  })

  it('相近的主要人脸能放入同一裁切窗，否则以最大单张脸为准', () => {
    const close = { ...face, x: 0.42, width: 0.13 }
    const far = { ...close, x: 0.15, score: 0.99 }
    const duplicate = { ...face, x: 0.57, width: 0.25, score: 0.85 }
    const start = cropStart(facePosition([face, close], aspect)!)
    expect(start).toBeLessThan(close.x)
    expect(start + cropWidth).toBeGreaterThan(face.x + face.width)
    expect(facePosition([face, close, far], aspect)).toBe(facePosition([face, close], aspect))
    expect(facePosition([face, far], aspect)).toBe(facePosition([face], aspect))
    expect(facePosition([], aspect)).toBeUndefined()
    expect(facePosition([face, duplicate], aspect)).toBe(facePosition([face], aspect))
  })

  it('单人取脸和身体的中点，左右镜像取景对称', () => {
    const centered = { ...face, x: 0.42 }
    const crop = faceCrop([centered], aspect)!
    const body = { x: 0.4, y: 0.18, width: 0.36, height: 0.7, score: 0.87 }
    expect(crop.position).toBe(50)
    expect(crop.balance!([body])).toBe(56)
    expect(crop.balance!([{ ...body, x: 0.24 }])).toBe(44)
    expect(crop.balance!([{ ...body, height: 0.42 }])).toBe(50)
    expect(crop.balance!([{ ...body, x: 0.55 }])).toBe(50)
  })

  it('伸展的人体框不会拉走主脸，留白包含百分比取整误差', () => {
    const wide = { x: 0.24, y: 0, width: 0.74, height: 0.9, score: 0.93 }
    for (const width of [0.06, 0.14, 0.23, 0.27]) {
      const main = { ...face, x: 0.3 - width / 2, width }
      const start = cropStart(faceCrop([main], aspect)!.balance!([wide]))
      expect(main.x - start).toBeGreaterThanOrEqual(0.12 * cropWidth)
      expect(start + cropWidth / 2 - 0.3).toBeLessThanOrEqual(Math.min(width / 2, cropWidth / 8) + 0.005)
    }
    expect(faceCrop([{ ...face, width: 0.32 }], aspect)?.balance).toBeUndefined()
    expect(faceCrop([{ ...face, x: 0, width: 0.08 }], aspect)?.balance).toBeUndefined()
  })

  it('只跟随主脸对应的人体，合照、跨人框和左右归属不清时不偏移', () => {
    const primary = { ...face, x: 0.42 }
    const distant = { ...face, x: 0.08, width: 0.13 }
    const body = { x: 0.44, y: 0, width: 0.32, height: 0.8, score: 0.9 }
    const crop = faceCrop([primary, distant], aspect)!
    expect(crop.balance!([body, { ...body, x: 0, width: 0.42 }])).toBe(58)
    expect(crop.balance!([{ ...body, x: 0, width: 0.61 }])).toBe(50)
    expect(crop.balance!([body, { ...body, x: 0.24 }])).toBe(50)
    expect(faceCrop([primary, { ...distant, x: 0.26 }], aspect)?.balance).toBeUndefined()
  })

  it('按需补查局部和旋转方向，不让插图的小脸遮住侧转的主脸', () => {
    const upright = vi.fn(() => [face])
    expect(scanCoverFaces(aspect, upright)).toEqual([face])
    expect(upright).toHaveBeenCalledOnce()

    const inset = { ...face, x: 0.02, width: 0.05, height: 0.13 }
    const rotated = scanCoverFaces(aspect, ({ angle }) => angle === -Math.PI / 2 ? [face] : [inset])
    expect(facePosition(rotated, aspect)).toBe(facePosition([face], aspect))
    for (const angle of [Math.PI, 3 * Math.PI / 4, -3 * Math.PI / 4])
      expect(scanCoverFaces(aspect, a => a.angle === angle ? [face] : [])).toEqual([face])
    const miss = vi.fn(() => [])
    expect(scanCoverFaces(aspect, miss)).toEqual([])
    expect(miss).toHaveBeenCalledTimes(17)
  })

  it('局部补查左右对称，重叠区同一张脸映回同一位置', () => {
    const projected = scanCoverFaces(aspect, (view) => {
      const { angle, x: center = 0.5, zoom = 1 } = view
      if (angle || zoom === 1)
        return []
      const projection = faceProjection(448, 252, 224, view)
      const x = 112 + (0.36 - center) * 224 * zoom
      if (x < 0 || x > 224)
        return []
      return projection.toSource({ x: x - 25, y: 82, width: 50, height: 60, score: 0.91 })
    })
    expect(projected).toHaveLength(2)
    for (const box of projected) {
      expect(box.x + box.width / 2).toBeCloseTo(0.36)
      expect(box.width).toBeCloseTo(50 / (224 * 2.25))
      expect(box.height).toBeCloseTo(60 / (126 * 2.25))
    }
    expect(facePosition(projected, aspect)).toBe(28)
  })

  it('右下角和横躺取景都映回原图，主体不会被移到画面中间', () => {
    const corner = scanCoverFaces(aspect, (view) => {
      if (!view.y || view.y <= 0.5 || !view.x || view.x <= 0.5)
        return []
      return faceProjection(448, 252, 224, view).toSource({ x: 150, y: 150, width: 40, height: 40, score: 0.9 })
    })
    expect(corner).toHaveLength(1)
    expect(corner[0].x).toBeCloseTo(1 - 74 / (224 * 2.75))
    expect(corner[0].y).toBeCloseTo(1 - 74 / (126 * 2.75))
    expect(facePosition(corner, aspect)).toBe(100)
    const side = faceProjection(448, 252, 224, { angle: Math.PI / 2, x: 1 / 3, zoom: 1.5 })
    const [box] = side.toSource({ x: 92, y: 92, width: 40, height: 40, score: 0.9 })
    expect(box.x + box.width / 2).toBeCloseTo(1 / 3)
    expect(box.y + box.height / 2).toBeCloseTo(0.5)
  })

  it('解出 YuNet 的网格坐标，并从留边和倾斜画面映回原图', () => {
    const prediction = new Float32Array((28 ** 2 + 14 ** 2 + 7 ** 2) * 6)
    const cell = (11 * 28 + 19) * 6
    prediction.set([7, 7, 0.25, 0, Math.log(4), Math.log(5)], cell)
    const [detected] = faceBoxes(prediction, 224)
    expect(faceBoxes(prediction, 224)).toHaveLength(1)
    expect(detected.x).toBeCloseTo(138)
    expect(detected.y).toBeCloseTo(68)
    const [upright] = faceProjection(224, 126, 224, { angle: 0 }).toSource(detected)
    expect(upright.x).toBeCloseTo(138 / 224)
    expect(upright.y).toBeCloseTo((68 - 49) / 126)

    /** 原图 x=75%、y=50% 的点在 45° 模型输入上的投影。 */
    const projection = faceProjection(224, 112, 224, { angle: Math.PI / 4 })
    const center = 112 + 56 * projection.scale * Math.SQRT1_2
    const [rotated] = projection.toSource({ ...detected, x: center - 16, y: center - 20 })
    expect(rotated.x + rotated.width / 2).toBeCloseTo(0.75)
    expect(rotated.y + rotated.height / 2).toBeCloseTo(0.5)
    expect(rotated.width).toBeGreaterThan(32 / 224)
  })
})

describe('按人物框选取 2:3 海报', () => {
  const left = { x: 0.04, y: 0, width: 0.38, height: 0.88, score: 0.88 }
  const right = { ...left, x: 0.57 }

  it('单人框优先，封底四张小图面积之和再大也不能左右主角位置', () => {
    const collage = [0, 1, 2, 3].map(i => ({
      x: i % 2 * 0.25,
      y: Math.floor(i / 2) * 0.5,
      width: 0.23,
      height: 0.48,
      score: 0.92,
    }))
    expect(posterPosition([...collage, right], 1.8)).toBeGreaterThan(70)
    expect(posterPosition([left, ...collage.map(box => ({ ...box, x: box.x + 0.5 }))], 1.8)).toBeLessThan(30)
    expect(posterPosition([left], 4 / 3)).toBe(0)
    expect(posterPosition([right], 4 / 3)).toBe(100)
    expect(posterPosition([left], 1.8)).toBeGreaterThan(0)
  })

  it('居中的单一主体可以取居中裁切', () => {
    expect(posterPosition([{ ...left, x: 0.31 }], 1.8)).toBe(50)
  })

  it('主角跨过中线时，左右构图都可跨过中线保留完整人物框', () => {
    const aspect = 16 / 9
    const crop = 2 / 3 / aspect
    const subjectOnLeft = { x: 0.195, y: 0.19, width: 0.328, height: 0.73, score: 0.83 }
    const subjectOnRight = { ...subjectOnLeft, x: 1 - subjectOnLeft.x - subjectOnLeft.width }
    for (const subject of [subjectOnLeft, subjectOnRight]) {
      const start = posterPosition([subject], aspect) / 100 * (1 - crop)
      expect(start).toBeLessThan(subject.x)
      expect(start + crop).toBeGreaterThan(subject.x + subject.width)
    }
  })

  it('无人、两侧难分、过小、低置信和画幅保留不足时右裁', () => {
    for (const boxes of [
      [],
      [left, right],
      [{ ...left, height: 0.1 }],
      [{ ...left, score: 0.59 }],
      [{ ...left, width: 0.7 }],
    ]) {
      expect(posterPosition(boxes, 1.8)).toBe(100)
    }
  })

  it('从 COCO 类别中只解出 person，抑制同一人物的重复候选', () => {
    const grid = new Float32Array(14 * 14 * 85)
    const offset = (7 * 14 + 3) * 85
    grid[offset] = 8
    grid[offset + 6] = 8
    expect(personBoxes(grid)).toEqual([])
    grid[offset + 5] = 16
    const boxes = personBoxes(grid)
    expect(boxes).toHaveLength(1)
    expect(posterPosition([...boxes, { ...boxes[0], x: 0.01, score: 0.75 }], 4 / 3)).toBe(0)
  })

  it('内嵌的 SIMD 实现拒绝空权重', () => {
    const bytes = Uint8Array.from(atob(fastestDetWasm), c => c.charCodeAt(0))
    const { run } = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports
    expect(run).toBeTypeOf('function')
    expect(() => (run as () => number)()).toThrow(WebAssembly.RuntimeError)
  })
})

describe('封面后台检测', () => {
  const image = { key: 'a', blob: new Blob(['image']), meta: { revision: 'first' } }
  const onPosition = vi.fn<(position: number) => void>()
  const cleanup = vi.fn<(release: () => void) => void>()
  const schedule = (key: string) => getPersonCrop({ ...image, key }, 1.8, onPosition, cleanup)
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('Worker', class {})
    vi.stubGlobal('OffscreenCanvas', class {})
    updateMeta.mockResolvedValue(undefined)
  })
  afterEach(() => {
    resetPersonCrops()
    vi.clearAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('展示期间更新裁切，并去重、串行、离屏取消和空闲释放', async () => {
    expect(schedule('a')).toBe(100)
    schedule('a')
    schedule('b')
    schedule('c')
    cleanup.mock.calls[0][0]()
    cleanup.mock.calls[3][0]()
    await vi.advanceTimersByTimeAsync(299)
    expect(worker.postMessage).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(100)
    expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith({ blob: image.blob, aspect: 1.8 })
    const joined = vi.fn<(position: number) => void>()
    expect(getPersonCrop(image, 1.8, joined, cleanup)).toBe(100)
    const saved = worker.onmessage!({ data: 12 })
    expect(schedule('a')).toBe(12)
    expect(onPosition).toHaveBeenCalledExactlyOnceWith(12)
    expect(joined).toHaveBeenCalledExactlyOnceWith(12)
    await saved
    const write = updateMeta.mock.calls[0][2]
    expect(write({ revision: 'replaced' })).toBeUndefined()
    expect(write(image.meta)).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1000)
    expect(worker.postMessage).toHaveBeenCalledTimes(2)
    await worker.onmessage!({ data: 'unreadable' })
    expect(updateMeta).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(worker.terminate).toHaveBeenCalledOnce()
  })

  it('缓存版本命中时不检测，过期版本重算，清理后拒绝迟到的结果', async () => {
    const crop = { position: 11, version: 5 }
    expect(getPersonCrop({ ...image, meta: { crop } }, 1.8, onPosition, cleanup)).toBe(11)
    expect(cleanup).not.toHaveBeenCalled()
    expect(getPersonCrop({ ...image, meta: { crop: { ...crop, version: 4 } } }, 1.8, onPosition, cleanup)).toBe(11)
    expect(getPersonCrop({ ...image, meta: { crop: { ...crop, version: 3 } } }, 1.8, onPosition, cleanup)).toBe(100)
    await vi.advanceTimersByTimeAsync(300)
    const reply = worker.onmessage!
    resetPersonCrops()
    await reply({ data: 20 })
    expect(updateMeta).not.toHaveBeenCalled()
    expect(onPosition).not.toHaveBeenCalled()
  })

  it('人脸预览可供中途挂载的卡片使用，人体模型失败时不落盘', async () => {
    schedule('a')
    await vi.advanceTimersByTimeAsync(300)
    await worker.onmessage!({ data: { preview: 29 } })
    expect(onPosition).toHaveBeenCalledWith(29)
    const joined = vi.fn<(value: number) => void>()
    expect(getPersonCrop(image, 1.8, joined, cleanup)).toBe(29)
    expect(updateMeta).not.toHaveBeenCalled()
    await worker.onmessage!({ data: 38 })
    expect(joined).toHaveBeenCalledExactlyOnceWith(38)
    expect(onPosition).toHaveBeenLastCalledWith(38)
    schedule('b')
    await vi.advanceTimersByTimeAsync(300)
    await worker.onmessage!({ data: { preview: 12 } })
    await worker.onmessage!({ data: 'unreadable' })
    expect(onPosition).toHaveBeenLastCalledWith(12)
    expect(updateMeta).toHaveBeenCalledOnce()
  })

  it('仅更新当前版本，缓存右裁结果，写入失败也不阻塞下一张', async () => {
    const writes: Array<CoverMeta | undefined> = []
    updateMeta.mockImplementationOnce(async (_ns, _key, update) => {
      writes.push(update(image.meta), update({ revision: 'new' }))
      throw new Error('quota')
    })
    schedule('a')
    schedule('b')
    await vi.advanceTimersByTimeAsync(300)
    await worker.onmessage!({ data: 100 })
    expect(writes).toEqual([{ revision: 'first', crop: { version: 5, position: 100 } }, undefined])
    await vi.advanceTimersByTimeAsync(161)
    expect(worker.postMessage).toHaveBeenCalledTimes(2)
  })

  it('不为快速滚动、超量积压或不可用的模型反复启动检测', async () => {
    vi.setSystemTime(0)
    for (let i = 0; i < 200; i++)
      schedule(String(i))
    expect(cleanup).toHaveBeenCalledTimes(24)
    for (const [release] of cleanup.mock.calls)
      release()
    await vi.advanceTimersByTimeAsync(300)
    expect(worker.postMessage).not.toHaveBeenCalled()
    schedule('a')
    schedule('b')
    await vi.advanceTimersByTimeAsync(300)
    await worker.onmessage!({ data: 'unavailable' })
    schedule('c')
    await vi.advanceTimersByTimeAsync(1000)
    expect(worker.postMessage).toHaveBeenCalledOnce()
    expect(worker.terminate).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(300_000)
    schedule('d')
    await vi.advanceTimersByTimeAsync(300)
    expect(worker.postMessage).toHaveBeenCalledTimes(2)
  })
})
