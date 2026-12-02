/**
 * 渲染 6 张静帧和 3×2 分镜总览。
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'

const publicStillsDir = resolve(process.cwd(), 'public/stills')
const outStillsDir = resolve(process.cwd(), 'out/stills')
mkdirSync(publicStillsDir, { recursive: true })
mkdirSync(outStillsDir, { recursive: true })

const keyframes = [
  { name: '01-ch1-theme-split', frame: 75, label: '浅色与深色主题' },
  { name: '02-ch1-morph-drag', frame: 156, label: '文件拖拽' },
  { name: '03-ch2-beauty-split', frame: 369, label: '调色与美颜' },
  { name: '04-ch3-gallery-filmstrip', frame: 522, label: '画廊缩略图' },
  { name: '05-ch4-mcp-live', frame: 822, label: 'MCP 操作' },
  { name: '06-ch4-bento-grid', frame: 891, label: 'Space、XPlayer、画廊和文件拖拽' },
]

for (const kf of keyframes) {
  const pubOut = resolve(publicStillsDir, `${kf.name}.png`)
  const distOut = resolve(outStillsDir, `${kf.name}.png`)
  console.log(`Rendering ${kf.label} (frame ${kf.frame})...`)
  execFileSync(
    'pnpm',
    ['exec', 'remotion', 'still', 'src/index.ts', 'MasterPromo30s', pubOut, `--frame=${kf.frame}`],
    { stdio: 'inherit' },
  )
  copyFileSync(pubOut, distOut)
}

console.log('Rendering 3x2 annotated storyboard grid...')
const gridOut = resolve(process.cwd(), 'out/storyboard-grid.png')
execFileSync(
  'pnpm',
  ['exec', 'remotion', 'still', 'src/index.ts', 'StoryboardGrid', gridOut, '--frame=0'],
  { stdio: 'inherit' },
)
console.log(`All final stills & grid saved -> ${gridOut}`)
