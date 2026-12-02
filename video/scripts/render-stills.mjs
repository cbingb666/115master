/**
 * 渲染 6 张代表性实拍高光帧（覆盖 8 项全部修改点），并合成 3×2 分镜总览画板。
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
  { name: '01-act1-brand-intro', frame: 16, label: 'Act 1 (0.5s) 115网盘还能这么用？片头' },
  { name: '02-act2-space-hero', frame: 152, label: 'Act 2 (5.1s) 英雄镜头 #1 真实三封面 4K 电影库' },
  { name: '03-act3-xplayer-color', frame: 345, label: 'Act 3 (11.5s) 真实人像画面调节 + 美白/磨皮' },
  { name: '04-act3-xplayer-sub', frame: 445, label: 'Act 3 (14.8s) 纯净单语中文字幕同步高亮' },
  { name: '05-act4-gallery-hero', frame: 548, label: 'Act 4 (18.3s) 重点功能 · 真实原图画廊与缩略图条' },
  { name: '06-act5-mcp-hero', frame: 705, label: 'Act 5 (23.5s) 准确文案 MCP 工具链' },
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
