import type { Router } from 'vue-router'
import { hasInjectionContext, inject } from 'vue'
import { routerKey } from 'vue-router'

let fallbackRouter: Router | undefined

/** 站内 router 初始化后注册默认兜底实例，供不经过 app.use(router) 的站内片段使用。 */
export function registerFallbackRouter(router: Router): void {
  fallbackRouter = router
}

/** 站内外共用可选路由读取器：站外不导入 @/app/router，返回 undefined。 */
export function useOptionalRouter(): Router | undefined {
  const injected = hasInjectionContext() ? inject(routerKey, undefined) : undefined
  return injected ?? fallbackRouter
}
