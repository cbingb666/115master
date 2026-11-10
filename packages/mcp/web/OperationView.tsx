import type { PropType } from 'vue'
import type { ProtectedOperation } from '../src/protectedOperations.ts'
import { Button, Input } from '@115master/ui'
import { defineComponent, ref } from 'vue'

export const OperationView = defineComponent({
  props: {
    token: { type: String, required: true },
    operation: { type: Object as PropType<ProtectedOperation>, required: true },
  },
  setup(props) {
    const password = ref('')
    const busy = ref(false)
    const ended = ref(false)
    const message = ref('')
    const failed = ref(false)
    const archive = props.operation.kind === 'archive_extract'
    const title = archive ? '解锁压缩包' : props.operation.kind === 'trash_empty' ? '清空回收站' : '永久删除回收站项目'

    async function submit(cancel = false) {
      if (busy.value || ended.value)
        return
      busy.value = true
      message.value = ''
      try {
        const request = fetch(`/operation/${cancel ? 'cancel' : 'submit'}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${props.token}` },
          body: JSON.stringify(cancel ? {} : { password: password.value }),
        })
        password.value = ''
        const response = await request
        const data = await response.json()
        ended.value = true
        failed.value = !response.ok || Boolean(data.response?.isError)
        message.value = failed.value
          ? '操作未完成。请返回客户端查看结果并核对网盘，再决定是否重新发起。'
          : cancel ? '已取消，未执行操作。' : '操作已完成，可以关闭此页。'
      }
      catch {
        ended.value = true
        failed.value = true
        message.value = '无法确认操作结果。请返回客户端查询状态并核对网盘，不要直接重复操作。'
      }
      finally { busy.value = false }
    }

    return () => (
      <main class="mx-auto max-w-lg space-y-6 p-6">
        <h1 class="text-xl font-semibold">{title}</h1>
        {props.operation.kind === 'trash_delete' && (
          <p class="break-all">
            项目 ID：
            {props.operation.ids.join('、')}
          </p>
        )}
        {props.operation.kind === 'archive_extract' && (
          <p class="break-all">
            压缩包标识：
            {props.operation.pick_code}
          </p>
        )}
        {!archive && <p class="text-error">此操作无法恢复。请核对删除范围后再确认。</p>}
        <p class="ui-text-muted">密码只用于本次操作，不会保存或发送到聊天。</p>
        {message.value && <div class={['alert', failed.value ? 'alert-error' : 'alert-success']} role="status">{message.value}</div>}
        {!ended.value && (
          <form
            class="space-y-4"
            onSubmit={(event) => {
              event.preventDefault()
              void submit()
            }}
          >
            <label class="block space-y-2">
              <span>{archive ? '压缩包密码' : '六位安全密码'}</span>
              <Input
                type="password"
                modelValue={password.value}
                onUpdate:modelValue={(value) => { password.value = String(value) }}
                autocomplete="off"
                required
                pattern={archive ? undefined : '[0-9]{6}'}
                maxlength={archive ? 4096 : 6}
                disabled={busy.value}
                class="w-full"
              />
            </label>
            <div class="flex flex-wrap gap-3">
              <Button type="submit" color={archive ? 'primary' : 'error'} loading={busy.value} disabled={busy.value}>{archive ? '确认解锁' : '确认永久删除'}</Button>
              <Button type="button" disabled={busy.value} onClick={() => submit(true)}>取消</Button>
            </div>
          </form>
        )}
      </main>
    )
  },
})
