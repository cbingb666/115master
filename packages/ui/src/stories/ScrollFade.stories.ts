import { Button, DrawerHeader, DrawerTitle, PanelFooter, PanelScrollArea, vScrollFade } from '@115master/ui'
import { expect, waitFor } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../.storybook/preview'

const meta = preview.meta({
  title: 'Foundations/Scroll Fade',
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        component: '在原生纵向滚动容器上使用 v-scroll-fade。普通列表使用标准淡出，空间紧凑的弹出层使用 compact，带大幅缩略图的列表使用 media。播放列表通过 PanelScrollArea 的 header 插槽固定头部，内容滚过半透明边缘。Dialog 设置 immersive=translucent 时使用相同材质。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const ScrollEdges = meta.story({
  name: '滚动边缘',
  render: () => ({
    components: { Button },
    directives: { scrollFade: vScrollFade },
    setup: () => ({
      enabled: ref(true),
      expanded: ref(false),
      longList: ref(true),
    }),
    template: `
      <main class="grid max-w-3xl gap-4 p-4 sm:grid-cols-2">
        <article class="ui-surface-panel rounded-xl p-4">
          <h2 class="mb-2 text-sm font-medium">标准</h2>
          <div
            v-scroll-fade="enabled"
            role="region"
            aria-label="标准列表"
            tabindex="0"
            class="overflow-y-auto overscroll-y-contain"
            :class="expanded ? 'h-96' : 'h-40'"
          >
            <ol :key="longList" class="divide-y divide-base-content/10">
              <li v-for="index in (longList ? 10 : 2)" :key="index" class="flex h-8 items-center px-2 text-sm">
                文件 {{ index }}
              </li>
            </ol>
          </div>
          <div class="mt-4 flex flex-wrap gap-2">
            <Button size="sm" variant="soft" @click="expanded = !expanded">调整视口</Button>
            <Button size="sm" variant="soft" @click="longList = !longList">替换列表</Button>
            <Button size="sm" variant="soft" @click="enabled = !enabled">切换淡出</Button>
          </div>
        </article>

        <article class="ui-surface-floating self-start rounded-xl p-4">
          <h2 class="mb-2 text-sm font-medium">紧凑</h2>
          <div v-scroll-fade="'compact'" role="region" aria-label="紧凑列表" tabindex="0" class="h-40 overflow-y-auto overscroll-y-contain">
            <ol class="divide-y divide-base-content/10">
              <li v-for="index in 10" :key="index" class="flex h-8 items-center px-2 text-sm">
                标签 {{ index }}
              </li>
            </ol>
          </div>
        </article>
      </main>
    `,
  }),
  play: async ({ canvas, userEvent }) => {
    const viewport = canvas.getByRole('region', { name: '标准列表' })
    const compact = canvas.getByRole('region', { name: '紧凑列表' })
    const resize = canvas.getByRole('button', { name: '调整视口' })
    const replace = canvas.getByRole('button', { name: '替换列表' })
    const toggle = canvas.getByRole('button', { name: '切换淡出' })

    async function expectEdges(start: string, end: string) {
      await waitFor(() => {
        expect(viewport.style.getPropertyValue('--ui-scroll-fade-start')).toBe(start)
        expect(viewport.style.getPropertyValue('--ui-scroll-fade-end')).toBe(end)
      })
    }

    await expectEdges('0', '1')
    expect(viewport).toHaveAttribute('data-ui-scroll-fade', 'standard')
    expect(compact).toHaveAttribute('data-ui-scroll-fade', 'compact')
    expect(getComputedStyle(viewport).maskImage).toContain('linear-gradient')
    expect(getComputedStyle(compact).scrollPaddingTop).toContain('16px')

    viewport.scrollTop = 13
    await expectEdges('0.5', '1')
    viewport.scrollTop = viewport.scrollHeight
    await expectEdges('1', '0')

    await userEvent.click(resize)
    await waitFor(() => expect(getComputedStyle(viewport).maskImage).toBe('none'))
    await userEvent.click(resize)
    await expectEdges('0', '1')

    await userEvent.click(replace)
    await waitFor(() => expect(getComputedStyle(viewport).maskImage).toBe('none'))
    await userEvent.click(replace)
    await expectEdges('0', '1')

    await userEvent.click(toggle)
    await waitFor(() => expect(getComputedStyle(viewport).maskImage).toBe('none'))
    await userEvent.click(toggle)
    await expectEdges('0', '1')
  },
})

function renderMediaPanel(translucent: boolean) {
  return {
    components: { Button, DrawerHeader, DrawerTitle, PanelFooter, PanelScrollArea },
    setup: () => ({ longList: ref(true), translucent }),
    template: `
      <section class="ui-surface-panel my-4 flex h-96 max-w-sm flex-col rounded-xl" aria-label="媒体面板示例">
        <DrawerHeader v-if="!translucent">
          <DrawerTitle>播放列表</DrawerTitle>
        </DrawerHeader>
        <PanelScrollArea :edge-fade="translucent ? undefined : 'media'" role="region" aria-label="播放列表内容" tabindex="0" class="flex-1">
          <template v-if="translucent" #header>
            <DrawerHeader>
              <DrawerTitle>播放列表</DrawerTitle>
            </DrawerHeader>
          </template>
          <ol class="grid gap-4">
            <li v-for="index in (longList ? 8 : 1)" :key="index" class="flex items-center gap-3 text-sm">
              <div aria-hidden="true" class="aspect-video w-32 shrink-0 rounded-lg bg-gradient-to-br"
                :class="index % 2 ? 'from-sky-200 to-indigo-800' : 'from-orange-200 to-red-800'"
              ></div>
              <span>样片 {{ index }}.mp4</span>
            </li>
          </ol>
        </PanelScrollArea>
        <PanelFooter align="center">
          <Button size="sm" variant="soft" @click="longList = !longList">{{ longList ? '只显示一项' : '显示全部' }}</Button>
        </PanelFooter>
      </section>
    `,
  }
}

export const MediaPanel = meta.story({
  name: '带缩略图的列表',
  render: () => renderMediaPanel(false),
  play: async ({ canvas, userEvent }) => {
    const viewport = canvas.getByRole('region', { name: '播放列表内容' })
    const style = getComputedStyle(viewport)
    await waitFor(() => expect(viewport).toHaveAttribute('data-ui-scroll-fade', 'media'))
    expect(style.scrollPaddingBlockStart).toContain('52px')
    expect(style.paddingBlockStart).toBe('12px')
    expect(style.paddingBlockEnd).toBe(style.paddingBlockStart)
    expect(viewport.style.getPropertyValue('--ui-scroll-fade-start')).toBe('0')

    viewport.scrollTop = 13
    await waitFor(() => expect(viewport.style.getPropertyValue('--ui-scroll-fade-start')).toBe('0.15625'))

    viewport.scrollTop = viewport.scrollHeight
    await waitFor(() => expect(viewport.style.getPropertyValue('--ui-scroll-fade-end')).toBe('0'))

    await userEvent.click(canvas.getByRole('button', { name: '只显示一项' }))
    await waitFor(() => expect(viewport).not.toHaveAttribute('data-ui-scroll-fade'))
    expect(style.maskImage).toBe('none')
  },
})

export const TranslucentPanel = meta.story({
  name: '半透明播放列表',
  render: () => renderMediaPanel(true),
  play: async ({ canvas }) => {
    const viewport = canvas.getByRole('region', { name: '播放列表内容' })
    const heading = canvas.getByRole('heading', { name: '播放列表' })
    const lastRow = canvas.getByText('样片 8.mp4').closest('li')

    if (!lastRow)
      throw new Error('媒体面板缺少末项')

    const headingTop = heading.getBoundingClientRect().top
    await waitFor(() => {
      viewport.scrollTop = viewport.scrollHeight
      expect(viewport.scrollTop).toBeGreaterThan(0)
      expect(heading.getBoundingClientRect().top).toBeCloseTo(headingTop, 0)
      const row = lastRow.getBoundingClientRect()
      const bottom = viewport.getBoundingClientRect().bottom
      const inset = Number.parseFloat(getComputedStyle(viewport).scrollPaddingBlockEnd)
      expect(row.top).toBeGreaterThanOrEqual(heading.getBoundingClientRect().bottom)
      expect(row.bottom).toBeLessThanOrEqual(bottom - inset + 1)
    })
  },
})
