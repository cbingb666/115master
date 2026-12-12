import type { Plugin } from 'vite'
import { optimize } from '@tailwindcss/node'
import tailwind from '@tailwindcss/vite'

export function tailwindcss(): Plugin[] {
  return [
    ...tailwind(),
    {
      name: '115master:dev-pseudo-elements',
      apply: 'serve',
      enforce: 'pre',
      // Chromium 125 无法匹配伪元素内嵌套的 @supports 和 @media。
      // 在 Tailwind 生成样式后复用其生产优化器展开嵌套，保留开发时的可读格式。
      transform: {
        filter: { id: /\.css(?:\?|$)/, code: /::/ },
        handler(css, id) {
          if (!css.includes('@supports') && !css.includes('@media'))
            return
          return optimize(css, { file: id, minify: false })
        },
      },
    },
  ]
}
