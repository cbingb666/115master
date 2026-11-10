import { Button } from '@115master/ui'
import { useTitle } from '@vueuse/core'
import { defineComponent, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { parseBridgeRequest, transferMcpSession } from './sessionBridge'

type Status = 'opening' | 'confirm' | 'working' | 'success' | 'error' | 'cancelled'

export default defineComponent({
  name: 'McpBridgePage',

  setup() {
    useTitle('连接 MCP · 115Master')

    const route = useRoute()
    const router = useRouter()
    const status = ref<Status>('opening')
    const error = ref('')
    const destination = ref('')
    const isLan = ref(false)
    let controller: AbortController | undefined
    let bridge: ReturnType<typeof parseBridgeRequest>

    onBeforeUnmount(() => {
      bridge = undefined
      controller?.abort()
    })

    watch(() => route.query, async (query, previous) => {
      const hasQuery = Object.keys(query).length > 0
      if (route.path !== '/mcp' || (previous && !hasQuery))
        return

      controller?.abort()
      const current = new AbortController()
      controller = current
      bridge = undefined
      status.value = 'opening'
      const request = parseBridgeRequest(query.port, query.token, query.host, query.id)

      try {
        if (hasQuery) {
          const failure = await router.replace('/mcp')
          if (failure)
            throw failure
        }
      }
      catch {
        if (!current.signal.aborted) {
          error.value = '无法清除连接链接。请关闭页面并重新发起连接。'
          status.value = 'error'
        }
        return
      }

      if (current.signal.aborted)
        return
      if (!request || window.top !== window) {
        error.value = '连接链接无效。请在 MCP 所在设备重新发起连接。'
        status.value = 'error'
        return
      }
      bridge = request
      isLan.value = Boolean(request.host)
      destination.value = `${request.host || '127.0.0.1'}:${request.port}`
      status.value = 'confirm'
    }, { immediate: true })

    async function confirm(event: MouseEvent) {
      if (!event.isTrusted || !bridge || !controller || status.value !== 'confirm')
        return
      status.value = 'working'
      const request = bridge
      const { signal } = controller
      bridge = undefined
      try {
        await transferMcpSession(request, signal)
        if (!signal.aborted)
          status.value = 'success'
      }
      catch (cause) {
        if (!signal.aborted) {
          error.value = cause instanceof Error ? cause.message : '连接失败，请重新发起连接。'
          status.value = 'error'
        }
      }
    }

    function cancel() {
      bridge = undefined
      status.value = 'cancelled'
    }

    return () => (
      <div class="bg-base-200 text-base-content flex min-h-dvh items-center justify-center px-4 py-8 sm:px-6">
        <main class="ui-surface-floating w-full max-w-lg rounded-3xl p-5 sm:p-7">
          <h1 class="text-lg font-semibold">{isLan.value ? '连接局域网 MCP' : '连接本机 MCP'}</h1>
          {(status.value === 'confirm' || status.value === 'working') && (
            <>
              <p class="text-base-content/70 mt-2 text-sm">
                {isLan.value ? '确认后，115Master 会加密当前浏览器的 115 登录凭据，并发送到局域网设备' : '确认后，115Master 会把当前浏览器的 115 登录凭据发送到本机服务'}
                {' '}
                <strong>{destination.value}</strong>
                ，让 MCP 使用你的 115 账号。请确认这是你刚刚发起连接的设备。
              </p>
              {isLan.value && (
                <p class="text-base-content/70 mt-2 text-sm">请保持登录命令运行，并在脚本管理器提示时允许访问上方地址。</p>
              )}
              <div class="mt-5 flex flex-col gap-3 sm:flex-row sm:justify-end">
                <Button variant="soft" disabled={status.value === 'working'} onClick={cancel}>取消</Button>
                <Button color="primary" loading={status.value === 'working'} onClick={confirm}>
                  {status.value === 'working' ? '正在连接…' : '确认发送凭据'}
                </Button>
              </div>
            </>
          )}
          {status.value === 'success' && (
            <p class="alert alert-soft alert-success mt-4 text-sm" role="status">
              已连接
              {isLan.value ? '局域网' : '本机'}
              {' '}
              MCP。现在可以关闭此页面。
            </p>
          )}
          {status.value === 'error' && (
            <p class="alert alert-soft alert-error mt-4 text-sm" role="alert">{error.value}</p>
          )}
          {status.value === 'cancelled' && (
            <p class="text-base-content/70 mt-2 text-sm" role="status">已取消。现在可以关闭此页面。</p>
          )}
        </main>
      </div>
    )
  },
})
