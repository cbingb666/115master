import { z } from 'zod'

const scalar = z.union([z.string(), z.number()])

const integerScore = z.union([
  z.number().int(),
  z.string().transform((value, ctx) => {
    const trimmed = value.trim()
    if (trimmed === '')
      return undefined
    const parsed = /^-?\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN
    if (!Number.isInteger(parsed)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: '评分必须为整数' })
      return z.NEVER
    }
    return parsed
  }),
])

/** Web category/get 的属性；size 为格式化文本，file_size 才是字节数。 */
export const FileInfoSchema = z.object({
  file_name: z.string().optional(),
  file_category: z.union([z.literal(0), z.literal(1), z.literal('0'), z.literal('1')]).transform(Number).optional(),
  file_size: scalar.optional(),
  size: z.string().optional(),
  count: scalar.optional(),
  folder_count: scalar.optional(),
  ptime: scalar.optional(),
  utime: scalar.optional(),
  open_time: scalar.optional(),
  pick_code: z.string().optional(),
  sha1: z.string().optional(),
  sha: z.string().optional(),
  score: integerScore.optional(),
  paths: z.array(z.object({ file_id: scalar.transform(String), file_name: z.string() })).optional(),
}).refine(data => data.file_name !== undefined || data.file_category !== undefined, '缺少文件属性')

/** 保留公共错误字段，仅在成功时解析属性，并兼容顶层与 data 两种响应。 */
export const FileInfoResponseSchema = z.object({ state: z.boolean() }).passthrough().transform((raw, ctx) => {
  if (!raw.state)
    return { ...raw, data: undefined }
  const result = FileInfoSchema.safeParse(raw.data ?? raw)
  if (!result.success) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: '文件属性响应无效' })
    return z.NEVER
  }
  return { ...raw, data: result.data }
})

/** 文件项 */
export const FilesItemSchema = z.object({
  fid: z.string(),
  uid: z.number(),
  aid: z.number(),
  cid: z.string(),
  n: z.string(),
  s: z.number(),
  t: z.string(),
  te: z.string(),
  ico: z.string(),
  sha: z.string(),
  pc: z.string().optional(),
  msta: z.number().optional(),
  fdes: z.string().optional(),
  is_v: z.number().optional(),
  is_m: z.number().optional(),
  score: integerScore.optional(),
}).passthrough()

/** 文件列表响应 */
export const FilesResponseSchema = z.object({
  state: z.boolean(),
  errNo: z.number().optional(),
  code: z.number().optional(),
  error: z.string().optional(),
  error_msg: z.string().optional(),
  count: z.number().optional(),
  file_count: z.number().optional(),
  folder_count: z.number().optional(),
  is_asc: z.number().optional(),
  order: z.string().optional(),
  fc_mix: z.number().optional(),
  offset: z.number().optional(),
  cur: z.number().optional(),
  data: z.array(FilesItemSchema).optional(),
  path: z.array(z.unknown()).optional(),
}).passthrough()
