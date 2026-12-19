import { Core } from '@115master/drive115'

export function isTransferInterruption(code: number) {
  const action = Core.decideAction(code, false)
  return action === 'relogin' || action === 'verify' || code === Core.Drive115ErrorCode.NetworkError || code === Core.Drive115ErrorCode.RateLimited
}

export function writeDenied(message: string, code?: number) {
  if (code !== undefined && isTransferInterruption(code))
    return false
  return /无权写入|无写入?权限|无权保存|没有写入?权限|没有权限写入|permission denied|read[ -]only/i.test(message)
    || /(?:目录|文件夹)(?:为?只读|权限不足|无权|没有权限|不可写|禁止写入|不存在|(?:已被?|被)(?:删除|移入回收站|禁止写入))/.test(message)
    || /(?:无权|无权限|没有权限).{0,6}(?:目录|文件夹)/.test(message)
}
