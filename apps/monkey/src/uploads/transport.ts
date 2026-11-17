import type { Api } from '@115master/drive115'
import { Api as DriveApi } from '@115master/drive115'

type UploadOptions = Omit<ConstructorParameters<typeof DriveApi.UploadApi.MultipartUpload>[0], 'client'>
type ResumeOptions = Parameters<typeof DriveApi.UploadApi.MultipartUpload.resume>[3]
export type UploadHandle = Pick<Api.UploadApi.MultipartUpload, 'start' | 'pause' | 'abort' | 'state' | 'session'>
export type UploadInput
  = | { kind: 'new', options: UploadOptions }
    | { kind: 'resume', session: Api.UploadApi.UploadSession, source: Api.UploadApi.FileSource, options?: ResumeOptions }
export interface UploadTransport {
  open: (input: UploadInput) => Promise<UploadHandle>
  confirm: (session: Api.UploadApi.UploadSession, signal?: AbortSignal) => ReturnType<typeof DriveApi.UploadApi.MultipartUpload.confirm>
}

export function createUploadTransport(client: Api.UploadApiClient): UploadTransport {
  return {
    open: async input => input.kind === 'new'
      ? new DriveApi.UploadApi.MultipartUpload({ ...input.options, client })
      : DriveApi.UploadApi.MultipartUpload.resume(input.session, input.source, client, input.options),
    confirm: (session, signal) => DriveApi.UploadApi.MultipartUpload.confirm(session, client, signal),
  }
}
