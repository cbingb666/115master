import type { FloatingDockContentKey, FloatingDockVariant } from '@115master/ui'
import { FloatingDock } from '@115master/ui'
import preview from '../../../.storybook/preview'

const keys = [null, 'compact', 'wide'] as const satisfies readonly (FloatingDockContentKey | null)[]
const variants = ['plain', 'floating', 'overlay'] as const satisfies readonly FloatingDockVariant[]

const meta = preview.meta({
  title: 'UI/FloatingDock',
  component: FloatingDock,
  args: {
    contentKey: null,
    variant: 'floating',
    interactive: true,
  },
  argTypes: {
    contentKey: {
      control: 'select',
      options: keys,
      description: 'null 隐藏表面；其他值标识当前内容与切换时机。',
    },
    variant: {
      control: 'select',
      options: variants,
      description: 'floating 是默认浮动材质，plain 由页面提供材质，overlay 是媒体上的固定深色材质。',
    },
    interactive: {
      control: 'boolean',
      description: '关闭时允许指针事件穿过浮层。',
    },
  },
  render: args => ({
    components: { FloatingDock },
    setup: () => ({ args }),
    template: `
      <div class="flex min-h-72 flex-col bg-linear-to-br from-primary/35 via-base-200 to-accent/30 p-8">
        <p class="m-0 text-sm text-base-content/65">页面拥有背景与定位容器</p>
        <div class="pointer-events-none mt-auto flex justify-center pt-16">
          <FloatingDock v-bind="args">
            <div
              v-if="args.contentKey === 'wide'"
              class="flex items-center gap-3 px-5 py-3"
            >
              <span class="font-medium">较宽的操作内容</span>
              <span class="text-sm opacity-60">3 项可用</span>
            </div>
            <div v-else class="px-4 py-3 font-medium">紧凑内容</div>
          </FloatingDock>
        </div>
      </div>
    `,
  }),
  parameters: {
    docs: {
      description: {
        component:
          'contentKey 控制浮层的显隐和内容身份。组件处理内容淡入淡出与尺寸过渡，页面负责定位。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({
  name: '默认隐藏',
})

export const Visible = meta.story({
  name: '显示内容',
  args: {
    contentKey: 'compact',
  },
})

export const Plain = Visible.extend({
  name: '页面承载材质',
  args: {
    variant: 'plain',
  },
})

export const Overlay = Visible.extend({
  name: '媒体提示',
  args: {
    variant: 'overlay',
    interactive: false,
  },
})
