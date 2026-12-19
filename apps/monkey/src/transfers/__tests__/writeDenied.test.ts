import { Core } from '@115master/drive115'
import { expect, it } from 'vitest'
import { writeDenied } from '../writeDenied'

it.each([
  Core.Drive115ErrorCode.NetworkError,
  Core.Drive115ErrorCode.SessionExpired,
  Core.Drive115ErrorCode.CaptchaRequired,
  Core.Drive115ErrorCode.RateLimited,
])('网络、登录和限流错误 %i 优先按错误码处理', (code) => {
  expect(writeDenied('目录无权访问', code)).toBe(false)
})

it.each(['源链接已被删除', '目录删除请求超时', '该目录权限检查暂时失败', '离线配额已用完', '上传临时凭据已过期'])('非目录拒写的错误保留原目标：%s', (message) => {
  expect(writeDenied(message)).toBe(false)
})
