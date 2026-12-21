import type ASS from 'assjs'
import { MP4 } from 'xgplayer-mp4/es/mp4/index.js'
import * as zodModule from 'zod'

export function ass(...args: ConstructorParameters<typeof ASS>) {
  // oxlint-disable-next-line typescript/no-require-imports -- 等到首次渲染字幕时再初始化 ASS 的 DOM 和 CSS。
  const { default: Renderer } = require('assjs') as typeof import('assjs')
  return new Renderer(...args)
}
export const mp4 = { MP4 }

export const zod: typeof import('zod') = { ...zodModule }
