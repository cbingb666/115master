import type { Drive115Response } from '../../core/response.ts'
import type { Req, Res } from './index.ts'
import { URL_115 } from '../../share/constant.ts'
import { BaseApiClient } from '../base.ts'

/**
 * 用户相关 API
 */
export class UserApiClient extends BaseApiClient {
  /** 查询安全密钥是否已设置、是否需要升级重置 */
  async getSecurityKeyStatus(signal?: AbortSignal): Promise<Drive115Response<Res.SecurityKeyStatus>> {
    return this.handle<Res.SecurityKeyStatus>(
      this.fetchRequest.get(
        new URL('/app/1.0/web/8.2/user/security_key_status', URL_115.PASSPORT_API).href,
        { signal },
      ).then(response => response.json()),
    )
  }

  /** 获取用户信息 */
  async getUserAq(data: Req.UserAq = {}): Promise<Drive115Response<Res.UserAq>> {
    return this.handle<Res.UserAq>(
      this.fetchRequest.get(
        new URL('/', URL_115.MY).href,
        {
          params: {
            ct: 'ajax',
            ac: 'get_user_aq',
          },
          data,
        },
      ).then(r => r.json()),
    )
  }
}
