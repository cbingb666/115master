import { z } from 'zod'
import { TRANSCODE_BATCH_LIMIT } from './constant.ts'

/** 下载结果 */
export const DownloadResultSchema = z.object({
  file_id: z.union([z.string(), z.number()]).transform(String).optional(),
  file_size: z.union([z.string(), z.number()]).optional(),
  sha1: z.string().optional(),
  url: z.object({
    url: z.string(),
    auth_cookie: z.object({
      expire: z.string(),
      name: z.string(),
      path: z.string(),
      value: z.string(),
    }).optional(),
  }),
})

/** Pro 下载响应 */
export const ProFilesAppChromeDownurlSchema = z.object({
  state: z.boolean(),
  data: z.string(),
  code: z.number().optional(),
  error: z.string().optional(),
  error_msg: z.string().optional(),
}).passthrough()

const TranscodeFileId = z.string().regex(/^\d+$/)

export const TranscodeBatchFileIdsSchema = z.array(TranscodeFileId).min(1).max(TRANSCODE_BATCH_LIMIT)

export const TranscodeSubmissionResponseSchema = z.object({
  state: z.union([z.boolean(), z.literal(0), z.literal(1)]),
  msg: z.string().nullish(),
  msg_code: z.union([z.number(), z.string()]).nullish(),
}).passthrough()

const TranscodeCandidateList = z.object({
  count: z.number().int().nonnegative(),
  data: z.union([z.array(TranscodeFileId), z.literal('')]).transform(data => data === '' ? [] : data).nullish(),
})

type TranscodeCandidates = z.output<typeof TranscodeSubmissionResponseSchema> & Partial<z.output<typeof TranscodeCandidateList>>

export const TranscodeCandidatesResponseSchema = TranscodeSubmissionResponseSchema.transform<TranscodeCandidates>((raw, ctx) => {
  if (!raw.state)
    return { ...raw, count: undefined, data: undefined }

  const parsed = TranscodeCandidateList.safeParse(raw)
  if (!parsed.success) {
    parsed.error.issues.forEach(issue => ctx.addIssue({ ...issue }))
    return z.NEVER
  }
  return { ...raw, ...parsed.data }
})
