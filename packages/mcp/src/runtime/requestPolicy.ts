import type { RequestOutcome, RequestPolicy } from './requestControl.ts'
import { Core, Share } from '@115master/drive115'

const hosts = Share.CONSTANT.HOST_115
export const apiHosts = new Set<string>(Object.values(hosts))
export const ossBucketHost = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]\.oss-cn-shenzhen\.aliyuncs\.com$/
const webReads = new Set([
  '/category/get',
  '/category/shortcut',
  '/history/move_target_list',
  '/files',
  '/files/history',
  '/files/index_info',
  '/files/search',
  '/files/move_progress',
  '/files/download',
  '/files/video',
  '/files/imglist',
  '/files/image',
  '/files/push_extract',
  '/files/extract_info',
  '/files/add_extract_file',
  '/files/extract_folders',
  '/files/extract_down_file',
  '/files/uploadinfo',
  '/label/list',
  '/movies/subtitle',
  '/offine/downpath',
  '/rb',
  '/rb/rb_info',
])
const webWrites = new Set([
  '/category/shortcut',
  '/files/history',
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
])
const offlineReads = new Set(['task_lists', 'torrent', 'space', 'get_quota_package_info'])
const offlineWrites = new Set(['add_task_url', 'add_task_urls', 'add_task_bt', 'task_del', 'task_clear'])
const passportPosts = new Set([
  '/app/1.0/web/1.0/login/qrcode',
  '/app/1.0/web/1.0/code/sms/login',
  '/app/1.0/web/1.0/login/vip',
  '/app/1.0/web/1.0/close/cancel',
  '/app/1.0/web/1.0/login/login',
])
const mediaHosts = new Set<string>([hosts.ANXIA_API, hosts.VOD, hosts.DL, hosts.CDN_FILE])

type ResponseMode = 'json' | 'binary' | 'stream' | 'empty'

export interface EndpointPolicy extends RequestPolicy {
  response: ResponseMode
  knownBusiness?: boolean
  shareReceive?: boolean
}

function endpoint(lane: RequestPolicy['lane'], write: boolean, response: ResponseMode = 'json'): EndpointPolicy {
  return { lane, write, response }
}

function business(write: boolean, response: ResponseMode = 'json'): EndpointPolicy {
  return { ...endpoint('business', write, response), knownBusiness: true }
}

export function requestPolicy(url: URL, method: string, options: { media?: boolean, authentication?: boolean }, body?: unknown): EndpointPolicy {
  const { hostname, pathname, searchParams } = url
  const get = method === 'GET'
  const post = method === 'POST'
  const formAction = post && body instanceof URLSearchParams ? body.get('ac') : undefined
  const ac = searchParams.get('ac') ?? formAction
  if (ossBucketHost.test(hostname))
    return endpoint('oss', !get && method !== 'HEAD', options.media && (get || method === 'HEAD') ? 'stream' : 'binary')
  if (hostname === hosts.QRCODE_API && get) {
    if (pathname === '/api/1.0/web/1.0/qrcode')
      return endpoint('auth', false, 'stream')
    if (pathname === '/api/1.0/web/1.0/token' || pathname === '/get/status/')
      return endpoint('auth', false)
  }
  if (hostname === hosts.CAPTCHA_API && get && pathname === '/' && ac === 'code')
    return endpoint('auth', false, searchParams.get('t') === 'sign' ? 'json' : 'stream')
  if (hostname === hosts.PASSPORT_API) {
    if (get && pathname === '/app/1.0/web/1.0/logout/logout/')
      return endpoint('auth', true, 'empty')
    if (get && pathname === '/app/1.0/web/5.0.1/login/getKey')
      return endpoint('auth', false)
    if (post && passportPosts.has(pathname))
      return endpoint('auth', true)
    if (get && pathname === '/app/1.0/web/8.2/user/security_key_status')
      return business(false)
  }
  if (hostname === hosts.WEB_API && post && pathname === '/user/captcha' && ac === 'security_code')
    return endpoint('auth', true)
  if (hostname === hosts.MY && get && pathname === '/' && searchParams.get('ct') === 'ajax' && ac === 'get_user_aq')
    return options.authentication ? endpoint('auth', false) : business(false)
  if (hostname === hosts.WEB_API) {
    if (get && webReads.has(pathname))
      return business(false)
    if (post && (pathname === '/files/is_transcoded' || pathname === '/files/extract_folders'))
      return business(false)
    if (post && webWrites.has(pathname))
      return business(true)
    if (post && pathname === '/share/receive')
      return { ...business(true), shareReceive: true }
  }
  if (hostname === hosts.NORMAL && post && pathname === '/'
    && ((searchParams.get('ct') === 'play' && ac === 'push')
      || (searchParams.get('ctl') === 'play' && ac === 'batch_push'))) {
    return business(true)
  }
  if (hostname === hosts.APS && get && pathname === '/natsort/files.php')
    return business(false)
  if (hostname === hosts.PRO_API && ((post && pathname === '/app/chrome/downurl') || (get && pathname === '/android/files/imglist')))
    return business(false)
  if (hostname === hosts.UPLB) {
    if ((get || post) && pathname === '/3.0/gettoken.php')
      return business(false)
    if (post && pathname === '/3.0/getuploadinfo.php')
      return business(false)
    if (post && pathname === '/4.0/initupload.php')
      return business(true, 'binary')
    if (post && (pathname === '/3.0/sampleinitupload.php' || pathname === '/3.0/resumeupload.php'))
      return business(true)
  }
  if ((hostname === hosts.NORMAL && /^\/web\/lixian(?:\/|\/space)?$/.test(pathname)) || (hostname === hosts.CLOUD_DOWNLOAD && pathname === '/web/')) {
    if (ac && ((get && offlineReads.has(ac)) || (post && hostname === hosts.NORMAL && ac === 'task_lists')))
      return business(false)
    if (post && ac && offlineWrites.has(ac))
      return business(true)
  }
  if (get || method === 'HEAD') {
    const playlist = hostname === hosts.NORMAL && /^\/api\/video\/m3u8\/[^/]+\.m3u8$/.test(pathname)
    const cdn = mediaHosts.has(hostname) || hostname.endsWith('.115cdn.net') || hostname.endsWith('.115vod.com')
    if (playlist || cdn || (options.media && !apiHosts.has(hostname)))
      return endpoint('media', false, playlist ? 'binary' : 'stream')
  }
  return endpoint('business', true, options.media && (get || method === 'HEAD') ? 'stream' : 'json')
}

export function retryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value?.trim())
    return undefined
  if (/^\d+$/.test(value.trim())) {
    const seconds = Number(value)
    return Number.isSafeInteger(seconds * 1000) ? seconds * 1000 : undefined
  }
  // Do not let Date.parse treat a malformed numeric delay as a calendar date.
  if (!/[a-z]{3}/i.test(value))
    return undefined
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - now) : undefined
}

export function httpOutcome(response: Response, policy: EndpointPolicy): RequestOutcome {
  const { status: statusCode } = response
  const retryAfterMs = retryAfter(response.headers.get('retry-after'))
  if (statusCode === 429)
    return { kind: 'rate', statusCode, retryAfterMs }
  if (statusCode === 405)
    return { kind: 'waf', statusCode, retryAfterMs }
  if (statusCode === 401 && (policy.lane === 'business' || policy.lane === 'auth'))
    return { kind: 'relogin', statusCode }
  return { kind: response.ok ? 'success' : 'failure', statusCode }
}

export function wafPage(source: string): boolean {
  const prefix = source.trimStart().slice(0, 8192)
  return /^<(?:!doctype\s+html\b|html\b|head\b|title\b|body\b)/i.test(prefix)
    && /\b(?:waf|web application firewall|request blocked)\b|访问过于频繁|请求被拦截|访问被阻断|安全威胁|安全防护/i.test(prefix)
}

export function payloadOutcome(payload: unknown, policy: EndpointPolicy, outcome: RequestOutcome, response: Response): RequestOutcome {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload))
    return outcome

  const { errNo, errno, errcode, code, msg_code, statuscode, state } = payload as Record<string, unknown>
  const codes = [errNo, errno, errcode, code, msg_code, statuscode].flatMap((value) => {
    return typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value)) ? [Number(value)] : []
  })
  if (codes.includes(Core.Drive115ErrorCode.CaptchaRequired))
    return { kind: 'verify', statusCode: outcome.statusCode }
  if (codes.includes(Core.Drive115ErrorCode.SessionExpired) || (state === false && codes.includes(99)))
    return { kind: 'relogin', statusCode: outcome.statusCode }
  if (codes.includes(770004))
    return { kind: 'rate', statusCode: outcome.statusCode, retryAfterMs: retryAfter(response.headers.get('retry-after')) }
  const { error, error_msg, message } = payload as Record<string, unknown>
  const frequent = state === false && [error, error_msg, message].some(value => typeof value === 'string' && /操作(?:太|过于)频繁/.test(value))
  if ((policy.shareReceive && codes.includes(190044)) || (policy.knownBusiness && codes.includes(590075) && frequent))
    return { kind: 'rate', statusCode: outcome.statusCode, retryAfterMs: retryAfter(response.headers.get('retry-after')) }
  if (state === false || state === 0 || state === '0')
    return { kind: 'failure', statusCode: outcome.statusCode }
  return outcome
}
