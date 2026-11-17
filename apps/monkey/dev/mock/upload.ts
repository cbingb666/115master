import type { Api } from '@115master/drive115'
import type { UploadHandle, UploadInput, UploadTransport } from '../../src/uploads/transport'
import type { MockWorld } from './world'
import { Api as DriveApi } from '@115master/drive115'
import { randomUUID } from '../../src/utils/randomUUID'

type Session = Api.UploadApi.UploadSession
type Result = Awaited<ReturnType<UploadHandle['start']>>
type Options = Extract<UploadInput, { kind: 'new' }>['options']

function delay(milliseconds: number, signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>
    const abort = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, milliseconds)
    signal.addEventListener('abort', abort, { once: true })
  })
}

export function createMockUploadTransport(world: MockWorld): UploadTransport {
  const pending = new Map<string, { source: Api.UploadApi.FileSource, session: Session }>()
  const registered = new Map<string, Result>()
  const failed = new Set<string>()

  const confirm: UploadTransport['confirm'] = async (session, signal) => {
    signal?.throwIfAborted()
    const existing = registered.get(session.uploadId)
    if (existing)
      return existing
    const entry = pending.get(session.uploadId)
    if (session.phase === 'uploading' || !entry)
      return null
    const bytes = await entry.source.read(0, session.filesize)
    signal?.throwIfAborted()
    const file = new File([new Uint8Array(bytes)], session.filename)
    const node = world.addUploadedFile({ parentId: session.target.slice('U_1_'.length), file, sha1: session.sha1 })
    const result = { pickcode: node.pickcode, sha1: session.sha1, instant: false }
    registered.set(session.uploadId, result)
    pending.delete(session.uploadId)
    return result
  }

  return {
    confirm,
    async open(input) {
      const options: Options = input.kind === 'new' ? input.options : { ...input.session, source: input.source, ...input.options }
      let session: Session | null = input.kind === 'resume' ? structuredClone(input.session) : null
      let state: Api.UploadApi.UploadState = input.kind === 'resume' ? 'paused' : 'idle'
      let controller = new AbortController()
      let running: Promise<Result> | undefined
      const change = (value: Api.UploadApi.UploadState) => {
        state = value
        options.onState?.(value)
      }
      const checkpoint = async () => {
        if (session)
          await options.onCheckpoint?.(structuredClone(session))
      }
      const run = async (): Promise<Result> => {
        const signal = controller.signal
        if (session?.phase === 'completed') {
          const result = await confirm(session, signal)
          if (!result)
            throw new Error('本地上传记录已重置，请重新添加文件')
          change('completed')
          return result
        }
        change('hashing')
        const sha1 = await DriveApi.UploadApi.MultipartUpload.fingerprint(options.source, signal, options.onProgress)
        if ((session && session.sha1 !== sha1) || (options.expectedSha1 && options.expectedSha1 !== sha1))
          throw new Error('所选文件内容与原上传文件不一致')
        await options.onFingerprint?.(sha1)
        signal.throwIfAborted()
        if (!session) {
          const id = randomUUID()
          session = {
            version: 1,
            filename: options.filename,
            filesize: options.source.size,
            userid: options.userid,
            target: options.target,
            sha1,
            bucket: 'local-mock',
            object: id,
            pickcode: `mock-upload-${id}`,
            callback: { callback: '', callback_var: '' },
            uploadId: id,
            partSize: Math.max(1, Math.ceil(options.source.size / 12)),
            parts: [],
            phase: 'uploading',
          }
        }
        pending.set(session.uploadId, { source: options.source, session })
        await checkpoint()
        signal.throwIfAborted()
        change('uploading')
        let completed = session.parts.reduce((sum, part) => sum + part.size, 0)
        while (completed < session.filesize || !session.parts.length) {
          await delay(world.scenario === 'slow' ? 500 : 150, signal)
          if (session.filename.startsWith('[fail]') && !failed.has(session.uploadId)) {
            failed.add(session.uploadId)
            throw new Error('模拟上传中断，可以点击重试继续')
          }
          const size = Math.min(session.partSize, session.filesize - completed)
          session.parts.push({ partNumber: session.parts.length + 1, size, etag: 'local-mock' })
          completed += size
          await checkpoint()
          signal.throwIfAborted()
          options.onProgress?.({ completed, total: session.filesize, percent: session.filesize ? completed / session.filesize * 100 : 100 })
        }
        change('registering')
        session.phase = 'registering'
        await checkpoint()
        await delay(150, signal)
        const result = await confirm(session, signal)
        if (!result)
          throw new Error('本地上传登记失败')
        session.phase = 'completed'
        session.pickcode = result.pickcode
        await checkpoint()
        change('completed')
        return result
      }
      return {
        get state() { return state },
        get session() { return session ? structuredClone(session) : null },
        start() {
          if (running || state === 'completed' || state === 'aborted')
            return Promise.reject(new Error('任务不能重复启动'))
          controller = new AbortController()
          running = run().catch((error) => {
            change(controller.signal.aborted ? 'paused' : 'failed')
            throw error
          }).finally(() => { running = undefined })
          return running
        },
        async pause() {
          controller.abort()
          await running?.catch(() => undefined)
          if (state !== 'completed' && state !== 'aborted')
            change('paused')
        },
        async abort() {
          controller.abort()
          await running?.catch(() => undefined)
          if (session) {
            const result = registered.get(session.uploadId)
            if (result) {
              session.phase = 'completed'
              session.pickcode = result.pickcode
              change('completed')
              return
            }
            pending.delete(session.uploadId)
          }
          change('aborted')
        },
      }
    },
  }
}
