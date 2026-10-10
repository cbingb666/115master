import { Button } from '@115master/ui'
import { expect, userEvent, within } from 'storybook/test'
import { ref } from 'vue'
import { controlStyles } from '@/components/XPlayer/styles/common'
import { I, Icon } from '@/icons'
import preview from '../../../../../.storybook/preview'
import PlayerControlSurface from './PlayerControlSurface'

const meta = preview.meta({
  title: 'UI/XPlayer/PlayerControlSurface',
  component: PlayerControlSurface,
  parameters: {
    docs: {
      description: {
        component:
          '播放器浮动控制组：Panel Glass 只由外层容器承载，内部按钮铺满对应的控制区域，悬停与按下使用轻量底色反馈，并跟随页面主题切换明暗表面。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const PlayerControls = meta.story({
  name: '播放器控制栏',
  render: () => ({
    components: { Button, Icon, PlayerControlSurface },
    setup: () => ({ I, controlStyles, action: ref('未操作') }),
    template: `
      <div class="flex min-h-72 items-end gap-4 rounded-3xl bg-neutral p-8">
        <PlayerControlSurface data-app-player-surface="episodes">
          <Button variant="ghost" shape="circle" disabled aria-label="上一集" @click="action = '上一集'">
            <Icon :name="I.PREV" :class="controlStyles.btn.icon" />
          </Button>
          <Button variant="ghost" shape="circle" aria-label="暂停" @click="action = '暂停'">
            <Icon :name="I.PAUSE" :class="controlStyles.btn.icon" />
          </Button>
          <Button variant="ghost" shape="circle" aria-label="下一集" @click="action = '下一集'">
            <Icon :name="I.NEXT" :class="controlStyles.btn.icon" />
          </Button>
        </PlayerControlSurface>
        <PlayerControlSurface data-app-player-surface="volume">
          <Button data-app-player-control="volume" variant="ghost" shape="circle" aria-label="音量">
            <Icon :name="I.VOLUME_UP" :class="controlStyles.btn.icon" />
          </Button>
          <input aria-label="音量" type="range" class="range app-range-2xs range-primary mx-2 w-24" value="60">
        </PlayerControlSurface>
        <PlayerControlSurface data-app-player-surface="audio-track">
          <Button variant="ghost" shape="circle" disabled aria-label="音频轨道">
            <Icon :name="I.AUDIO_TRACK" :class="controlStyles.btn.icon" />
          </Button>
        </PlayerControlSurface>
        <PlayerControlSurface data-app-player-surface="playlist">
          <Button variant="ghost" shape="circle" aria-label="播放列表" @click="action = '播放列表'">
            <Icon :name="I.PLAYLIST" :class="controlStyles.btn.icon" />
          </Button>
        </PlayerControlSurface>
        <PlayerControlSurface data-app-player-surface="quality">
          <Button variant="ghost" size="sm" :class="controlStyles.btnText.root" @click="action = '画质'">画质</Button>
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
  const icon = button.querySelector('svg')!.getBoundingClientRect()
  const area = button.getBoundingClientRect()
  await expect(icon.left - area.left).toBeGreaterThanOrEqual(8)
  await expect(area.right - icon.right).toBeGreaterThanOrEqual(8)
  await expect(icon.top - area.top).toBeGreaterThanOrEqual(8)
  await expect(area.bottom - icon.bottom).toBeGreaterThanOrEqual(8)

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
