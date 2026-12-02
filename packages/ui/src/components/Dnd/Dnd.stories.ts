import type { CDPSession } from '@vitest/browser-playwright'
import { DndMonitor, DndRoot, DndSource, DndTarget } from '@115master/ui'
import { expect, waitFor, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../.storybook/preview'

const meta = preview.meta({
  title: 'UI/Dnd',
  component: DndRoot,
  parameters: {
    docs: {
      description: {
        component: '纯 Pointer Events 拖拽模块：Headless Source/Target 保持调用方 DOM，自带激活阈值、跟随层、命中反馈、自动滚动、click 抑制和会话监控；调用方仍拥有 payload 与领域规则。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Accepted = meta.story({
  name: '成功投放',
  render: () => ({
    components: { DndMonitor, DndRoot, DndSource, DndTarget },
    setup: () => {
      const result = ref('等待投放')
      const payload = () => ({ label: '季度报告' })
      const drop = (value: unknown) => result.value = `已接收 ${(value as { label: string }).label}`
      return { drop, payload, result }
    },
    template: `
      <DndRoot>
        <main class="p-6">
          <div class="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <DndSource :payload="payload">
              <template #default="{ sourceProps }">
                <div
                  v-bind="sourceProps"
                  class="card card-sm card-border bg-base-100 cursor-grab select-none"
                >
                  <div class="card-body">
                    <h3 class="card-title text-base">季度报告</h3>
                    <p class="text-base-content/70 text-sm">按住并拖到右侧目标</p>
                  </div>
                </div>
              </template>
              <template #ghost="{ payload: value }">
                <div class="card card-sm bg-base-100 border-base-content/10 w-40 border shadow-lg">
                  <div class="card-body font-medium">{{ value.label }}</div>
                </div>
              </template>
            </DndSource>

            <DndTarget @drop="drop">
              <template #default="{ targetProps, hovering }">
                <div
                  v-bind="targetProps"
                  :data-hovering="hovering"
                  class="card card-sm card-dash border-base-content/25 data-[hovering=true]:border-primary data-[hovering=true]:bg-primary/10 min-h-28 transition-colors ease-[var(--ui-ease-standard)]"
                >
                  <div class="card-body items-center justify-center text-center">
                    <span class="font-medium">可接收目标</span>
                    <span class="badge badge-soft badge-sm">{{ result }}</span>
                  </div>
                </div>
              </template>
            </DndTarget>
          </div>

          <DndMonitor>
            <template #default="{ active }">
              <p class="text-base-content/70 mt-4 text-xs">会话：{{ active ? '拖拽中' : '空闲' }}</p>
            </template>
          </DndMonitor>
        </main>
      </DndRoot>
    `,
  }),
})

export const Rejected = meta.story({
  name: '拒绝投放',
  parameters: {
    docs: {
      description: {
        story: '目标的 accept 始终返回 false；拖入时不会高亮，释放也不会触发 drop。',
      },
    },
  },
  render: () => ({
    components: { DndRoot, DndSource, DndTarget },
    setup: () => {
      const result = ref('未触发 drop')
      return {
        accept: () => false,
        drop: () => result.value = '错误：触发了 drop',
        payload: () => '受限内容',
        result,
      }
    },
    template: `
      <DndRoot>
        <main class="grid grid-cols-1 gap-5 p-6 sm:grid-cols-2">
          <DndSource :payload="payload">
            <template #default="{ sourceProps }">
              <div v-bind="sourceProps" class="card card-sm card-border bg-base-100 cursor-grab select-none">
                <div class="card-body">受限内容</div>
              </div>
            </template>
            <template #ghost="{ payload: value }">
              <div class="badge badge-neutral badge-lg shadow-lg">{{ value }}</div>
            </template>
          </DndSource>

          <DndTarget :accept="accept" @drop="drop">
            <template #default="{ targetProps, hovering }">
              <div
                v-bind="targetProps"
                :data-hovering="hovering"
                class="card card-sm card-dash border-error/40 data-[hovering=true]:bg-error/10 min-h-24"
              >
                <div class="card-body items-center justify-center text-center">
                  <span>拒绝目标</span>
                  <span class="text-base-content/70 text-xs">{{ result }}</span>
                </div>
              </div>
            </template>
          </DndTarget>
        </main>
      </DndRoot>
    `,
  }),
})

export const MultipleTargets = meta.story({
  name: '多目标切换',
  render: () => ({
    components: { DndRoot, DndSource, DndTarget },
    setup: () => {
      const result = ref('在两个目标间移动')
      return {
        payload: () => ({ label: '移动任务' }),
        result,
        select: (name: string) => result.value = `投放到${name}`,
      }
    },
    template: `
      <DndRoot>
        <main class="p-6">
          <DndSource :payload="payload">
            <template #default="{ sourceProps }">
              <div v-bind="sourceProps" class="card card-sm bg-base-200 mb-5 cursor-grab select-none">
                <div class="card-body items-center">移动任务</div>
              </div>
            </template>
            <template #ghost="{ payload: value }">
              <div class="badge badge-primary badge-lg shadow-lg">{{ value.label }}</div>
            </template>
          </DndSource>

          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <DndTarget @drop="select('目标 A')">
              <template #default="{ targetProps, hovering }">
                <div v-bind="targetProps" :data-hovering="hovering" class="card card-sm card-dash data-[hovering=true]:border-primary data-[hovering=true]:bg-primary/10 min-h-24">
                  <div class="card-body items-center justify-center">目标 A</div>
                </div>
              </template>
            </DndTarget>
            <DndTarget @drop="select('目标 B')">
              <template #default="{ targetProps, hovering }">
                <div v-bind="targetProps" :data-hovering="hovering" class="card card-sm card-dash data-[hovering=true]:border-primary data-[hovering=true]:bg-primary/10 min-h-24">
                  <div class="card-body items-center justify-center">目标 B</div>
                </div>
              </template>
            </DndTarget>
          </div>
          <p class="text-base-content/70 mt-4 text-center text-sm">{{ result }}</p>
        </main>
      </DndRoot>
    `,
  }),
})

export const Scrolling = meta.story({
  name: '拖拽时滚动',
  render: () => ({
    components: { DndMonitor, DndRoot, DndSource, DndTarget },
    setup() {
      const result = ref('等待投放')
      return { result, payload: () => '报告', drop: (name: string) => result.value = `已投放到${name}` }
    },
    template: `
      <DndRoot>
        <div class="p-6">
          <div role="region" aria-label="可滚动列表" tabindex="0" class="h-60 overflow-auto">
            <DndSource :payload="payload">
              <template #default="{ sourceProps }">
                <div v-bind="sourceProps" class="bg-base-200 flex h-16 cursor-grab items-center">报告</div>
              </template>
              <template #ghost>正在移动报告</template>
            </DndSource>
            <DndTarget v-for="name in ['目录一', '目录二', '目录三']" :key="name" @drop="drop(name)">
              <template #default="{ targetProps, hovering }">
                <div v-bind="targetProps" :aria-label="name" :data-hovering="hovering"
                  class="data-[hovering=true]:bg-primary/10 flex h-30 items-center">{{ name }}</div>
              </template>
            </DndTarget>
          </div>
          <DndMonitor>
            <template #default="{ active }"><p>{{ active ? '拖拽中' : '空闲' }}</p></template>
          </DndMonitor>
          <output>{{ result }}</output>
        </div>
      </DndRoot>
    `,
  }),
})

Scrolling.test('scrolls with the wheel while dragging and drops on the target now under the stationary pointer', async ({ canvasElement }) => {
  const { cdp } = await import('vitest/browser')
  const session = cdp() as CDPSession
  const canvas = within(canvasElement)
  const list = canvas.getByRole('region', { name: '可滚动列表' })
  const box = list.getBoundingClientRect()
  const frame = window.frameElement?.getBoundingClientRect()
  /** CDP coordinates use the outer viewport, where the test iframe may be scaled. */
  const scale = frame ? frame.width / window.innerWidth : 1
  const x = (frame?.x ?? 0) + (box.x + box.width / 2) * scale
  const startY = (frame?.y ?? 0) + (box.y + 32) * scale
  const targetY = (frame?.y ?? 0) + (box.y + 130) * scale
  await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: startY })
  await session.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y: startY, button: 'left', buttons: 1, clickCount: 1 })
  try {
    await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: targetY, buttons: 1 })
    await waitFor(() => expect(canvas.getByText('拖拽中')).toBeVisible())
    await expect(canvas.getByLabelText('目录一')).toHaveAttribute('data-hovering', 'true')
    await session.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y: targetY, deltaX: 0, deltaY: 120, buttons: 1 })
    await waitFor(() => expect(list.scrollTop).toBe(120))
    await waitFor(() => expect(canvas.getByLabelText('目录二')).toHaveAttribute('data-hovering', 'true'))
    await expect(getComputedStyle(canvas.getByLabelText('目录二')).cursor).toBe('grabbing')
  }
  finally {
    await session.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y: targetY, button: 'left', buttons: 0, clickCount: 1 })
  }
  await expect(canvas.getByText('空闲')).toBeVisible()
  await expect(canvas.getByText('已投放到目录二')).toBeVisible()
  await expect(getComputedStyle(canvas.getByLabelText('目录二')).cursor).not.toBe('grabbing')
})
