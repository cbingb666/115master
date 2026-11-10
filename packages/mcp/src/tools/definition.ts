import type { Api, Drive115 } from '@115master/drive115'
import type { z } from 'zod'
import type { ProtectedOperation } from '../protectedOperations.ts'

export interface UploadInput {
  path: string
  cid: string
  resumeId?: string
}

export interface BusinessToolContext {
  drive: Drive115
  authorize: (operation: ProtectedOperation) => Promise<unknown>
  upload: (input: UploadInput, signal?: AbortSignal) => Promise<unknown>
  download: (result: Api.VideoApi.Model.DownloadResult) => Promise<unknown>
}

export interface BusinessTool {
  name: string
  description: string
  inputSchema: z.ZodObject
  readOnly: boolean
  destructive: boolean
  idempotent: boolean
  run: (input: unknown, signal?: AbortSignal) => Promise<unknown>
}

export const readOnly = { readOnly: true, destructive: false, idempotent: true }
export const create = { readOnly: false, destructive: false, idempotent: false }
export const update = { readOnly: false, destructive: false, idempotent: true }
export const remove = { readOnly: false, destructive: true, idempotent: false }

export function defineTool<S extends z.ZodObject>(definition: Omit<BusinessTool, 'inputSchema' | 'run'> & {
  inputSchema: S
  run: (input: z.output<S>, signal?: AbortSignal) => Promise<unknown>
}): BusinessTool {
  return {
    ...definition,
    async run(input = {}, signal) {
      signal?.throwIfAborted()
      return definition.run(definition.inputSchema.parse(input), signal)
    },
  }
}
