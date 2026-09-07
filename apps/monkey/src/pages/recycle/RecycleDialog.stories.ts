import type { RecycleOperation, SecurityKeyState } from './useRecycle'
import { Button } from '@115master/ui'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { ref, watch } from 'vue'
import preview from '../../../.storybook/preview'
import RecycleDialog from './RecycleDialog.vue'

const meta = preview.meta({
  title: 'App/RecycleDialog',
  component: RecycleDialog,
  tags: ['autodocs', 'test'],
  args: { open: false, count: 2, operation: 'restore', security: 'ready', busy: false, disabled: false, retryable: false, error: '', onRetry: fn() },
  argTypes: {
    operation: { control: 'inline-radio', options: ['restore', 'delete', 'clear'] satisfies RecycleOperation[] },
    security: { control: 'select', options: ['checking', 'ready', 'setup', 'reset', 'error'] satisfies SecurityKeyState[] },
  },
  parameters: {
    docs: { description: { component: '确认回收站操作范围并收集本次安全密钥的受控弹窗。业务请求由调用方执行；提交期间弹窗保持打开，密钥不持久保存。' } },
  },
  render: args => ({
    components: { Button, RecycleDialog },
    setup() {
      const open = ref(args.open)
      const count = ref(0)
      watch(() => args.open, value => open.value = value)
      function confirm() {
        count.value++
        open.value = false
      }
      return { args, open, count, confirm }
    },
    template: `
      <div class="flex min-h-40 items-center gap-4 p-6">
        <Button @click="open = true">打开确认</Button>
        <RecycleDialog v-bind="args" :open="open" @close="open = false" @confirm="confirm" />
        <output data-app-recycle-dialog-result>已提交 {{ count }} 次</output>
      </div>
    `,
  }),
})

export const Default = meta.story({ name: '批量还原', args: { open: false, count: 2 } })
export const Delete = Default.extend({ name: '彻底删除', args: { operation: 'delete' } })
export const Pending = Default.extend({ name: '提交中', args: { operation: 'delete', busy: true } })
export const InvalidKey = Default.extend({ name: '密钥错误', args: { operation: 'delete', error: '安全密钥错误' } })
export const Setup = Default.extend({ name: '需要设置密钥', args: { operation: 'clear', security: 'setup' } })
export const Reset = Default.extend({ name: '需要重置密钥', args: { operation: 'clear', security: 'reset' } })
export const Unconfirmed = Default.extend({ name: '等待核对结果', args: { disabled: true, retryable: true, error: '操作结果尚未确认，刷新失败，请重试刷新。' } })

Unconfirmed.test('requires refreshing before retrying the operation', async ({ args, canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: '打开确认' }))
  const dialog = within(within(canvasElement.ownerDocument.body).getByRole('dialog'))
  await expect(dialog.getByRole('button', { name: '确认还原' })).toBeDisabled()
  await userEvent.click(dialog.getByRole('button', { name: '刷新重试' }))
  await expect(args.onRetry).toHaveBeenCalledOnce()
  await userEvent.click(dialog.getByRole('button', { name: '取消' }))
})

Default.test('confirms the selected restore scope', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: '打开确认' }))
  const dialog = within(canvasElement.ownerDocument.body).getByRole('dialog', { name: '还原所选 2 项' })
  await userEvent.click(within(dialog).getByRole('button', { name: '确认还原' }))
  await expect(canvas.getByText('已提交 1 次', { exact: true })).toBeVisible()
})

Delete.test('requires a key for each deletion', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '打开确认' }))
  const dialog = within(body.getByRole('dialog', { name: '彻底删除所选 2 项' }))
  const input = dialog.getByLabelText('安全密钥', { exact: true })
  const confirm = dialog.getByRole('button', { name: '确认删除' })
  await userEvent.type(input, '1234')
  await expect(confirm).toBeDisabled()
  await userEvent.type(input, '56')
  await expect(confirm).toBeEnabled()
  await userEvent.click(confirm)
  await expect(canvas.getByText('已提交 1 次', { exact: true })).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '打开确认' }))
  await expect(body.getByLabelText('安全密钥', { exact: true })).toHaveValue('')
  await userEvent.click(body.getByRole('button', { name: '取消' }))
})

Pending.test('keeps a submitted dialog open', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: '打开确认' }))
  const dialog = within(canvasElement.ownerDocument.body).getByRole('dialog', { name: '彻底删除所选 2 项' })
  await waitFor(() => expect(dialog).toBeVisible())
  await expect(within(dialog).getByRole('button', { name: '处理中' })).toBeDisabled()
  await expect(within(dialog).getByRole('button', { name: '取消' })).toBeDisabled()
  await userEvent.keyboard('{Escape}')
  await expect(dialog).toBeVisible()
  await expect(canvas.getByText('已提交 0 次', { exact: true })).toBeVisible()
})
