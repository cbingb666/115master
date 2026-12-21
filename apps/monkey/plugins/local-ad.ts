import type { Plugin } from 'vite'
import { readFileSync } from 'node:fs'
import process from 'node:process'

/** 仅显式本机实验模式内联，不提供运行时下载入口。 */
export function localAd(mock = false): Plugin {
  return {
    name: 'local-ad-experiment',
    config(_, { command, mode }) {
      const enabled = mode === 'ad-local' && !process.env.CI && (mock || command === 'build')
      let forest = null
      if (enabled && process.env.AD_FOREST) {
        try {
          forest = JSON.parse(readFileSync(process.env.AD_FOREST, 'utf8'))
        }
        catch {
          throw new Error('本机广告模型无法读取')
        }
      }
      return {
        define: { __LOCAL_AD_FOREST__: JSON.stringify(forest) },
        ...(enabled && mock ? { server: { host: '127.0.0.1', cors: false } } : {}),
      }
    },
  }
}
