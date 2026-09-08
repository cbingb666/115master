import type { Drive115Response } from '../../core/response.ts'
import type { Req, Res } from './index.ts'
import { URL_115 } from '../../share/constant.ts'
import { BaseApiClient } from '../base.ts'

/**
 * 用户相关 API
 */
export class UserApiClient extends BaseApiClient {
  /** 获取当前安全密钥状态，用于区分新版密钥与需要设置或升级的账号。 */
  async getSecurityKeyStatus(): Promise<Drive115Response<Res.SecurityKeyStatus>> {
    return this.handle<Res.SecurityKeyStatus>(
      this.fetchRequest.get(
        new URL('/app/1.0/web/8.2/user/security_key_status', URL_115.PASSPORT_API).href,
        { credentials: 'include' },
      ).then(r => r.json()),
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
