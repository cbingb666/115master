import type { CompiledColorGrade } from './colorGrading'
import type {
  BeautyPassInput,
  GanResidualInput,
  NormalizedBounds,
  RenderFrameInput,
  RenderViewport,
  SkinMaskInput,
  VideoColorRenderer,
} from './types'
import {
  fitSource,
  horizontalBoxSource,
  momentsSource,
  verticalSupportAverageSource,
} from './guidedFilterShaders'
import {
  ganSource,
  guidedSmoothingSource,
  presentationSource,
  sharpenSource,
  vertexSource,
} from './shaders'

interface PostColorUniforms {
  matchMacVideoOverlay: WebGLUniformLocation | null
  hasPointGrade: WebGLUniformLocation | null
  brightness: WebGLUniformLocation | null
  contrast: WebGLUniformLocation | null
  highlightsDelta: WebGLUniformLocation | null
  shadowsDelta: WebGLUniformLocation | null
  colorTempGain: WebGLUniformLocation | null
  hueGain: WebGLUniformLocation | null
  hueOffset: WebGLUniformLocation | null
  saturationMatrix: WebGLUniformLocation | null
  saturationOffset: WebGLUniformLocation | null
  skinWhiteningEnabled: WebGLUniformLocation | null
  skinWhiteningCurve: WebGLUniformLocation | null
  skinWhiteningGain: WebGLUniformLocation | null
}

interface PresentationResources {
  program: WebGLProgram
  postColor: PostColorUniforms
}

interface GuidedResources {
  moments: WebGLProgram
  horizontalBox: WebGLProgram
  verticalSupportAverage: WebGLProgram
  fit: WebGLProgram
  composite: WebGLProgram
  momentsStep: WebGLUniformLocation | null
  horizontalBoxRadius: WebGLUniformLocation | null
  horizontalBoxBounds: WebGLUniformLocation | null
  verticalAverageRadius: WebGLUniformLocation | null
  verticalAverageBounds: WebGLUniformLocation | null
  fitRadius: WebGLUniformLocation | null
  fitBounds: WebGLUniformLocation | null
  compositePostColor: PostColorUniforms
  compositeStrength: WebGLUniformLocation | null
  compositeStep: WebGLUniformLocation | null
  compositeBounds: WebGLUniformLocation | null
}

interface GanResources {
  program: WebGLProgram
  postColor: PostColorUniforms
  strength: WebGLUniformLocation | null
  roi: WebGLUniformLocation | null
  texture: WebGLTexture | undefined
  textureSize: number
}

interface SharpenResources {
  program: WebGLProgram
  flipY: WebGLUniformLocation | null
  amount: WebGLUniformLocation | null
}

interface GridTarget {
  framebuffer: WebGLFramebuffer
  textures: [WebGLTexture, WebGLTexture, WebGLTexture]
}

interface GridTargets {
  width: number
  height: number
  first: GridTarget
  second: GridTarget
}

interface SharpnessTarget {
  width: number
  height: number
  framebuffer: WebGLFramebuffer
  texture: WebGLTexture
}

const skinSamplers = ['videoFrame', 'skinMask']
const gridSamplers = ['gridVector', 'gridDiagonal', 'gridCross']
const firstGridUnit = skinSamplers.length
const sharpenUnitOffset = firstGridUnit + gridSamplers.length

function compileShader(gl: WebGL2RenderingContext, type: number, source: string) {
  const shader = gl.createShader(type)
  if (!shader)
    throw new Error('无法创建 WebGL2 着色器')
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const failure = gl.getShaderInfoLog(shader)
    gl.deleteShader(shader)
    throw new Error(failure || 'WebGL2 着色器编译失败')
  }
  return shader
}

function createTexture(gl: WebGL2RenderingContext, unit: number, filter: number) {
  const texture = gl.createTexture()
  if (!texture)
    throw new Error('无法创建 WebGL2 纹理')
  gl.activeTexture(unit)
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  return texture
}

function bindTexture(gl: WebGL2RenderingContext, unit: number, texture: WebGLTexture | null) {
  gl.activeTexture(unit)
  gl.bindTexture(gl.TEXTURE_2D, texture)
}

function makeProgram(
  gl: WebGL2RenderingContext,
  vertex: WebGLShader,
  source: string,
  samplers: string[],
  firstUnit = 0,
) {
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, source)
  const program = gl.createProgram()
  if (!program) {
    gl.deleteShader(fragment)
    throw new Error('无法创建 WebGL2 程序')
  }
  gl.attachShader(program, vertex)
  gl.attachShader(program, fragment)
  gl.linkProgram(program)
  gl.deleteShader(fragment)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const failure = gl.getProgramInfoLog(program)
    gl.deleteProgram(program)
    throw new Error(failure || 'WebGL2 着色器链接失败')
  }
  gl.useProgram(program)
  for (const [index, sampler] of samplers.entries())
    gl.uniform1i(gl.getUniformLocation(program, sampler), firstUnit + index)
  return program
}

function locatePostColorUniforms(gl: WebGL2RenderingContext, program: WebGLProgram): PostColorUniforms {
  return {
    matchMacVideoOverlay: gl.getUniformLocation(program, 'matchMacVideoOverlay'),
    hasPointGrade: gl.getUniformLocation(program, 'uHasPointGrade'),
    brightness: gl.getUniformLocation(program, 'uBrightness'),
    contrast: gl.getUniformLocation(program, 'uContrast'),
    highlightsDelta: gl.getUniformLocation(program, 'uHighlightsDelta'),
    shadowsDelta: gl.getUniformLocation(program, 'uShadowsDelta'),
    colorTempGain: gl.getUniformLocation(program, 'uColorTempGain'),
    hueGain: gl.getUniformLocation(program, 'uHueGain'),
    hueOffset: gl.getUniformLocation(program, 'uHueOffset'),
    saturationMatrix: gl.getUniformLocation(program, 'uSaturationMatrix'),
    saturationOffset: gl.getUniformLocation(program, 'uSaturationOffset'),
    skinWhiteningEnabled: gl.getUniformLocation(program, 'uSkinWhiteningEnabled'),
    skinWhiteningCurve: gl.getUniformLocation(program, 'uSkinWhiteningCurve'),
    skinWhiteningGain: gl.getUniformLocation(program, 'uSkinWhiteningGain'),
  }
}

function createGridTarget(gl: WebGL2RenderingContext, width: number, height: number): GridTarget {
  const framebuffer = gl.createFramebuffer()
  if (!framebuffer)
    throw new Error('无法创建磨皮帧缓冲')
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
  const allocated: WebGLTexture[] = []
  function attachTexture(index: number) {
    const texture = createTexture(gl, gl.TEXTURE0 + firstGridUnit + index, gl.NEAREST)
    allocated.push(texture)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32UI, width, height)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + index, gl.TEXTURE_2D, texture, 0)
    return texture
  }
  try {
    const textures: GridTarget['textures'] = [attachTexture(0), attachTexture(1), attachTexture(2)]
    gl.drawBuffers(textures.map((_, index) => gl.COLOR_ATTACHMENT0 + index))
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE || gl.getError() !== gl.NO_ERROR)
      throw new Error('无法分配磨皮滤波纹理')
    return { framebuffer, textures }
  }
  catch (error) {
    for (const texture of allocated)
      gl.deleteTexture(texture)
    gl.deleteFramebuffer(framebuffer)
    throw error
  }
  finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }
}

function deleteGridTarget(gl: WebGL2RenderingContext, target: GridTarget) {
  gl.deleteFramebuffer(target.framebuffer)
  for (const texture of target.textures)
    gl.deleteTexture(texture)
}

function bindGridInput(gl: WebGL2RenderingContext, target: GridTarget) {
  for (const [index, texture] of target.textures.entries())
    bindTexture(gl, gl.TEXTURE0 + firstGridUnit + index, texture)
}

function createSharpnessTarget(
  gl: WebGL2RenderingContext,
  unit: number,
  width: number,
  height: number,
): SharpnessTarget {
  const framebuffer = gl.createFramebuffer()
  if (!framebuffer)
    throw new Error('无法创建锐化帧缓冲')
  let texture: WebGLTexture | undefined
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
  try {
    texture = createTexture(gl, unit, gl.LINEAR)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE || gl.getError() !== gl.NO_ERROR)
      throw new Error('无法分配锐化帧缓冲纹理')
    return { width, height, framebuffer, texture }
  }
  catch (error) {
    if (texture)
      gl.deleteTexture(texture)
    gl.deleteFramebuffer(framebuffer)
    throw error
  }
  finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    bindTexture(gl, unit, null)
  }
}

export function createVideoColorRenderer(canvas: HTMLCanvasElement): VideoColorRenderer {
  const context = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false })
  if (!context)
    throw new Error('当前浏览器无法创建 WebGL2 上下文')
  const gl = context

  const residualUnit = gl.TEXTURE0 + firstGridUnit
  const sharpenUnit = gl.TEXTURE0 + sharpenUnitOffset
  const saturationMatrixBuffer = new Float32Array(9)

  let presentation!: PresentationResources
  let videoTexture!: WebGLTexture
  let maskTexture!: WebGLTexture
  let maxTextureSize = 0
  let guided: GuidedResources | undefined
  let gan: GanResources | undefined
  let sharpen: SharpenResources | undefined
  let gridTargets: GridTargets | undefined
  let sharpnessTarget: SharpnessTarget | undefined
  let textureWidth = 0
  let textureHeight = 0
  let maskWidth = 0
  let maskHeight = 0
  let colorFrame: OffscreenCanvasRenderingContext2D | undefined
  let bounds: NormalizedBounds | undefined
  let disposed = false

  function releaseGridTargets() {
    if (!gridTargets)
      return
    deleteGridTarget(gl, gridTargets.first)
    deleteGridTarget(gl, gridTargets.second)
    gridTargets = undefined
  }

  function releaseSharpnessTarget() {
    if (!sharpnessTarget)
      return
    gl.deleteFramebuffer(sharpnessTarget.framebuffer)
    gl.deleteTexture(sharpnessTarget.texture)
    sharpnessTarget = undefined
  }

  function releaseAllResources() {
    releaseGridTargets()
    releaseSharpnessTarget()
    if (guided) {
      gl.deleteProgram(guided.moments)
      gl.deleteProgram(guided.horizontalBox)
      gl.deleteProgram(guided.verticalSupportAverage)
      gl.deleteProgram(guided.fit)
      gl.deleteProgram(guided.composite)
      guided = undefined
    }
    if (gan) {
      if (gan.texture)
        gl.deleteTexture(gan.texture)
      gl.deleteProgram(gan.program)
      gan = undefined
    }
    if (sharpen) {
      gl.deleteProgram(sharpen.program)
      sharpen = undefined
    }
    if (presentation) {
      gl.deleteProgram(presentation.program)
      presentation = undefined!
    }
    if (videoTexture) {
      gl.deleteTexture(videoTexture)
      videoTexture = undefined!
    }
    if (maskTexture) {
      gl.deleteTexture(maskTexture)
      maskTexture = undefined!
    }
    textureWidth = 0
    textureHeight = 0
    maskWidth = 0
    maskHeight = 0
    bounds = undefined
  }

  function initBaseResources() {
    const vertex = compileShader(gl, gl.VERTEX_SHADER, vertexSource)
    let program: WebGLProgram | undefined
    let createdVideoTexture: WebGLTexture | undefined
    let createdMaskTexture: WebGLTexture | undefined
    try {
      program = makeProgram(gl, vertex, presentationSource, ['videoFrame'])
      createdVideoTexture = createTexture(gl, gl.TEXTURE0, gl.LINEAR)
      createdMaskTexture = createTexture(gl, gl.TEXTURE1, gl.NEAREST)
      presentation = {
        program,
        postColor: locatePostColorUniforms(gl, program),
      }
      videoTexture = createdVideoTexture
      maskTexture = createdMaskTexture
      maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE)
    }
    catch (error) {
      if (createdMaskTexture)
        gl.deleteTexture(createdMaskTexture)
      if (createdVideoTexture)
        gl.deleteTexture(createdVideoTexture)
      if (program)
        gl.deleteProgram(program)
      throw error
    }
    finally {
      gl.deleteShader(vertex)
    }
  }

  function ensureGuidedResources(): GuidedResources {
    if (guided)
      return guided
    const vertex = compileShader(gl, gl.VERTEX_SHADER, vertexSource)
    const created: WebGLProgram[] = []
    try {
      const moments = makeProgram(gl, vertex, momentsSource, skinSamplers)
      created.push(moments)
      const horizontalBox = makeProgram(gl, vertex, horizontalBoxSource, gridSamplers, firstGridUnit)
      created.push(horizontalBox)
      const verticalSupportAverage = makeProgram(gl, vertex, verticalSupportAverageSource, gridSamplers, firstGridUnit)
      created.push(verticalSupportAverage)
      const fit = makeProgram(gl, vertex, fitSource, gridSamplers, firstGridUnit)
      created.push(fit)
      const composite = makeProgram(gl, vertex, guidedSmoothingSource, [...skinSamplers, ...gridSamplers])
      created.push(composite)
      guided = {
        moments,
        horizontalBox,
        verticalSupportAverage,
        fit,
        composite,
        momentsStep: gl.getUniformLocation(moments, 'gridStep'),
        horizontalBoxRadius: gl.getUniformLocation(horizontalBox, 'boxRadius'),
        horizontalBoxBounds: gl.getUniformLocation(horizontalBox, 'gridBounds'),
        verticalAverageRadius: gl.getUniformLocation(verticalSupportAverage, 'boxRadius'),
        verticalAverageBounds: gl.getUniformLocation(verticalSupportAverage, 'gridBounds'),
        fitRadius: gl.getUniformLocation(fit, 'boxRadius'),
        fitBounds: gl.getUniformLocation(fit, 'gridBounds'),
        compositePostColor: locatePostColorUniforms(gl, composite),
        compositeStrength: gl.getUniformLocation(composite, 'strength'),
        compositeStep: gl.getUniformLocation(composite, 'gridStep'),
        compositeBounds: gl.getUniformLocation(composite, 'gridBounds'),
      }
      return guided
    }
    catch (error) {
      for (const program of created)
        gl.deleteProgram(program)
      throw error
    }
    finally {
      gl.deleteShader(vertex)
    }
  }

  function ensureGanResources(size: number): GanResources {
    if (!gan) {
      const vertex = compileShader(gl, gl.VERTEX_SHADER, vertexSource)
      try {
        const program = makeProgram(gl, vertex, ganSource, [...skinSamplers, 'residual'])
        gan = {
          program,
          postColor: locatePostColorUniforms(gl, program),
          strength: gl.getUniformLocation(program, 'strength'),
          roi: gl.getUniformLocation(program, 'roi'),
          texture: undefined,
          textureSize: 0,
        }
      }
      finally {
        gl.deleteShader(vertex)
      }
    }

    if (!gan.texture || gan.textureSize !== size) {
      if (gan.texture) {
        gl.deleteTexture(gan.texture)
        gan.texture = undefined
        gan.textureSize = 0
      }
      const texture = createTexture(gl, residualUnit, gl.LINEAR)
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGB16F, size, size)
      if (gl.getError() !== gl.NO_ERROR) {
        gl.deleteTexture(texture)
        throw new Error('无法分配 GAN 残差纹理')
      }
      gan.texture = texture
      gan.textureSize = size
    }

    return gan
  }

  function ensureSharpenResources(): SharpenResources {
    if (sharpen)
      return sharpen
    const vertex = compileShader(gl, gl.VERTEX_SHADER, vertexSource)
    try {
      const program = makeProgram(gl, vertex, sharpenSource, ['sourceFrame'], sharpenUnitOffset)
      sharpen = {
        program,
        flipY: gl.getUniformLocation(program, 'uFlipY'),
        amount: gl.getUniformLocation(program, 'uSharpnessAmount'),
      }
      return sharpen
    }
    finally {
      gl.deleteShader(vertex)
    }
  }

  function ensureGridTargets(width: number, height: number): GridTargets {
    if (gridTargets?.width === width && gridTargets.height === height)
      return gridTargets
    releaseGridTargets()
    const first = createGridTarget(gl, width, height)
    try {
      const second = createGridTarget(gl, width, height)
      gridTargets = { width, height, first, second }
      return gridTargets
    }
    catch (error) {
      deleteGridTarget(gl, first)
      throw error
    }
  }

  function ensureSharpnessTarget(width: number, height: number): SharpnessTarget {
    if (sharpnessTarget?.width === width && sharpnessTarget.height === height)
      return sharpnessTarget
    releaseSharpnessTarget()
    sharpnessTarget = createSharpnessTarget(gl, sharpenUnit, width, height)
    return sharpnessTarget
  }

  function applyPostColorUniforms(
    locs: PostColorUniforms,
    display709: boolean,
    grade: CompiledColorGrade,
  ) {
    gl.uniform1i(locs.matchMacVideoOverlay, Number(display709))
    gl.uniform1i(locs.hasPointGrade, Number(grade.hasPointGrade))
    if (!grade.hasPointGrade)
      return
    gl.uniform3f(locs.brightness, grade.brightness[0], grade.brightness[1], grade.brightness[2])
    gl.uniform2f(locs.contrast, grade.contrast[0], grade.contrast[1])
    gl.uniform1f(locs.highlightsDelta, grade.highlightsDelta)
    gl.uniform1f(locs.shadowsDelta, grade.shadowsDelta)
    gl.uniform3f(locs.colorTempGain, grade.colorTempGain[0], grade.colorTempGain[1], grade.colorTempGain[2])
    gl.uniform3f(locs.hueGain, grade.hueGain[0], grade.hueGain[1], grade.hueGain[2])
    gl.uniform3f(locs.hueOffset, grade.hueOffset[0], grade.hueOffset[1], grade.hueOffset[2])
    saturationMatrixBuffer.set(grade.saturationMatrix)
    gl.uniformMatrix3fv(locs.saturationMatrix, false, saturationMatrixBuffer)
    gl.uniform1f(locs.saturationOffset, grade.saturationOffset)
    gl.uniform1i(locs.skinWhiteningEnabled, Number(grade.skinWhiteningEnabled))
    gl.uniform2f(locs.skinWhiteningCurve, grade.skinWhiteningCurve[0], grade.skinWhiteningCurve[1])
    gl.uniform3f(
      locs.skinWhiteningGain,
      grade.skinWhiteningGain[0],
      grade.skinWhiteningGain[1],
      grade.skinWhiteningGain[2],
    )
  }

  function uploadVideoFrame(image: CanvasImageSource, width: number, height: number) {
    // Convert decoded frames to display SDR sRGB before WebGL samples RGB values;
    // direct WebGL video uploads can apply a different transfer curve from playback.
    colorFrame ??= new OffscreenCanvas(width, height).getContext('2d', { alpha: false, colorSpace: 'srgb' }) ?? undefined
    if (!colorFrame)
      throw new Error('无法创建视频色彩转换画布')
    const source = colorFrame.canvas
    if (source.width !== width || source.height !== height) {
      source.width = width
      source.height = height
    }
    try {
      colorFrame.drawImage(image, 0, 0, width, height)
      bindTexture(gl, gl.TEXTURE0, videoTexture)
      const resized = textureWidth !== width || textureHeight !== height
      if (resized)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source)
      if (resized) {
        if (gl.getError() !== gl.NO_ERROR) {
          textureWidth = 0
          textureHeight = 0
          throw new Error('无法读取视频帧')
        }
        textureWidth = width
        textureHeight = height
      }
    }
    catch (error) {
      // Discard a potentially tainted 2D canvas so clean sources can upload afterward.
      colorFrame = undefined
      throw error
    }
  }

  function smoothSkin(
    targetFramebuffer: WebGLFramebuffer | null,
    width: number,
    height: number,
    [left, top, right, bottom]: NormalizedBounds,
    strength: number,
    display709: boolean,
    colorGrade: CompiledColorGrade,
  ) {
    const x = Math.max(0, Math.floor(left * width))
    const y = Math.max(0, Math.floor(top * height))
    const rightEdge = Math.min(width, Math.ceil(right * width))
    const bottomEdge = Math.min(height, Math.ceil(bottom * height))
    if (x >= rightEdge || y >= bottomEdge)
      return

    const resources = ensureGuidedResources()
    const longEdge = Math.max(width, height)
    const shortEdge = Math.min(width, height)
    const step = longEdge <= 1920 && shortEdge <= 1080
      ? 2
      : 4 * Math.ceil(Math.max(longEdge / 4096, shortEdge / 2160))
    const radius = Math.min(8, Math.max(2, Math.round(0.015 * shortEdge / step)))
    const gridWidth = Math.ceil(width / step)
    const gridHeight = Math.ceil(height / step)
    const { first, second } = ensureGridTargets(gridWidth, gridHeight)

    const twoBoxPassesMargin = 2 * radius
    const bilinearReconstructionMargin = 1
    const tileMargin = twoBoxPassesMargin + bilinearReconstructionMargin
    const gridLeft = Math.max(0, Math.floor(x / step) - tileMargin)
    const gridTop = Math.max(0, Math.floor(y / step) - tileMargin)
    const gridRight = Math.min(gridWidth, Math.ceil(rightEdge / step) + tileMargin)
    const gridBottom = Math.min(gridHeight, Math.ceil(bottomEdge / step) + tileMargin)

    gl.viewport(0, 0, gridWidth, gridHeight)
    gl.enable(gl.SCISSOR_TEST)
    try {
      gl.scissor(gridLeft, gridTop, gridRight - gridLeft, gridBottom - gridTop)

      gl.bindFramebuffer(gl.FRAMEBUFFER, first.framebuffer)
      gl.useProgram(resources.moments)
      gl.uniform1i(resources.momentsStep, step)
      gl.drawArrays(gl.TRIANGLES, 0, 3)

      gl.bindFramebuffer(gl.FRAMEBUFFER, second.framebuffer)
      bindGridInput(gl, first)
      gl.useProgram(resources.horizontalBox)
      gl.uniform4i(resources.horizontalBoxBounds, gridLeft, gridTop, gridRight, gridBottom)
      gl.uniform1i(resources.horizontalBoxRadius, radius)
      gl.drawArrays(gl.TRIANGLES, 0, 3)

      gl.bindFramebuffer(gl.FRAMEBUFFER, first.framebuffer)
      bindGridInput(gl, second)
      gl.useProgram(resources.fit)
      gl.uniform4i(resources.fitBounds, gridLeft, gridTop, gridRight, gridBottom)
      gl.uniform1i(resources.fitRadius, radius)
      gl.drawArrays(gl.TRIANGLES, 0, 3)

      gl.bindFramebuffer(gl.FRAMEBUFFER, second.framebuffer)
      bindGridInput(gl, first)
      gl.useProgram(resources.horizontalBox)
      gl.drawArrays(gl.TRIANGLES, 0, 3)

      gl.bindFramebuffer(gl.FRAMEBUFFER, first.framebuffer)
      bindGridInput(gl, second)
      gl.useProgram(resources.verticalSupportAverage)
      gl.uniform4i(resources.verticalAverageBounds, gridLeft, gridTop, gridRight, gridBottom)
      gl.uniform1i(resources.verticalAverageRadius, radius)
      gl.drawArrays(gl.TRIANGLES, 0, 3)

      gl.bindFramebuffer(gl.FRAMEBUFFER, targetFramebuffer)
      bindGridInput(gl, first)
      gl.viewport(0, 0, width, height)
      gl.scissor(x, height - bottomEdge, rightEdge - x, bottomEdge - y)
      gl.useProgram(resources.composite)
      applyPostColorUniforms(resources.compositePostColor, display709, colorGrade)
      gl.uniform4i(resources.compositeBounds, gridLeft, gridTop, gridRight, gridBottom)
      gl.uniform1i(resources.compositeStep, step)
      gl.uniform1f(resources.compositeStrength, strength)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    finally {
      gl.disable(gl.SCISSOR_TEST)
    }
  }

  function compositeGan(
    targetFramebuffer: WebGLFramebuffer | null,
    width: number,
    height: number,
    residual: GanResidualInput,
    strength: number,
    display709: boolean,
    colorGrade: CompiledColorGrade,
  ) {
    const { size, rgbDeltas, roi: [x, y, edge] } = residual
    if (!(size > 0 && Number.isInteger(size) && size <= maxTextureSize))
      throw new Error('无效的 GAN 残差尺寸')
    if (rgbDeltas.length < size * size * 3)
      throw new Error('GAN 残差像素数据不足')

    const resources = ensureGanResources(size)
    gl.bindFramebuffer(gl.FRAMEBUFFER, targetFramebuffer)
    gl.viewport(0, 0, width, height)
    bindTexture(gl, residualUnit, resources.texture!)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, size, size, gl.RGB, gl.FLOAT, rgbDeltas)
    gl.useProgram(resources.program)
    applyPostColorUniforms(resources.postColor, display709, colorGrade)
    gl.uniform1f(resources.strength, strength)
    gl.uniform4f(resources.roi, x / width, y / height, edge / width, edge / height)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  function drawColorAndBeauty(
    targetFramebuffer: WebGLFramebuffer | null,
    width: number,
    height: number,
    display709: boolean,
    colorGrade: CompiledColorGrade,
    beauty: BeautyPassInput | undefined,
  ) {
    if (beauty?.kind === 'gan' && bounds && beauty.strength > 0) {
      compositeGan(targetFramebuffer, width, height, beauty.residual, beauty.strength, display709, colorGrade)
      return
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, targetFramebuffer)
    gl.viewport(0, 0, width, height)
    gl.useProgram(presentation.program)
    applyPostColorUniforms(presentation.postColor, display709, colorGrade)
    gl.drawArrays(gl.TRIANGLES, 0, 3)

    if (beauty?.kind === 'guided' && bounds && beauty.strength > 0)
      smoothSkin(targetFramebuffer, width, height, bounds, beauty.strength, display709, colorGrade)
  }

  function runSharpen(
    sourceTexture: WebGLTexture,
    flipY: boolean,
    width: number,
    height: number,
    amount: number,
  ) {
    const resources = ensureSharpenResources()
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, width, height)
    bindTexture(gl, sharpenUnit, sourceTexture)
    gl.useProgram(resources.program)
    gl.uniform1i(resources.flipY, Number(flipY))
    gl.uniform1f(resources.amount, amount)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    bindTexture(gl, sharpenUnit, null)
  }

  try {
    initBaseResources()
  }
  catch (error) {
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    throw error
  }

  return {
    setSkin(skin?: SkinMaskInput) {
      if (disposed)
        return
      bounds = skin?.bounds
      if (!skin)
        return
      const { mask } = skin
      bindTexture(gl, gl.TEXTURE1, maskTexture)
      if (mask.width === maskWidth && mask.height === maskHeight) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, mask)
      }
      else {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, mask)
        if (gl.getError() !== gl.NO_ERROR) {
          maskWidth = 0
          maskHeight = 0
          throw new Error('无法上传肤色遮罩')
        }
        maskWidth = mask.width
        maskHeight = mask.height
      }
    },

    draw(frame: RenderFrameInput): RenderViewport {
      if (disposed)
        throw new Error('WebGL2 渲染器已释放')
      const { source, width, height, colorGrade, matchMacVideoOverlay, beauty } = frame
      if (!(width > 0 && height > 0) || !Number.isFinite(width) || !Number.isFinite(height))
        throw new Error('无效的视频帧尺寸')
      if (Math.max(width, height) > maxTextureSize)
        throw new Error('视频帧超出 WebGL2 纹理限制')
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
      }

      const colorSpace = matchMacVideoOverlay && typeof VideoFrame !== 'undefined' && source instanceof VideoFrame
        && (source.format === 'NV12' || source.format === null)
        ? source.colorSpace
        : undefined
      const display709 = colorSpace?.transfer === 'bt709' && colorSpace.primaries === 'bt709'

      uploadVideoFrame(source, width, height)

      const useGuided = Boolean(bounds && beauty?.kind === 'guided' && beauty.strength > 0)
      const useGan = Boolean(bounds && beauty?.kind === 'gan' && beauty.strength > 0)
      if (!useGuided)
        releaseGridTargets()

      const activeBeauty = useGuided || useGan ? beauty : undefined
      if (colorGrade.sharpnessAmount === 0) {
        releaseSharpnessTarget()
        drawColorAndBeauty(null, width, height, display709, colorGrade, activeBeauty)
        return { x: 0, y: 0, width, height }
      }

      if (!display709 && !colorGrade.hasPointGrade && !activeBeauty) {
        releaseSharpnessTarget()
        runSharpen(videoTexture, true, width, height, colorGrade.sharpnessAmount)
        return { x: 0, y: 0, width, height }
      }

      const target = ensureSharpnessTarget(width, height)
      drawColorAndBeauty(target.framebuffer, width, height, display709, colorGrade, activeBeauty)
      runSharpen(target.texture, false, width, height, colorGrade.sharpnessAmount)
      return { x: 0, y: 0, width, height }
    },

    trimMemory() {
      if (disposed)
        return
      releaseGridTargets()
      releaseSharpnessTarget()
    },

    restore() {
      if (disposed || gl.isContextLost())
        throw new Error('WebGL2 上下文尚未恢复')
      releaseAllResources()
      initBaseResources()
    },

    dispose() {
      if (disposed)
        return
      disposed = true
      releaseAllResources()
      colorFrame = undefined
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }
}
