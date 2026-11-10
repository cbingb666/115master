import type { Session } from './session.ts'
import { randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { failure, success } from './results.ts'
import { runWithSignal } from './runtime/nodeRequest.ts'

export type ProtectedOperation
  = | { kind: 'trash_delete', ids: string[] }
    | { kind: 'trash_empty' }
    | { kind: 'archive_extract', pick_code: string }

interface PendingOperation {
  id: string
  token: string
  operation: ProtectedOperation
  epoch: string | undefined
  expires: number
  status: 'pending' | 'running' | 'complete' | 'cancelled'
  result?: ReturnType<typeof success> | ReturnType<typeof failure>
}

/** Passwords exist only during an explicitly confirmed local HTTP request. */
export class ProtectedOperations {
  private pending = new Map<string, PendingOperation>()

  constructor(private session: Session) {}

  clear() { this.pending.clear() }

  async create(operation: ProtectedOperation, base: string) {
    this.prune()
    const item: PendingOperation = {
      id: randomUUID(),
      token: randomBytes(32).toString('base64url'),
      operation: structuredClone(operation),
      epoch: await this.session.store.loginEpoch(),
      expires: Date.now() + 5 * 60_000,
      status: 'pending',
    }
    this.pending.set(item.id, item)
    return { status: 'pending', operationId: item.id, url: `${base}/#operation=${item.token}`, expiresInSeconds: 300, message: '请在本机打开链接，核对操作并输入密码。使用 operation_status 查询结果；不要向聊天提供密码。' }
  }

  status(id: string) {
    this.prune()
    const item = this.pending.get(id)
    if (!item)
      return { status: 'expired', message: '请求已过期或已撤销；执行结果未知时请先核对网盘。' }
    return { status: item.status, ...(item.result ? { response: item.result } : {}) }
  }

  describe(token: string) {
    const item = this.find(token)
    return { operation: item.operation, status: item.status }
  }

  cancel(token: string) {
    const item = this.find(token)
    if (item.status !== 'pending')
      throw new Error('请求已使用')
    item.status = 'cancelled'
    return { status: item.status }
  }

  async submit(token: string, input: unknown, signal: AbortSignal) {
    const item = this.find(token)
    if (item.status !== 'pending')
      throw new Error('请求已使用')
    const schema = item.operation.kind === 'archive_extract'
      ? z.string().min(1).max(4096)
      : z.string().regex(/^\d{6}$/)
    const { password } = z.object({ password: schema }).strict().parse(input)
    // Consume before any await. Failure must never automatically replay a destructive request.
    item.status = 'running'
    try {
      item.result = await this.session.business(async () => {
        signal.throwIfAborted()
        if (this.pending.get(item.id) !== item || item.expires <= Date.now()
          || await this.session.store.loginEpoch() !== item.epoch) {
          throw new Error('会话已改变，请重新发起操作')
        }
        await this.session.reload()
        if (await this.session.store.loginEpoch() !== item.epoch)
          throw new Error('会话已改变，请重新发起操作')
        const drive = this.session.drive
        const result = await runWithSignal(signal, () => {
          switch (item.operation.kind) {
            case 'trash_delete':
              return drive.file.cleanRbFiles({ ...Object.fromEntries(item.operation.ids.map((id, index) => [`rid[${index}]`, id])), password })
            case 'trash_empty': return drive.file.cleanAllRbFiles({ password })
            case 'archive_extract': return drive.extract.startExtract({ pick_code: item.operation.pick_code, secret: password })
          }
        })
        return success(result)
      }, true, signal)
    }
    catch (error) {
      item.result = failure(error)
    }
    item.status = 'complete'
    return { status: item.status, response: item.result }
  }

  private find(token: string) {
    this.prune()
    const item = [...this.pending.values()].find(item => item.token === token)
    if (!item)
      throw new Error('请求已过期或已撤销')
    return item
  }

  private prune() {
    for (const [id, item] of this.pending) {
      if (item.expires <= Date.now())
        this.pending.delete(id)
    }
  }
}
