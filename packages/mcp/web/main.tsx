import type { ProtectedOperation } from '../src/protectedOperations.ts'
import { LoginView } from '@115master/login-ui'
import { installOverlayScrollbars } from '@115master/ui'
import { createApp, defineComponent, onMounted, ref } from 'vue'
import { adapter } from './authAdapter.ts'
import { OperationView } from './OperationView.tsx'
import './style.css'

const stopOverlayScrollbars = installOverlayScrollbars(document)
import.meta.hot?.dispose(stopOverlayScrollbars)

createApp(defineComponent({
  setup() {
    const ready = ref(false)
    const verification = ref(false)
    const error = ref('')
    const operation = ref<ProtectedOperation>()
    const token = window.location.hash.slice(1)
    const operationToken = new URLSearchParams(token).get('operation')
    history.replaceState(null, '', '/')
    onMounted(async () => {
      try {
        if (operationToken) {
          document.title = '确认操作 · 115Master MCP'
          const response = await fetch('/operation/session', { method: 'POST', headers: { Authorization: `Bearer ${operationToken}` } })
          if (!response.ok)
            throw new Error('确认链接已过期，请返回客户端重新发起。')
          const data = await response.json()
          if (data.status !== 'pending')
            throw new Error('此请求已处理，请返回客户端查询结果。')
          operation.value = data.operation
          return
        }
        const response = await fetch('/session', { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
        if (!response.ok)
          throw new Error('登录链接已过期，请从 MCP 重新发起登录。')
        verification.value = Boolean((await response.json()).verification)
        ready.value = true
      }
      catch (cause) {
        error.value = cause instanceof Error ? cause.message : '无法连接登录服务'
      }
    })
    return () => operation.value && operationToken
      ? <OperationView token={operationToken} operation={operation.value} />
      : ready.value
        ? <LoginView verificationOnly={verification.value} onVerified={() => undefined} auth={adapter} reason="登录后，115Master MCP 即可访问你的网盘。登录状态保存在本机。" onSuccess={() => undefined} successMessage="已连接 115Master MCP，可以关闭此页面并返回客户端。" />
        : <main class="mx-auto max-w-lg p-6"><div class="alert" role={error.value ? 'alert' : 'status'}>{error.value || '正在连接登录服务…'}</div></main>
  },
})).mount('#app')
