import type { GanCorrection } from './ganInference'
import type { SemanticSkin } from './types'
import { ganSize } from './ganProtocol'
import { boxSource, fitSource, guidedCompositeShader, momentsSource } from './guidedFilterShaders'

export interface BeautyStrengths {
  smoothing: number
}

interface PresentedBeautyFrame {
  image: CanvasImageSource
  matchMacVideoOverlay?: boolean
  skinGain: number
  ganCorrection?: GanCorrection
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

const vertexSource = `#version 300 es
out vec2 uv;
void main() {
  uv = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}`

const fragmentHeader = `#version 300 es
precision highp float;
precision highp int;
in vec2 uv;
out vec4 color;
`

const displayColorShader = `
uniform bool matchMacVideoOverlay;

vec3 displayVideoColor(vec3 rgb) {
  if (!matchMacVideoOverlay)
    return rgb;
  // CoreVideo displays Rec.709 video overlays with a 1.961 transfer exponent.
  vec3 linear = pow(rgb, vec3(1.961));
  return mix(1.055 * pow(linear, vec3(1.0 / 2.4)) - 0.055, 12.92 * linear,
    lessThanEqual(linear, vec3(0.0031308)));
}`

const presentationSource = `${fragmentHeader}${displayColorShader}
uniform sampler2D videoFrame;
void main() {
  color = vec4(displayVideoColor(texture(videoFrame, vec2(uv.x, 1.0 - uv.y)).rgb), 1.0);
}`

const smoothingSource = `${fragmentHeader}${displayColorShader}${guidedCompositeShader}
void main() {
  color = vec4(displayVideoColor(smoothSkin()), 1.0);
}`

const ganSource = `${fragmentHeader}${displayColorShader}
uniform sampler2D videoFrame;
uniform sampler2D skinMask;
uniform sampler2D residual;
uniform vec4 roi;
uniform float strength;

void main() {
  vec2 xy = vec2(uv.x, 1.0 - uv.y);
  vec3 rgb = texture(videoFrame, xy).rgb;
  if (texture(skinMask, xy).a > 0.5) {
    vec2 face = (xy - roi.xy) / roi.zw;
    vec3 delta = texture(residual, face).rgb;
    rgb = clamp(rgb + strength * delta, 0.0, 1.0);
  }
  color = vec4(displayVideoColor(rgb), 1.0);
}`

const skinSamplers = ['videoFrame', 'skinMask']
const gridSamplers = ['gridRgb', 'gridDiagonal', 'gridCross']
const firstGridUnit = skinSamplers.length

function compile(gl: WebGL2RenderingContext, type: number, source: string) {
  const shader = gl.createShader(type)
  if (!shader)
    throw new Error('无法创建 WebGL2 着色器')
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const failure = gl.getShaderInfoLog(shader)
    gl.deleteShader(shader)
    throw new Error(failure || '美颜着色器编译失败')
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

function bindTexture(gl: WebGL2RenderingContext, unit: number, texture: WebGLTexture) {
  gl.activeTexture(unit)
  gl.bindTexture(gl.TEXTURE_2D, texture)
}

function makeProgram(gl: WebGL2RenderingContext, vertex: WebGLShader, source: string, samplers: string[], firstUnit = 0) {
  const fragment = compile(gl, gl.FRAGMENT_SHADER, source)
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
    throw new Error(failure || '美颜着色器链接失败')
  }
  gl.useProgram(program)
  for (const [index, sampler] of samplers.entries())
    gl.uniform1i(gl.getUniformLocation(program, sampler), firstUnit + index)
  return program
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
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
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

export function createBeautyRenderer(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false })
  if (!context)
    throw new Error('当前浏览器无法创建 WebGL2 上下文')
  const gl = context

  try {
    const vertex = compile(gl, gl.VERTEX_SHADER, vertexSource)
    const presentation = makeProgram(gl, vertex, presentationSource, ['videoFrame'])
    const moments = makeProgram(gl, vertex, momentsSource, skinSamplers)
    const box = makeProgram(gl, vertex, boxSource, gridSamplers, firstGridUnit)
    const fit = makeProgram(gl, vertex, fitSource, gridSamplers, firstGridUnit)
    const smoothing = makeProgram(gl, vertex, smoothingSource, [...skinSamplers, ...gridSamplers])
    gl.deleteShader(vertex)
    const videoTexture = createTexture(gl, gl.TEXTURE0, gl.LINEAR)
    const maskTexture = createTexture(gl, gl.TEXTURE1, gl.NEAREST)
    const presentationColor = gl.getUniformLocation(presentation, 'matchMacVideoOverlay')
    const smoothingColor = gl.getUniformLocation(smoothing, 'matchMacVideoOverlay')
    const smoothingStrength = gl.getUniformLocation(smoothing, 'strength')
    const smoothingStep = gl.getUniformLocation(smoothing, 'gridStep')
    const smoothingBounds = gl.getUniformLocation(smoothing, 'gridBounds')
    const momentsStep = gl.getUniformLocation(moments, 'gridStep')
    const boxRadius = gl.getUniformLocation(box, 'boxRadius')
    const boxBounds = gl.getUniformLocation(box, 'gridBounds')
    const boxAverage = gl.getUniformLocation(box, 'averageCoefficients')
    const fitRadius = gl.getUniformLocation(fit, 'boxRadius')
    const fitBounds = gl.getUniformLocation(fit, 'gridBounds')
    const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE)
    const residualUnit = gl.TEXTURE0 + firstGridUnit
    let gan: ReturnType<typeof createGanResources> | undefined

    function createGanResources() {
      const vertex = compile(gl, gl.VERTEX_SHADER, vertexSource)
      try {
        const program = makeProgram(gl, vertex, ganSource, [...skinSamplers, 'residual'])
        try {
          const texture = createTexture(gl, residualUnit, gl.LINEAR)
          gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGB16F, ganSize, ganSize)
          return {
            program,
            texture,
            color: gl.getUniformLocation(program, 'matchMacVideoOverlay'),
            strength: gl.getUniformLocation(program, 'strength'),
            roi: gl.getUniformLocation(program, 'roi'),
          }
        }
        catch (error) {
          gl.deleteProgram(program)
          throw error
        }
      }
      finally {
        gl.deleteShader(vertex)
      }
    }

    let textureWidth = 0
    let textureHeight = 0
    let maskWidth = 0
    let maskHeight = 0
    let colorFrame: OffscreenCanvasRenderingContext2D | undefined
    let bounds: SemanticSkin['bounds'] | undefined
    let targets: GridTargets | undefined

    function releaseGridTargets() {
      if (targets) {
        deleteGridTarget(gl, targets.first)
        deleteGridTarget(gl, targets.second)
        targets = undefined
      }
    }

    function gridTargets(width: number, height: number) {
      if (targets?.width === width && targets.height === height)
        return targets
      releaseGridTargets()
      const first = createGridTarget(gl, width, height)
      try {
        const second = createGridTarget(gl, width, height)
        targets = { width, height, first, second }
        return targets
      }
      catch (error) {
        deleteGridTarget(gl, first)
        throw error
      }
    }

    function uploadVideoFrame(image: CanvasImageSource, width: number, height: number) {
      // Convert the decoded frame to display SDR before WebGL samples its RGB values.
      // Direct WebGL video uploads can apply a different transfer curve from video playback.
      colorFrame ??= new OffscreenCanvas(width, height).getContext('2d', { alpha: false, colorSpace: 'srgb' }) ?? undefined
      if (!colorFrame)
        throw new Error('无法创建视频色彩转换画布')
      const source = colorFrame.canvas
      if (source.width !== width || source.height !== height) {
        source.width = width
        source.height = height
      }
      colorFrame.drawImage(image, 0, 0, width, height)
      bindTexture(gl, gl.TEXTURE0, videoTexture)
      const resized = textureWidth !== width || textureHeight !== height
      if (resized) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
        textureWidth = width
        textureHeight = height
      }
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source)
      if (resized && gl.getError() !== gl.NO_ERROR)
        throw new Error('无法读取视频帧')
    }

    function smoothSkin(width: number, height: number, [left, top, right, bottom]: SemanticSkin['bounds'], strength: number, display709: boolean) {
      const x = Math.max(0, Math.floor(left * width))
      const y = Math.max(0, Math.floor(top * height))
      const rightEdge = Math.min(width, Math.ceil(right * width))
      const bottomEdge = Math.min(height, Math.ceil(bottom * height))
      if (x >= rightEdge || y >= bottomEdge)
        return

      const longEdge = Math.max(width, height)
      const shortEdge = Math.min(width, height)
      const step = longEdge <= 1920 && shortEdge <= 1080
        ? 2
        : 4 * Math.ceil(Math.max(longEdge / 4096, shortEdge / 2160))
      const radius = Math.min(8, Math.max(2, Math.round(0.015 * shortEdge / step)))
      const gridWidth = Math.ceil(width / step)
      const gridHeight = Math.ceil(height / step)
      const { first, second } = gridTargets(gridWidth, gridHeight)

      /** Two box windows and bilinear reconstruction need this margin around the output. */
      const padding = 2 * radius + 1
      const gridLeft = Math.max(0, Math.floor(x / step) - padding)
      const gridTop = Math.max(0, Math.floor(y / step) - padding)
      const gridRight = Math.min(gridWidth, Math.ceil(rightEdge / step) + padding)
      const gridBottom = Math.min(gridHeight, Math.ceil(bottomEdge / step) + padding)
      gl.viewport(0, 0, gridWidth, gridHeight)
      gl.enable(gl.SCISSOR_TEST)
      gl.scissor(gridLeft, gridTop, gridRight - gridLeft, gridBottom - gridTop)

      gl.bindFramebuffer(gl.FRAMEBUFFER, first.framebuffer)
      gl.useProgram(moments)
      gl.uniform1i(momentsStep, step)
      gl.drawArrays(gl.TRIANGLES, 0, 3)

      gl.bindFramebuffer(gl.FRAMEBUFFER, second.framebuffer)
      bindGridInput(gl, first)
      gl.useProgram(box)
      gl.uniform4i(boxBounds, gridLeft, gridTop, gridRight, gridBottom)
      gl.uniform1i(boxRadius, radius)
      gl.uniform1i(boxAverage, 0)
      gl.drawArrays(gl.TRIANGLES, 0, 3)

      gl.bindFramebuffer(gl.FRAMEBUFFER, first.framebuffer)
      bindGridInput(gl, second)
      gl.useProgram(fit)
      gl.uniform4i(fitBounds, gridLeft, gridTop, gridRight, gridBottom)
      gl.uniform1i(fitRadius, radius)
      gl.drawArrays(gl.TRIANGLES, 0, 3)

      gl.bindFramebuffer(gl.FRAMEBUFFER, second.framebuffer)
      bindGridInput(gl, first)
      gl.useProgram(box)
      gl.drawArrays(gl.TRIANGLES, 0, 3)

      gl.bindFramebuffer(gl.FRAMEBUFFER, first.framebuffer)
      bindGridInput(gl, second)
      gl.uniform1i(boxAverage, 1)
      gl.drawArrays(gl.TRIANGLES, 0, 3)

      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      bindGridInput(gl, first)
      gl.viewport(0, 0, width, height)
      gl.scissor(x, height - bottomEdge, rightEdge - x, bottomEdge - y)
      gl.useProgram(smoothing)
      gl.uniform4i(smoothingBounds, gridLeft, gridTop, gridRight, gridBottom)
      gl.uniform1i(smoothingStep, step)
      gl.uniform1i(smoothingColor, Number(display709))
      gl.uniform1f(smoothingStrength, strength)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.disable(gl.SCISSOR_TEST)
    }

    function compositeGan(width: number, height: number, { roi: [x, y, edge], pixels }: GanCorrection, strength: number, display709: boolean) {
      const resources = gan ??= createGanResources()
      bindTexture(gl, residualUnit, resources.texture)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, ganSize, ganSize, gl.RGB, gl.FLOAT, pixels)
      gl.useProgram(resources.program)
      gl.uniform1i(resources.color, Number(display709))
      gl.uniform1f(resources.strength, strength)
      gl.uniform4f(resources.roi, x / width, y / height, edge / width, edge / height)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      if (gl.getError() !== gl.NO_ERROR)
        throw new Error('无法合成 GAN 磨皮')
    }

    return {
      setSkin(skin?: SemanticSkin) {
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
          maskWidth = mask.width
          maskHeight = mask.height
        }
      },
      draw(video: HTMLVideoElement, strengths: BeautyStrengths, { image, matchMacVideoOverlay, skinGain, ganCorrection }: PresentedBeautyFrame) {
        const width = video.videoWidth
        const height = video.videoHeight
        if (Math.max(width, height) > maxTextureSize)
          throw new Error('视频帧超出 WebGL2 纹理限制')
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width
          canvas.height = height
        }
        const colorSpace = matchMacVideoOverlay && typeof VideoFrame !== 'undefined' && image instanceof VideoFrame
          && (image.format === 'NV12' || image.format === null)
          ? image.colorSpace
          : undefined
        const display709 = colorSpace?.transfer === 'bt709' && colorSpace.primaries === 'bt709'
        uploadVideoFrame(image, width, height)
        gl.viewport(0, 0, width, height)

        const strength = strengths.smoothing * skinGain
        if (bounds && strength > 0 && ganCorrection) {
          compositeGan(width, height, ganCorrection, strength, display709)
        }
        else {
          gl.useProgram(presentation)
          gl.uniform1i(presentationColor, Number(display709))
          gl.drawArrays(gl.TRIANGLES, 0, 3)
          if (bounds && strength > 0)
            smoothSkin(width, height, bounds, strength, display709)
        }

        return { x: 0, y: 0, width, height }
      },
      dispose() {
        releaseGridTargets()
        gl.deleteTexture(videoTexture)
        gl.deleteTexture(maskTexture)
        gl.deleteProgram(presentation)
        gl.deleteProgram(moments)
        gl.deleteProgram(box)
        gl.deleteProgram(fit)
        gl.deleteProgram(smoothing)
        if (gan) {
          gl.deleteTexture(gan.texture)
          gl.deleteProgram(gan.program)
        }
        gl.getExtension('WEBGL_lose_context')?.loseContext()
      },
    }
  }
  catch (error) {
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    throw error
  }
}
