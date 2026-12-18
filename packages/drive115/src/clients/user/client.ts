import type { Drive115Response } from '../../core/response.ts'
import type { HandleOptions } from '../base.ts'
import type { Req, Res } from './index.ts'
import { URL_115 } from '../../share/constant.ts'
import { BaseApiClient } from '../base.ts'

function normalizeUserState(raw: unknown) {
  return raw && typeof raw === 'object' && 'state' in raw
    ? { ...raw, state: raw.state === true || raw.state === 1 }
    : raw
}

function hasLifeError(value: unknown) {
  if (!value || typeof value !== 'object')
    return false
  return Object.entries(value).some(([key, code]) =>
    ['errNo', 'errcode', 'code', 'msg_code'].includes(key) && code !== 0 && code !== '0')
}

function normalizeRecentPrivacy(raw: unknown) {
  if (raw && typeof raw === 'object' && (hasLifeError(raw) || ('data' in raw && hasLifeError(raw.data))))
    return { ...raw, state: false }
  return normalizeUserState(raw)
}

/**
 * 用户相关 API
 */
export class UserApiClient extends BaseApiClient {
  async getRecentPrivacy(signal: AbortSignal): Promise<'enabled' | 'disabled' | 'hidden' | 'unknown' | 'expired'> {
    const url = new URL('/api/1.0/web/26.0/calendar/recent_operations_getoption', URL_115.LIFE)
    const result = await this.handle<{ data?: { open_life?: unknown, locus?: unknown } }>(
      this.fetchRequest.get(url.href, { signal }),
      undefined,
      { signal, transform: normalizeRecentPrivacy },
    )
    if (result.code === 40106009)
      return 'expired'
    if (!result.state || !result.data || result.code !== 0)
      return 'unknown'
    const { open_life, locus } = result.data
    if (open_life === 0)
      return 'disabled'
    if (locus === 0)
      return 'hidden'
    return open_life === 1 && locus === 1 ? 'enabled' : 'unknown'
  }

  /** 获取当前安全密钥状态，用于区分新版密钥与需要设置或升级的账号。 */
  async getSecurityKeyStatus(): Promise<Drive115Response<Res.SecurityKeyStatus>> {
    return this.handle<Res.SecurityKeyStatus>(
      this.fetchRequest.get(
        new URL('/app/1.0/web/8.2/user/security_key_status', URL_115.PASSPORT_API).href,
        { credentials: 'include' },
      ),
    )
  }

  /** 获取用户信息 */
  async getUserAq(data: Req.UserAq = {}, options?: HandleOptions & { signal?: AbortSignal }): Promise<Drive115Response<Res.UserAq>> {
    return this.handle<Res.UserAq>(
      this.fetchRequest.get(
        new URL('/', URL_115.MY).href,
        {
          params: {
            ct: 'ajax',
            ac: 'get_user_aq',
          },
          data,
          signal: options?.signal,
        },
      ),
      undefined,
      { ...options, transform: normalizeUserState },
    )
  }
}
