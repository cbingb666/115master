import { useTitle } from '@vueuse/core'
import { defineComponent } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import LogoWordmark from '@/assets/logo-wordmark-inline.svg?component'
import { RouteEmptyState } from '@/components'
import { I } from '@/icons'

export default defineComponent({
  name: 'NotFoundPage',

  setup() {
    useTitle('页面不存在 · 115Master')

    const route = useRoute()
    const router = useRouter()

    return () => (
      <div class="bg-base-100 text-base-content relative flex min-h-dvh w-full flex-col">
        <div class="pointer-events-none absolute inset-x-0 top-13 flex justify-center sm:top-9">
          <LogoWordmark role="img" aria-label="115Master Space" class="text-base-content h-10 w-auto max-w-full" />
        </div>
        <div class="flex min-h-0 flex-1 items-center justify-center px-5 pt-24 pb-15 sm:px-6 sm:pt-6 sm:pb-9">
          <RouteEmptyState
            icon={I.COMPASS}
            title="这个地址没有页面"
            description="可能是链接写错了，或者来自旧版本。"
            path={`#${route.fullPath}`}
            primaryLabel="回到全部文件"
            onPrimary={() => router.replace({ name: 'drive', params: { cid: '0' } })}
          />
        </div>
      </div>
    )
  },
})
