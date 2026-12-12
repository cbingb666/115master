import type { FilesetResolver } from '@mediapipe/tasks-vision'
import type { BeautyDelegate } from './types.js'

type VisionFiles = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>
let loader = 0

/** MediaPipe 要求相邻输入的时间戳严格递增，系统时钟可能经过精度限制。 */
export function createFrameClock() {
  let last = -Infinity
  return () => {
    last = Math.max(performance.now(), last + 1)
    return last
  }
}

function freshVisionFiles(files: VisionFiles): VisionFiles {
  // Module workers cache the loader import while MediaPipe clears its global factory after each creation.
  return { ...files, wasmLoaderPath: `${files.wasmLoaderPath}#115master-vision-${++loader}` }
}

function getHardwareContext(canvas: OffscreenCanvas) {
  const context = canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: true })
  if (!context)
    return null
  const debug = context.getExtension('WEBGL_debug_renderer_info')
  const renderer: unknown = debug && context.getParameter(debug.UNMASKED_RENDERER_WEBGL)
  if (typeof renderer === 'string' && /swiftshader|llvmpipe|softpipe|software rasterizer|microsoft basic render driver/i.test(renderer)) {
    context.getExtension('WEBGL_lose_context')?.loseContext()
    return null
  }
  return context
}

export async function createVisionTask<Task extends { close: () => void }>(
  files: VisionFiles,
  create: (files: VisionFiles, delegate: BeautyDelegate, canvas: OffscreenCanvas) => Promise<Task>,
  announce?: (delegate: BeautyDelegate) => void,
) {
  async function load(delegate: BeautyDelegate) {
    const canvas = new OffscreenCanvas(1, 1)
    const context = delegate === 'GPU' ? getHardwareContext(canvas) : null
    if (delegate === 'GPU' && !context)
      throw new Error('无法为 MediaPipe 创建 GPU WebGL2 上下文')
    try {
      const task = await create(freshVisionFiles(files), delegate, canvas)
      announce?.(delegate)
      return { task, delegate, context }
    }
    catch (error) {
      context?.getExtension('WEBGL_lose_context')?.loseContext()
      throw error
    }
  }

  async function loadCpu(gpuError: unknown) {
    try {
      return await load('CPU')
    }
    catch (cpuError) {
      throw new Error(`MediaPipe GPU 和 CPU 均无法运行（GPU：${String(gpuError)}，CPU：${String(cpuError)}）`)
    }
  }

  let active = await load('GPU').catch(loadCpu)

  function close() {
    try {
      active.task.close()
    }
    catch { /* The failed GPU graph may already have lost its context. */ }
    active.context?.getExtension('WEBGL_lose_context')?.loseContext()
  }

  async function useCpu(reason: unknown) {
    if (active.delegate !== 'GPU')
      return
    const cpu = await loadCpu(reason)
    close()
    active = cpu
  }

  async function run<Result>(process: (task: Task, delegate: BeautyDelegate) => Result | Promise<Result>): Promise<Result> {
    try {
      if (active.context?.isContextLost())
        throw new Error('MediaPipe GPU WebGL2 上下文丢失')
      return await process(active.task, active.delegate)
    }
    catch (error) {
      if (active.delegate === 'CPU')
        throw error
      await useCpu(error)
      return await process(active.task, active.delegate)
    }
  }
  return { run }
}
