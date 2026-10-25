import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { getCurrentInstance } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import Menu from './Menu'

const routes = [
  { path: '/drive/trash', name: 'trash', component: { template: '<div />' } },
  { path: '/drive/:area?/:cid?', name: 'drive', component: { template: '<div />' } },
]

/** 创建 router 并安装到当前 app，然后导航到指定路径 */
function useRouter(path: string) {
  const router = createRouter({ history: createMemoryHistory(), routes })
  const app = getCurrentInstance()?.appContext.app
  if (app) {
    app.use(router)
    router.push(path)
  }
}

const meta = {
  title: 'UI/Menu',
  component: Menu,
  args: {
    personalLocationActive: false,
  },
  parameters: {
    docs: {
      description: {
        component:
          '文件导航：在全部文件、星标和回收站之间切换。快捷入口或标签为当前位置时，全部文件不重复标记。',
      },
    },
  },
  tags: ['autodocs', 'test'],
} satisfies Meta<typeof Menu>

export default meta
type Story = StoryObj<typeof meta>

export const Basic: Story = {
  name: '全部文件（默认高亮）',
  render: args => ({
    components: { Menu },
    setup() {
      useRouter('/drive')
      return { args }
    },
    template: `
      <div class="w-52 rounded-2xl bg-base-200 p-2">
        <Menu v-bind="args" />
      </div>
    `,
  }),
}

export const StarActive: Story = {
  name: '星标页高亮',
  render: args => ({
    components: { Menu },
    setup() {
      useRouter('/drive/star')
      return { args }
    },
    template: `
      <div class="w-52 rounded-2xl bg-base-200 p-2">
        <Menu v-bind="args" />
      </div>
    `,
  }),
}
