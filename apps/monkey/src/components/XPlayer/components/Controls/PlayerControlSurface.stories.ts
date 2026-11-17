import { Button } from '@115master/ui'
import { expect, userEvent, within } from 'storybook/test'
import { ref } from 'vue'
import { I, Icon } from '@/icons'
import preview from '../../../../../.storybook/preview'
import PlayIcon from '../PlayIcon'
import PlayerControlSurface from './PlayerControlSurface'

const meta = preview.meta({
  title: 'UI/XPlayer/PlayerControlSurface',
  component: PlayerControlSurface,
  parameters: {
    docs: {
      description: {
        component:
          '播放器浮动控制组：外层统一承载不透明主题表面，内部按钮铺满对应的控制区域，悬停与按下使用轻量底色反馈，并跟随页面主题切换明暗表面。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const PlayerControls = meta.story({
  name: '播放器控制栏',
  render: () => ({
    components: { Button, Icon, PlayIcon, PlayerControlSurface },
    setup: () => ({ I, action: ref('未操作') }),
    template: `
      <div class="flex min-h-72 items-end gap-4 rounded-3xl bg-neutral p-8">
        <PlayerControlSurface data-app-player-surface="episodes">
          <Button variant="ghost" shape="circle" disabled aria-label="上一集" @click="action = '上一集'">
            <Icon :name="I.PREV" class="size-7" />
          </Button>
          <Button variant="ghost" shape="circle" aria-label="暂停" @click="action = '暂停'">
            <PlayIcon :paused="false" class="size-7" />
          </Button>
          <Button variant="ghost" shape="circle" aria-label="下一集" @click="action = '下一集'">
            <Icon :name="I.NEXT" class="size-7" />
          </Button>
        </PlayerControlSurface>
        <PlayerControlSurface data-app-player-surface="volume">
          <Button data-app-player-control="volume" variant="ghost" shape="circle" aria-label="音量">
            <Icon :name="I.VOLUME_UP" class="size-7" />
          </Button>
          <input aria-label="音量" type="range" class="range app-range-2xs range-primary mx-2 w-24" value="60">
        </PlayerControlSurface>
        <PlayerControlSurface data-app-player-surface="audio-track">
          <Button variant="ghost" shape="circle" disabled aria-label="音轨">
            <Icon :name="I.AUDIO_TRACK" class="size-7" />
          </Button>
        </PlayerControlSurface>
        <PlayerControlSurface data-app-player-surface="playlist">
          <Button variant="ghost" shape="circle" aria-label="播放列表" @click="action = '播放列表'">
            <Icon :name="I.PLAYLIST" class="size-7" />
          </Button>
        </PlayerControlSurface>
        <PlayerControlSurface data-app-player-surface="quality">
          <Button variant="ghost" size="sm" class="rounded-full text-base font-semibold no-underline hover:no-underline!" @click="action = '画质'">画质</Button>
        </PlayerControlSurface>
        <output class="text-neutral-content" aria-label="最近操作">{{ action }}</output>
      </div>
    `,
  }),
})

PlayerControls.test('adapts media control material to the active theme', async ({ canvasElement }) => {
  const surface = canvasElement.querySelector<HTMLElement>('[data-app-player-surface="volume"]')
  const button = canvasElement.querySelector<HTMLButtonElement>('[data-app-player-control="volume"]')
  const theme = surface?.closest<HTMLElement>('[data-theme]')

  if (!surface || !button || !theme)
    throw new Error('Player control surface fixture did not render')

  const surfaceStyle = getComputedStyle(surface)
  const buttonStyle = getComputedStyle(button)
  const sample = document.createElement('canvas')
  const context = sample.getContext('2d')

  if (!context)
    throw new Error('Canvas color sampling is unavailable')

  sample.width = 1
  sample.height = 1
  context.fillStyle = surfaceStyle.backgroundColor
  context.fillRect(0, 0, 1, 1)
  const [red, green, blue] = context.getImageData(0, 0, 1, 1).data
  const lightness = (red + green + blue) / 3

  await expect(surfaceStyle.color).toBe(getComputedStyle(theme).color)
  await expect(buttonStyle.color).toBe(surfaceStyle.color)
  if (theme.dataset.theme === 'light') {
    await expect(lightness).toBeGreaterThan(192)
    return
  }
  await expect(lightness).toBeLessThan(128)
})

PlayerControls.test('activates controls at the inner capsule edges', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const output = canvas.getByRole('status', { name: '最近操作' })
  const surface = canvasElement.querySelector<HTMLElement>('[data-app-player-surface="playlist"]')!
  const bounds = surface.getBoundingClientRect()
  const button = canvas.getByRole('button', { name: '播放列表' })

  for (const [x, y] of [
    [bounds.left + 2, bounds.top + bounds.height / 2],
    [bounds.right - 2, bounds.top + bounds.height / 2],
    [bounds.left + bounds.width / 2, bounds.top + 2],
    [bounds.left + bounds.width / 2, bounds.bottom - 2],
  ]) {
    const target = document.elementFromPoint(x, y)!
    await expect(button.contains(target)).toBe(true)
    await userEvent.click(target)
    await expect(output).toHaveTextContent('播放列表')
  }

  const quality = canvasElement.querySelector<HTMLElement>('[data-app-player-surface="quality"]')!.getBoundingClientRect()
  const target = document.elementFromPoint(quality.left + quality.width / 2, quality.top + 2)!
  await expect(canvas.getByRole('button', { name: '画质' }).contains(target)).toBe(true)
  await userEvent.click(target)
  await expect(output).toHaveTextContent('画质')

  const group = canvasElement.querySelector<HTMLElement>('[data-app-player-surface="episodes"]')!.getBoundingClientRect()
  await userEvent.click(document.elementFromPoint(group.right - 2, group.top + group.height / 2)!)
  await expect(output).toHaveTextContent('下一集')
  await userEvent.click(document.elementFromPoint(group.left + 2, group.top + group.height / 2)!)
  await expect(output).toHaveTextContent('下一集')
  await userEvent.click(canvas.getByRole('button', { name: '暂停' }))
  await expect(output).toHaveTextContent('暂停')
})

export const SmallActions = meta.story({
  name: '小号文件操作胶囊',
  render: () => ({
    components: { Button, Icon, PlayerControlSurface },
    setup: () => ({ I, action: ref('未操作') }),
    template: `
      <div class="flex min-h-48 items-center justify-end gap-4 rounded-3xl bg-neutral p-8">
        <PlayerControlSurface size="sm">
          <Button variant="ghost" shape="circle" size="sm" aria-label="磁力下载" @click="action = '磁力下载'">
            <Icon :name="I.ADD_LINK" size="sm" />
          </Button>
          <Button variant="ghost" shape="circle" size="sm" aria-label="打开离线任务" @click="action = '离线任务'">
            <Icon :name="I.LINK" size="sm" />
          </Button>
          <Button variant="ghost" shape="circle" size="sm" aria-label="打开上传任务" @click="action = '上传任务'">
            <Icon :name="I.FILE_UPLOAD" size="sm" />
          </Button>
        </PlayerControlSurface>
        <output class="text-neutral-content" aria-label="最近操作">{{ action }}</output>
      </div>
    `,
  }),
})

SmallActions.test('三个小号按钮共享一层胶囊且保持独立操作', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const surfaces = canvasElement.querySelectorAll<HTMLElement>('.x-player-control-surface')
  await expect(surfaces).toHaveLength(1)
  const surface = surfaces[0]!
  const buttons = within(surface).getAllByRole('button')
  await expect(buttons).toHaveLength(3)
  for (const button of buttons) {
    const bounds = button.getBoundingClientRect()
    await expect(bounds.width).toBe(32)
    await expect(bounds.height).toBe(32)
  }
  const bounds = surface.getBoundingClientRect()
  await expect(bounds.width).toBeLessThanOrEqual(100)
  await expect(bounds.height).toBeLessThanOrEqual(36)
  for (const [label, action] of [['磁力下载', '磁力下载'], ['打开离线任务', '离线任务'], ['打开上传任务', '上传任务']] as const) {
    await userEvent.click(canvas.getByRole('button', { name: label }))
    await expect(canvas.getByRole('status', { name: '最近操作' })).toHaveTextContent(action)
  }
})
