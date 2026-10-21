import { Button, Dialog } from '@115master/ui'
import { useArgs } from 'storybook/preview-api'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../../../../.storybook/preview'
import { useRecordState } from '../shortcuts.hooks'
import KeyRecorder from './KeyRecorder.vue'

const meta = preview.meta({
  title: 'UI/XPlayer/KeyRecorder',
  component: KeyRecorder,
  tags: ['autodocs', 'test'],
  args: { modelValue: '', error: false, label: '快捷键' },
  argTypes: { recordState: { control: false } },
  parameters: {
    docs: {
      description: {
        component: '播放器快捷键录制器。聚焦后录制新组合，未完成录制或取消时保留原绑定；只有删除操作会清空绑定。',
      },
    },
  },
})

export const Default = meta.story({
  name: '默认',
  render: () => {
    const [args, update] = useArgs<{ modelValue: string, error: boolean, label: string }>()
    return {
      components: { KeyRecorder },
      setup: () => ({ args, update, state: useRecordState() }),
      template: `
        <div class="flex items-center gap-4 p-8">
          <KeyRecorder v-bind="args" :record-state="state" @update:model-value="update({ modelValue: $event })" />
          <output aria-label="当前绑定">{{ args.modelValue || '未绑定' }}</output>
        </div>
      `,
    }
  },
})

export const InDialog = meta.story({
  name: '设置弹窗中的录制',
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { Button, Dialog, KeyRecorder },
    setup: () => ({ open: ref(false), value: ref('Space'), state: useRecordState() }),
    template: `
      <div class="p-8">
        <Button @click="open = true">打开快捷键设置</Button>
        <Dialog v-model:open="open" title="快捷键设置">
          <div class="flex flex-wrap items-center gap-4 p-4">
            <Button>前一个控件</Button>
            <KeyRecorder v-model="value" :record-state="state" />
            <Button>后一个控件</Button>
            <output aria-label="当前绑定">{{ value || '未绑定' }}</output>
            <output aria-label="录制状态">{{ state.isRecording.value ? '录制中' : '已停止' }}</output>
          </div>
        </Dialog>
      </div>
    `,
  }),
})

async function open(canvasElement: HTMLElement) {
  await userEvent.click(within(canvasElement).getByRole('button', { name: '打开快捷键设置' }))
  const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: '快捷键设置' })
  return { dialog, canvas: within(dialog) }
}

InDialog.test('preserves existing bindings when clicking away or using Tab and Shift+Tab', async ({ canvasElement }) => {
  /** Native navigation observes DOM changes before the browser chooses its next focus target. */
  const { userEvent: native } = await import('vitest/browser')
  const { canvas } = await open(canvasElement)
  const recorder = canvas.getByRole('button', { name: /^快捷键：/ })
  const binding = canvas.getByRole('status', { name: '当前绑定' })
  await userEvent.click(recorder)
  await userEvent.click(canvas.getByRole('button', { name: '后一个控件' }))
  await expect(binding).toHaveTextContent('Space')
  await userEvent.click(recorder)
  await native.tab()
  await expect(canvas.getByRole('button', { name: '后一个控件' })).toHaveFocus()
  await expect(binding).toHaveTextContent('Space')
  await native.tab({ shift: true })
  await expect(canvas.getByRole('button', { name: '删除快捷键' })).toHaveFocus()
  await native.tab({ shift: true })
  await expect(recorder).toHaveFocus()
  await native.tab({ shift: true })
  await expect(canvas.getByRole('button', { name: '前一个控件' })).toHaveFocus()
  await expect(binding).toHaveTextContent('Space')
  await expect(canvas.getByRole('status', { name: '录制状态' })).toHaveTextContent('已停止')
})

InDialog.test('cancels recording on the first Escape and lets a later Escape close settings', async ({ canvasElement }) => {
  const { userEvent: native } = await import('vitest/browser')
  const { dialog, canvas } = await open(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: /^快捷键：/ }))
  await native.keyboard('{Control>}{/Control}{Escape}')
  await expect(dialog).toBeVisible()
  await expect(canvas.getByRole('status', { name: '当前绑定' })).toHaveTextContent('Space')
  await expect(canvas.getByRole('status', { name: '录制状态' })).toHaveTextContent('已停止')
  await userEvent.click(canvas.getByRole('button', { name: '后一个控件' }))
  await native.keyboard('{Escape}')
  await waitFor(() => expect(dialog).not.toBeVisible())
})

InDialog.test('records a complete combination and supports explicit removal by mouse and keyboard', async ({ canvasElement }) => {
  const { canvas } = await open(canvasElement)
  const recorder = canvas.getByRole('button', { name: /^快捷键：/ })
  const binding = canvas.getByRole('status', { name: '当前绑定' })
  await userEvent.click(recorder)
  await userEvent.keyboard('{Control>}k{/Control}')
  await expect(binding).toHaveTextContent('Control+k')
  await userEvent.click(canvas.getByRole('button', { name: '删除快捷键' }))
  await expect(binding).toHaveTextContent('未绑定')
  await userEvent.click(recorder)
  await userEvent.keyboard('j')
  await expect(binding).toHaveTextContent('j')
  await userEvent.click(canvas.getByRole('button', { name: '后一个控件' }))
  await userEvent.tab({ shift: true })
  await expect(canvas.getByRole('button', { name: '删除快捷键' })).toHaveFocus()
  await userEvent.keyboard('{Enter}')
  await expect(binding).toHaveTextContent('未绑定')
})
