import { z } from 'zod'

const scalar = z.union([z.string(), z.number()])
const fileId = z.union([z.string().regex(/^\d+$/), z.int().nonnegative()]).transform(String)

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
const fileAttributes = z.object({
  file_id: fileId.optional(),
  aid: z.unknown().optional(),
  user_id: z.unknown().optional(),
  hidden: z.unknown().optional(),
  is_private: z.unknown().optional(),
  is_hidden: z.unknown().optional(),
  is_hide: z.unknown().optional(),
  hide: z.unknown().optional(),
  is_secret: z.unknown().optional(),
  owner_id: z.unknown().optional(),
  file_user_id: z.unknown().optional(),
  file_uid: z.unknown().optional(),
  area_id: z.unknown().optional(),
  file_aid: z.unknown().optional(),
  file_area_id: z.unknown().optional(),
  is_shared: z.unknown().optional(),
  is_from_share: z.unknown().optional(),
  is_share_file: z.unknown().optional(),
  share: z.unknown().optional(),
  share_uid: z.unknown().optional(),
  share_type: z.unknown().optional(),
  share_code: z.unknown().optional(),
  is_share: z.unknown().optional(),
  share_id: z.unknown().optional(),
  parent_id: fileId.optional(),
  availability_state: z.literal([0, 1, 2, 3, '0', '1', '2', '3']).transform(Number).optional(),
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
  paths: z.array(z.object({ file_id: fileId, file_name: z.string() })).optional(),
})
const privateIdentity = fileAttributes.pick({
  file_id: true,
  pick_code: true,
  user_id: true,
  owner_id: true,
  file_user_id: true,
  file_uid: true,
  hidden: true,
  is_hidden: true,
  is_private: true,
}).required({ file_id: true, pick_code: true })
export const FileInfoSchema = fileAttributes.refine(data => data.file_name !== undefined || data.file_category !== undefined || !!data.availability_state, '缺少文件属性')

/** 保留公共错误字段，仅在成功时解析属性，并兼容顶层与 data 两种响应。 */
export const FileInfoResponseSchema = z.object({ state: z.boolean() }).passthrough().transform((raw, ctx) => {
  /** 属性缺损或拒绝时仍传递明确的撤销信号，不能把它降级为可沿用旧内容的解析失败。 */
  const restricted = [raw, raw.data].some((value) => {
    if (!value || typeof value !== 'object')
      return false
    const data = value as Record<string, unknown>
    return [data.hidden, data.is_hidden, data.is_private].some(v => v === true || v === 1 || v === '1')
  })
  if (!raw.state)
    return { ...raw, ...(restricted && { hidden: true }), data: undefined }
  const result = FileInfoSchema.safeParse(raw.data ?? raw)
  if (!result.success) {
    if (restricted)
      return { ...raw, hidden: true, data: privateIdentity.safeParse(raw.data ?? raw).data }
    /** 仅标识明确成功且只损坏非身份属性的回包。字段值不进入错误信息。 */
    const fileMetadataOnly = result.error.issues.every(issue => ['size', 'file_size', 'score', 'ptime', 'utime', 'open_time', 'count', 'folder_count', 'sha', 'sha1'].includes(String(issue.path[0])))
      && [raw, raw.data].every((value) => {
        if (value === undefined)
          return true
        if (!value || typeof value !== 'object')
          return false
        const row = value as Record<string, unknown>
        return (row.state === undefined || row.state === true)
          && [row.aid, row.area_id, row.file_aid, row.file_area_id].every(area => area === undefined || area === 1 || area === '1')
          && [row.code, row.errNo, row.errcode, row.msg_code, row.hidden, row.is_private, row.is_hidden, row.is_secret, row.is_hide, row.hide, row.share_id, row.is_share, row.is_shared, row.share, row.is_from_share, row.is_share_file]
            .every(flag => flag === undefined || flag === 0 || flag === '0')
            && [row.user_id, row.owner_id, row.file_user_id, row.file_uid, row.share_uid, row.share_type, row.share_code, row.error, row.error_msg, row.msg, row.message].every(field => field === undefined)
      })
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: '文件属性响应无效', params: { fileMetadataOnly } })
    return z.NEVER
  }
  return { ...raw, data: result.data }
})

export const DeleteVideoHistoryResponseSchema = z.object({
  state: z.boolean(),
  errno: scalar.optional(),
})

export const VideoHistoryResponseSchema = z.object({
  state: z.boolean(),
  hidden: z.unknown().optional(),
  is_private: z.unknown().optional(),
  is_hidden: z.unknown().optional(),
  data: z.object({
    is_private: z.unknown().optional(),
    is_hidden: z.unknown().optional(),
    hidden: z.unknown().optional(),
    enabled: z.unknown().optional(),
    list: z.array(z.unknown()).nullish(),
    total: scalar.nullish(),
  }).optional(),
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
