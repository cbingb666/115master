import type ASS from 'assjs'
import { MP4 } from 'xgplayer-mp4/es/mp4/index.js'
import { array, boolean, literal, NEVER, number, object, string, union, unknown, ZodIssueCode } from 'zod'

export function ass(...args: ConstructorParameters<typeof ASS>) {
  // eslint-disable-next-line ts/no-require-imports -- 等到首次渲染字幕时再初始化 ASS 的 DOM 和 CSS。
  const { default: Renderer } = require('assjs') as typeof import('assjs')
  return new Renderer(...args)
}
export const mp4 = { MP4 }

export const zod = {
  z: { array, boolean, literal, NEVER, number, object, string, union, unknown, ZodIssueCode },
}
