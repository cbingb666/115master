import type { LoginOutcome, LoginViewProps } from '@115master/login-ui'
import { LoginView } from '@115master/login-ui'
import { useTitle } from '@vueuse/core'
import { defineComponent, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { DEFAULT_LOGIN_REASON, resolveLoginRedirect } from '@/app/login'
import logo from '@/assets/logo.svg?url'
import { drive115 } from '@/utils/drive115Instance'

export default defineComponent({
  name: 'LoginPage',

  setup() {
    useTitle('登录 · 115Master')

    const route = useRoute()
    const router = useRouter()
    let reload: ReturnType<typeof setTimeout> | undefined

    onBeforeUnmount(() => clearTimeout(reload))

    function finish(outcome: LoginOutcome) {
      for (const [name, value] of Object.entries(outcome.cookies ?? {}))
        document.cookie = `${name}=${encodeURIComponent(value)}; path=/; domain=.115.com; Secure; SameSite=Lax`

      reload = setTimeout(() => {
        void router.replace(resolveLoginRedirect(route.query.redirect))
          .finally(() => window.location.reload())
      }, 600)
    }

    const createBinding: NonNullable<LoginViewProps['createBinding']> = (outcome, retry) => {
      const callback = `masterLoginBind_${Date.now().toString(36)}`
      const url = new URL('/index/no_bind_mobile_index', 'https://aq.115.com')
      url.searchParams.set('callback', callback)
      if (outcome.token)
        url.searchParams.set('token', outcome.token)

      const host = window as unknown as Record<string, unknown>
      host[callback] = (success: unknown) => {
        if (success)
          retry()
      }
      return {
        url: url.href,
        inline: true,
        dispose: () => delete host[callback],
      }
    }

    return () => {
      const reason = Array.isArray(route.query.reason) ? route.query.reason[0] : route.query.reason
      return (
        <LoginView
          auth={drive115.auth}
          reason={reason || DEFAULT_LOGIN_REASON}
          logo={logo}
          goto={window.location.href}
          onSuccess={finish}
          createBinding={createBinding}
          successMessage="认证完成，正在重新加载 MasterApp…"
        />
      )
    }
  },
})
