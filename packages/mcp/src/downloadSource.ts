import type { Api } from '@115master/drive115'
import type { DownloadSource } from './downloads.ts'
import type { Session } from './session.ts'
import { Cookie } from 'tough-cookie'
import { DOWNLOAD_USER_AGENT, downloadCookieJar } from './runtime/downloadContext.ts'
import { NodeRequest, runWithSignal } from './runtime/nodeRequest.ts'
import { RequestControlError } from './runtime/requestControl.ts'

export interface DownloadResource {
  url: string
  jar: Awaited<ReturnType<typeof downloadCookieJar>>
  expires: number
  epoch: string | undefined
}

export async function createDownloadResource(session: Session, result: Api.VideoApi.Model.DownloadResult): Promise<DownloadResource> {
  const target = new URL(result.url.url)
  const jar = await downloadCookieJar(session.jar, target.href)
  const item = result.url.auth_cookie
  const cookieExpiry = item ? Number(item.expire) * 1000 : Infinity
  const queryExpiry = Number(target.searchParams.get('t')) * 1000
  const expires = Math.min(Date.now() + 5 * 60_000, Number.isFinite(cookieExpiry) && cookieExpiry > 0 ? cookieExpiry : Infinity, Number.isFinite(queryExpiry) && queryExpiry > 0 ? queryExpiry : Infinity)
  if (expires <= Date.now())
    throw new Error('下载凭据已过期，请重新获取')
  if (item) {
    if (/^(?:UID|CID|SEID|KID|PHPSESSID|session|sessionid)$/i.test(item.name))
      throw new Error('下载凭据类型无效')
    const domain = target.hostname === '115cdn.net' || target.hostname.endsWith('.115cdn.net') ? '115cdn.net' : undefined
    await jar.setCookie(new Cookie({ key: item.name, value: item.value, domain, path: item.path || '/', secure: true, expires: new Date(expires) }), target.href)
  }
  if (target.searchParams.get('f') === '3' && !(await jar.getCookieString(target.href)))
    throw new Error('下载接口未提供所需的专用认证信息，请重新获取链接')
  return { url: target.href, jar, expires, epoch: await session.store.loginEpoch() }
}

/** Frozen credentials, bounded inactivity, and login-epoch checks for every transfer. */
export async function openDownloadResource(session: Session, resource: DownloadResource, signal: AbortSignal, range?: string): Promise<Response> {
  const controller = new AbortController()
  const transferSignal = AbortSignal.any([signal, controller.signal])
  const checkAccount = async () => {
    if (await session.store.loginEpoch() !== resource.epoch)
      throw new Error('下载期间账号已变化，请重新发起下载')
  }
  await checkAccount()
  if (resource.expires <= Date.now())
    throw new Error('下载链接已过期，请重新获取')
  let idle = setTimeout(() => controller.abort(new Error('下载连接或数据等待超时')), 30_000).unref()
  const account = setInterval(() => {
    void checkAccount().catch(error => controller.abort(error))
  }, 1000)
  account.unref()
  const cleanup = () => {
    clearTimeout(idle)
    clearInterval(account)
  }
  transferSignal.addEventListener('abort', cleanup, { once: true })
  try {
    const response = await runWithSignal(transferSignal, () => new NodeRequest(resource.jar, { control: session.control, media: true }).get(resource.url, {
      signal: transferSignal,
      headers: { 'User-Agent': DOWNLOAD_USER_AGENT, 'Accept-Encoding': 'identity', ...(range ? { Range: range } : {}) },
    }))
    if (!response.body) {
      cleanup()
      return response
    }
    const reader = response.body.getReader()
    const finish = () => {
      cleanup()
      transferSignal.removeEventListener('abort', cleanup)
    }
    const body = new ReadableStream<Uint8Array>({
      async pull(target) {
        try {
          const next = await reader.read()
          transferSignal.throwIfAborted()
          clearTimeout(idle)
          if (next.done) {
            await checkAccount()
            finish()
            target.close()
          }
          else {
            idle = setTimeout(() => controller.abort(new Error('下载数据等待超时')), 30_000).unref()
            target.enqueue(next.value)
          }
        }
        catch (error) {
          finish()
          await reader.cancel().catch(() => {})
          target.error(error)
        }
      },
      async cancel(reason) {
        finish()
        controller.abort(reason)
        await reader.cancel(reason).catch(() => {})
      },
    }, { highWaterMark: 0 })
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers })
  }
  catch (error) {
    cleanup()
    transferSignal.removeEventListener('abort', cleanup)
    throw error
  }
}

export async function prepareDownload(session: Session, pickcode: string, signal: AbortSignal): Promise<DownloadSource> {
  return session.business(() => runWithSignal(signal, async () => {
    await session.reload()
    const result = await session.drive.video.getFileDownloadUrl(pickcode)
    if (!result.file_id || !/^\d+$/.test(result.file_id))
      throw new Error('下载接口缺少文件身份，无法校验文件')
    const info = await session.drive.file.getFileInfo({ cid: result.file_id }, signal)
    /** category/get may expose only a human-readable size; downurl supplies exact bytes. */
    const size = Number(result.file_size ?? info.data?.file_size)
    const sha1 = info.data?.sha1 ?? info.data?.sha
    if (!info.state || info.data?.file_category === 0 || !Number.isSafeInteger(size) || size < 0 || !sha1 || !/^[\da-f]{40}$/i.test(sha1))
      throw new Error('文件属性缺少有效大小或 SHA-1，无法校验下载')
    if (info.data?.pick_code && info.data.pick_code !== pickcode)
      throw new Error('下载文件身份不匹配')
    if (result.sha1 && result.sha1.toUpperCase() !== sha1.toUpperCase())
      throw new Error('下载链接与文件属性的 SHA-1 不一致')
    const resource = await createDownloadResource(session, result)
    return { size, sha1: sha1.toUpperCase(), validate: async () => {
      if (await session.store.loginEpoch() !== resource.epoch)
        throw new Error('下载期间账号已变化，请重新发起下载')
    }, open: async (transferSignal: AbortSignal) => {
      const response = await openDownloadResource(session, resource, transferSignal)
      if (response.status !== 200) {
        await response.body?.cancel()
        throw new RequestControlError('DOWNLOAD_FAILED', '下载服务拒绝请求', {
          statusCode: response.status,
          requestSent: true,
          retryable: response.status >= 500,
          action: response.status >= 500 ? 'retry' : 'none',
        })
      }
      return response
    } }
  }), false, signal)
}
