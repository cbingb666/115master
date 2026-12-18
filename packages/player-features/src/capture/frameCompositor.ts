import type { SubtitleAppearance } from '../preferences/subtitleAppearance.js'
import type { CaptureTransformState } from './types.js'
import {
  DEFAULT_SUBTITLE_APPEARANCE,
  subtitleBackgroundColor,
  subtitleBackgroundEnabled,
  subtitleOutlineEnabled,
  subtitleOutlineStyle,
} from '../preferences/subtitleAppearance.js'

const BLANK_PROBE_SIZE = 8
const SUBTITLE_FONT_FAMILY = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, -apple-system, sans-serif'

export function isSecurityError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === 'SecurityError')
    return true
  if (error instanceof Error && /tainted|cross-origin|security/i.test(error.message))
    return true
  return false
}

export function computeOutputDimensions(
  sourceWidth: number,
  sourceHeight: number,
  rotate: number,
  maxWidth?: number,
): { width: number, height: number, drawWidth: number, drawHeight: number } {
  const safeWidth = Math.max(2, Math.round(sourceWidth))
  const safeHeight = Math.max(2, Math.round(sourceHeight))
  const sideways = Math.abs(rotate) % 180 === 90
  const baseWidth = sideways ? safeHeight : safeWidth
  const baseHeight = sideways ? safeWidth : safeHeight

  if (!maxWidth || baseWidth <= maxWidth) {
    return {
      width: baseWidth,
      height: baseHeight,
      drawWidth: safeWidth,
      drawHeight: safeHeight,
    }
  }

  const scale = maxWidth / baseWidth
  const toEven = (value: number) => Math.max(2, Math.round(value / 2) * 2)
  const width = toEven(baseWidth * scale)
  const height = toEven(baseHeight * scale)
  return {
    width,
    height,
    drawWidth: sideways ? height : width,
    drawHeight: sideways ? width : height,
  }
}

export function isCanvasTransparentBlank(source: HTMLCanvasElement): boolean {
  if (typeof document === 'undefined')
    return false
  try {
    const probe = document.createElement('canvas')
    probe.width = BLANK_PROBE_SIZE
    probe.height = BLANK_PROBE_SIZE
    const ctx = probe.getContext('2d', { willReadFrequently: true })
    if (!ctx)
      return false
    ctx.clearRect(0, 0, BLANK_PROBE_SIZE, BLANK_PROBE_SIZE)
    ctx.drawImage(source, 0, 0, BLANK_PROBE_SIZE, BLANK_PROBE_SIZE)
    const { data } = ctx.getImageData(0, 0, BLANK_PROBE_SIZE, BLANK_PROBE_SIZE)
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] !== 0)
        return false
    }
    return true
  }
  catch (error) {
    if (isSecurityError(error))
      throw error
    return false
  }
}

function wrapSubtitleLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxLineWidth: number,
): string[] {
  const lines: string[] = []
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed)
      continue
    if (ctx.measureText(trimmed).width <= maxLineWidth) {
      lines.push(trimmed)
      continue
    }
    let current = ''
    for (const char of Array.from(trimmed)) {
      const candidate = current + char
      if (current && ctx.measureText(candidate).width > maxLineWidth) {
        lines.push(current.trimEnd())
        current = char.trimStart()
      }
      else {
        current = candidate
      }
    }
    if (current)
      lines.push(current)
  }
  return lines
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2)
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + width, y, x + width, y + height, r)
  ctx.arcTo(x + width, y + height, x, y + height, r)
  ctx.arcTo(x, y + height, x, y, r)
  ctx.arcTo(x, y, x + width, y, r)
  ctx.closePath()
}

export function drawSubtitleOverlay(
  ctx: CanvasRenderingContext2D,
  text: string,
  canvasWidth: number,
  canvasHeight: number,
  appearance: SubtitleAppearance = DEFAULT_SUBTITLE_APPEARANCE,
): void {
  const trimmed = text.trim()
  if (!trimmed)
    return

  const minFontSize = Math.max(7, Math.min(12, Math.round(canvasHeight * 0.08)))
  const fontSize = Math.max(minFontSize, Math.round(canvasHeight * 0.044 * (appearance.size || 100) / 100))
  const lineHeight = Math.round(fontSize * 1.35)
  const maxTextWidth = Math.max(80, canvasWidth * 0.84)

  ctx.save()
  ctx.font = `500 ${fontSize}px ${SUBTITLE_FONT_FAMILY}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.miterLimit = 2

  const lines = wrapSubtitleLines(ctx, trimmed, maxTextWidth)
  if (!lines.length) {
    ctx.restore()
    return
  }

  const maxMeasured = Math.max(...lines.map(line => ctx.measureText(line).width))
  const padX = Math.round(fontSize * 0.35)
  const padY = Math.round(fontSize * 0.14)
  const blockHeight = lines.length * lineHeight + padY * 2
  const scaledBottom = Math.round((appearance.position ?? DEFAULT_SUBTITLE_APPEARANCE.position) * (canvasHeight / 720))
  const bottomMargin = Math.max(12, Math.min(canvasHeight - blockHeight - 12, scaledBottom))
  const blockTop = canvasHeight - bottomMargin - blockHeight
  const centerX = canvasWidth / 2

  if (subtitleBackgroundEnabled(appearance)) {
    const bgWidth = Math.min(canvasWidth - 16, maxMeasured + padX * 2)
    ctx.fillStyle = subtitleBackgroundColor(appearance.backgroundTransparency, appearance.backgroundColor)
    drawRoundedRect(ctx, centerX - bgWidth / 2, blockTop, bgWidth, blockHeight, Math.round(fontSize * 0.25))
    ctx.fill()
  }

  const outlineOn = subtitleOutlineEnabled(appearance)
  const outlineStyle = subtitleOutlineStyle(appearance)
  const fillColor = appearance.textColor ?? DEFAULT_SUBTITLE_APPEARANCE.textColor

  lines.forEach((line, index) => {
    const y = blockTop + padY + lineHeight * (index + 0.5)
    ctx.save()
    if (outlineOn) {
      if (outlineStyle === 'soft') {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.94)'
        ctx.shadowBlur = Math.max(2, fontSize * 0.12)
        ctx.shadowOffsetX = 0
        ctx.shadowOffsetY = Math.max(1, fontSize * 0.04)
      }
      else if (outlineStyle === 'raised') {
        ctx.shadowColor = '#000000'
        ctx.shadowBlur = 0
        ctx.shadowOffsetX = Math.max(1, fontSize * 0.06)
        ctx.shadowOffsetY = Math.max(1, fontSize * 0.06)
        ctx.strokeStyle = '#000000'
        ctx.lineWidth = Math.max(2, fontSize * 0.14)
        ctx.strokeText(line, centerX, y)
      }
      else {
        ctx.strokeStyle = '#000000'
        ctx.lineWidth = Math.max(2, fontSize * (outlineStyle === 'comic' ? 0.22 : 0.18))
        ctx.strokeText(line, centerX, y)
      }
    }
    ctx.fillStyle = fillColor
    ctx.fillText(line, centerX, y)
    ctx.restore()
  })

  ctx.restore()
}

export interface CompositeFrameOptions {
  readonly source: CanvasImageSource
  readonly sourceWidth: number
  readonly sourceHeight: number
  readonly transform: CaptureTransformState
  readonly maxWidth?: number
  readonly subtitle?: {
    readonly text: string
    readonly appearance: SubtitleAppearance
  }
  readonly targetCanvas?: HTMLCanvasElement
  readonly willReadFrequently?: boolean
}

export function renderCompositeFrame(options: CompositeFrameOptions): {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  width: number
  height: number
} {
  const { width, height, drawWidth, drawHeight } = computeOutputDimensions(
    options.sourceWidth,
    options.sourceHeight,
    options.transform.rotate,
    options.maxWidth,
  )

  const canvas = options.targetCanvas ?? document.createElement('canvas')
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }

  const ctx = canvas.getContext('2d', {
    colorSpace: 'srgb',
    willReadFrequently: options.willReadFrequently ?? false,
  })
  if (!ctx)
    throw new Error('无法初始化 2D 绘图上下文')

  ctx.save()
  ctx.clearRect(0, 0, width, height)
  ctx.translate(width / 2, height / 2)
  if (options.transform.rotate !== 0)
    ctx.rotate((options.transform.rotate * Math.PI) / 180)
  if (options.transform.flipX || options.transform.flipY)
    ctx.scale(options.transform.flipX ? -1 : 1, options.transform.flipY ? -1 : 1)
  ctx.drawImage(options.source, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight)
  ctx.restore()

  if (options.subtitle?.text)
    drawSubtitleOverlay(ctx, options.subtitle.text, width, height, options.subtitle.appearance)

  return { canvas, ctx, width, height }
}

export async function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (blob)
          resolve(blob)
        else
          reject(new Error('生成 PNG 图片失败'))
      }, 'image/png')
    }
    catch (error) {
      reject(error)
    }
  })
}
