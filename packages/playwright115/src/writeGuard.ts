import process from 'node:process'

export const MASTER_115_ALLOW_WRITES_ENV = 'MASTER_115_ALLOW_WRITES'

export const WRITE_GUARD_HOST_PATTERN = /^https:\/\/(?:(?:[a-z0-9-]+\.)*115\.com|[a-z0-9][a-z0-9-]{1,61}[a-z0-9]\.oss-cn-shenzhen\.aliyuncs\.com)(?:\/|$)/i

const OSS_BUCKET_HOST = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]\.oss-cn-shenzhen\.aliyuncs\.com$/i

/** Mutating webapi.115.com POST endpoints aligned with packages/mcp/src/runtime/requestPolicy.ts. */
const WEB_WRITES = new Set([
  '/category/shortcut',
  '/files/history',
  '/history/delete',
  '/files/star',
  '/files/order',
  '/files/batch_rename',
  '/files/add',
  '/files/move',
  '/files/top',
  '/files/score',
  '/files/push_extract',
  '/files/add_extract_file',
  '/rb/delete',
  '/rb/revert',
  '/rb/clean',
  '/label/add_multi',
  '/label/edit',
  '/label/delete',
  '/files/edit',
  '/share/receive',
])

const OFFLINE_WRITES = new Set([
  'add_task_url',
  'add_task_urls',
  'add_task_bt',
  'task_del',
  'task_clear',
])

const UPLB_WRITES = new Set([
  '/4.0/initupload.php',
  '/3.0/sampleinitupload.php',
  '/3.0/resumeupload.php',
])

export interface WriteGuardRequest {
  url: string
  method: string
  postData?: string | null
}

export interface WriteGuardDecision {
  blocked: boolean
  reason?: string
}

export interface GuardableRoute {
  request: () => {
    url: () => string
    method: () => string
    postData: () => string | null
    headers?: () => Record<string, string>
  }
  fulfill: (response: {
    status: number
    contentType: string
    headers?: Record<string, string>
    body: string
  }) => Promise<void>
  continue: () => Promise<void>
}

export interface GuardableContext {
  route: (url: RegExp, handler: (route: GuardableRoute) => Promise<void>) => Promise<void>
}

const guardedContexts = new WeakSet<object>()

export function isWritesAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[MASTER_115_ALLOW_WRITES_ENV] === '1'
}

function readActionParam(url: URL, postData?: string | null): string | undefined {
  const fromQuery = url.searchParams.get('ac')
  if (fromQuery)
    return fromQuery
  if (!postData)
    return undefined
  try {
    return new URLSearchParams(postData).get('ac') ?? undefined
  }
  catch {
    return undefined
  }
}

/** Decide whether a 115/OSS HTTP request is a mutating operation that should be blocked in read-only live debug mode. */
export function checkWriteGuard(request: WriteGuardRequest, env: NodeJS.ProcessEnv = process.env): WriteGuardDecision {
  if (isWritesAllowed(env))
    return { blocked: false }

  let url: URL
  try {
    url = new URL(request.url)
  }
  catch {
    return { blocked: false }
  }

  if (url.protocol !== 'https:')
    return { blocked: false }

  const method = request.method.toUpperCase()
  const { hostname, pathname, searchParams } = url

  if (OSS_BUCKET_HOST.test(hostname) && method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS')
    return { blocked: true, reason: `OSS write ${method} ${hostname}` }

  if (method !== 'POST')
    return { blocked: false }

  if (hostname === 'webapi.115.com' && WEB_WRITES.has(pathname))
    return { blocked: true, reason: `115 web write POST ${pathname}` }

  if (hostname === 'uplb.115.com' && UPLB_WRITES.has(pathname))
    return { blocked: true, reason: `115 upload write POST ${pathname}` }

  const ac = readActionParam(url, request.postData)
  if (((hostname === '115.com' && /^\/web\/lixian(?:\/|\/space)?$/.test(pathname))
    || (hostname === 'clouddownload.115.com' && pathname === '/web/'))
  && ac && OFFLINE_WRITES.has(ac)) {
    return { blocked: true, reason: `115 offline write POST ac=${ac}` }
  }

  if (hostname === '115.com' && pathname === '/'
    && ((searchParams.get('ct') === 'play' && ac === 'push')
      || (searchParams.get('ctl') === 'play' && ac === 'batch_push'))) {
    return { blocked: true, reason: `115 transcode write POST ac=${ac}` }
  }

  return { blocked: false }
}

/** Install the write-guard route handler once per BrowserContext (idempotent across new tabs). */
export async function installWriteGuard(
  context: GuardableContext,
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean> {
  if (isWritesAllowed(env) || guardedContexts.has(context))
    return false

  guardedContexts.add(context)
  try {
    await context.route(WRITE_GUARD_HOST_PATTERN, async (route) => {
      const req = route.request()
      const decision = checkWriteGuard({
        url: req.url(),
        method: req.method(),
        postData: req.postData(),
      }, env)
      if (decision.blocked) {
        const origin = req.headers?.().origin
        await route.fulfill({
          status: 403,
          contentType: 'application/json; charset=utf-8',
          ...(origin
            ? {
                headers: {
                  'access-control-allow-origin': origin,
                  'access-control-allow-credentials': 'true',
                },
              }
            : {}),
          body: JSON.stringify({
            state: false,
            errno: 403,
            error: `Blocked by 115master live debug write guard (${decision.reason}). Set ${MASTER_115_ALLOW_WRITES_ENV}=1 to allow writes.`,
          }),
        })
        return
      }
      await route.continue()
    })
    return true
  }
  catch (error) {
    guardedContexts.delete(context)
    throw error
  }
}
