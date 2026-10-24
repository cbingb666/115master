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
  args: { modelValue: '', error: false, label: '快捷键', iconOnly: false },
  argTypes: { recordState: { control: false } },
  parameters: {
    docs: {
      description: {
        component: '原位快捷键键帽。浏览时悬停或键盘聚焦后在键帽内推开文字、显示删除，外部尺寸保持稳定；触屏保留删除入口，录制时只显示取消。Tab 停止捕获按键，焦点离开、Esc 或取消均保留原绑定。',
      },
    },
  },
})

export const Default = meta.story({
  name: '默认',
  render: () => {
    const [args, update] = useArgs<{ modelValue: string, error: boolean, label: string, iconOnly: boolean }>()
    return {
      components: { KeyRecorder },
      setup: () => ({ args, update, state: useRecordState() }),
      template: `
        <div class="p-8">
          <div class="flex flex-wrap items-center gap-4 rounded-xl bg-(--ui-field-surface) p-4">
          <KeyRecorder v-bind="args" :record-state="state" @update:model-value="update({ modelValue: $event })" />
          <output aria-label="当前绑定">{{ args.modelValue || '未绑定' }}</output>
          </div>
        </div>
      `,
    }
  },
})

export const States = meta.story({
  name: '添加、已有绑定与冲突',
  parameters: { controls: { disable: true } },
  render: () => ({
    components: { KeyRecorder },
    setup: () => ({ state: useRecordState() }),
    template: `
      <div class="p-8">
        <div class="flex flex-wrap items-center gap-4 rounded-xl bg-(--ui-field-surface) p-4">
        <KeyRecorder :record-state="state" label="播放/暂停" />
        <KeyRecorder :record-state="state" icon-only label="音量" />
        <KeyRecorder model-value="Space" :record-state="state" label="播放/暂停" />
        <KeyRecorder model-value="Control+k" :record-state="state" label="快进" />
        <div class="flex flex-col gap-1">
          <KeyRecorder model-value="k" error :record-state="state" label="后退" />
          <span class="text-error text-xs">与「快进」冲突</span>
        </div>
        </div>
      </div>
    `,
  }),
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
            <div class="w-full max-w-xs">
              <KeyRecorder v-model="value" :record-state="state" />
            </div>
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
  await waitFor(() => expect(dialog).toBeVisible())
  return { dialog, canvas: within(dialog) }
}

InDialog.test('preserves bindings and keeps editing actions available through native Tab navigation', async ({ canvasElement }) => {
  const { userEvent: native } = await import('vitest/browser')
  const { canvas } = await open(canvasElement)
  const recorder = canvas.getByRole('button', { name: /^快捷键：/ })
  const binding = canvas.getByRole('status', { name: '当前绑定' })
  await expect(canvas.getByRole('button', { name: '删除快捷键：Space' })).toBeInTheDocument()
  await userEvent.click(recorder)
  await userEvent.click(canvas.getByRole('button', { name: '后一个控件' }))
  await expect(binding).toHaveTextContent('Space')
  await userEvent.click(recorder)
  await native.tab()
  await expect(canvas.getByRole('button', { name: '取消快捷键录入' })).toHaveFocus()
  await expect(canvas.getByRole('status', { name: '录制状态' })).toHaveTextContent('已停止')
  await native.tab()
  await expect(canvas.getByRole('button', { name: '后一个控件' })).toHaveFocus()
  await expect(binding).toHaveTextContent('Space')
  await native.tab({ shift: true })
  await expect(canvas.getByRole('button', { name: '删除快捷键：Space' })).toHaveFocus()
  await native.tab({ shift: true })
  await expect(recorder).toHaveFocus()
  await native.tab({ shift: true })
  await expect(canvas.getByRole('button', { name: '前一个控件' })).toHaveFocus()
  await expect(binding).toHaveTextContent('Space')
})

InDialog.test('only records after explicit mouse or keyboard activation', async ({ canvasElement }) => {
  const { userEvent: native } = await import('vitest/browser')
  const { canvas } = await open(canvasElement)
  const recorder = canvas.getByRole('button', { name: /^快捷键：/ })
  const recording = canvas.getByRole('status', { name: '录制状态' })
  const binding = canvas.getByRole('status', { name: '当前绑定' })
  await userEvent.click(canvas.getByRole('button', { name: '前一个控件' }))
  await native.tab()
  await expect(recorder).toHaveFocus()
  await expect(recording).toHaveTextContent('已停止')
  await native.keyboard('k')
  await expect(binding).toHaveTextContent('Space')
  await native.keyboard('{Enter}')
  await expect(recording).toHaveTextContent('录制中')
  await expect(recorder).toHaveTextContent('按下快捷键')
  await expect(recorder).toHaveTextContent('Esc 取消')
  await native.keyboard('j')
  await expect(binding).toHaveTextContent('j')
  await expect(recorder).toHaveFocus()
  await native.keyboard(' ')
  await expect(recording).toHaveTextContent('录制中')
  await expect(binding).toHaveTextContent('j')
  await native.keyboard('{Escape}')
  await expect(recording).toHaveTextContent('已停止')
  await expect(binding).toHaveTextContent('j')
  await expect(recorder).toHaveFocus()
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

InDialog.test('records combinations and removes them directly from browsing by mouse or keyboard', async ({ canvasElement }) => {
  const { userEvent: native } = await import('vitest/browser')
  const { canvas } = await open(canvasElement)
  const recorder = canvas.getByRole('button', { name: /^快捷键：/ })
  const binding = canvas.getByRole('status', { name: '当前绑定' })
  await userEvent.click(recorder)
  await userEvent.keyboard('{Control>}k{/Control}')
  await expect(binding).toHaveTextContent('Control+k')
  await userEvent.click(canvas.getByRole('button', { name: /^删除快捷键：/ }))
  await expect(binding).toHaveTextContent('未绑定')
  await expect(recorder).toHaveFocus()
  await userEvent.click(recorder)
  await userEvent.keyboard('j')
  await expect(binding).toHaveTextContent('j')
  await native.tab()
  await expect(canvas.getByRole('button', { name: '删除快捷键：J' })).toHaveFocus()
  await native.keyboard('{Enter}')
  await expect(binding).toHaveTextContent('未绑定')
  await expect(recorder).toHaveFocus()
})

InDialog.test('cancels from the editing action without clearing the current binding', async ({ canvasElement }) => {
  const { canvas } = await open(canvasElement)
  const recorder = canvas.getByRole('button', { name: /^快捷键：/ })
  await userEvent.click(recorder)
  await userEvent.keyboard('{Control>}{/Control}')
  await userEvent.click(canvas.getByRole('button', { name: '取消快捷键录入' }))
  await expect(canvas.getByRole('status', { name: '当前绑定' })).toHaveTextContent('Space')
  await expect(canvas.getByRole('status', { name: '录制状态' })).toHaveTextContent('已停止')
  await expect(recorder).toHaveFocus()
  await expect(canvas.getByRole('button', { name: '删除快捷键：Space' })).toBeInTheDocument()
})

InDialog.test('reveals removal inside the keycap without resizing it and keeps it available through keyboard focus', async ({ canvasElement }) => {
  const { page, userEvent: native } = await import('vitest/browser')
  const { canvas } = await open(canvasElement)
  const recorder = canvas.getByRole('button', { name: '快捷键：Space' })
  const remove = canvas.getByRole('button', { name: '删除快捷键：Space' })
  const before = canvas.getByRole('button', { name: '前一个控件' })
  await page.elementLocator(before).hover()
  await waitFor(() => expect(remove).not.toBeVisible())
  const original = recorder.getBoundingClientRect()
  const label = within(recorder).getByText('Space')
  const originalLabel = label.getBoundingClientRect()
  await page.elementLocator(recorder).hover()
  await waitFor(() => expect(remove).toBeVisible())
  await waitFor(() => expect(remove.getBoundingClientRect().width).toBe(24))
  await expect(recorder.getBoundingClientRect().width).toBeCloseTo(original.width, 2)
  await waitFor(() => expect(remove.getBoundingClientRect().right).toBeLessThanOrEqual(original.right + 0.5))
  await waitFor(() => expect(label.getBoundingClientRect().x).toBeLessThan(originalLabel.x))
  await waitFor(() => expect(label.getBoundingClientRect().right).toBeLessThanOrEqual(remove.getBoundingClientRect().left + 0.5))
  await expect(recorder.getBoundingClientRect().x).toBe(original.x)
  await page.elementLocator(before).hover()
  await waitFor(() => expect(remove).not.toBeVisible())
  await waitFor(() => expect(label.getBoundingClientRect().x).toBeCloseTo(originalLabel.x, 2))
  await userEvent.click(before)
  await native.tab()
  await expect(recorder).toHaveFocus()
  await native.tab()
  await expect(remove).toHaveFocus()
})
