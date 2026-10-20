import { z } from 'zod'
import { Drive115Error, Drive115ErrorCode } from '../../core/error.ts'

const Numeric = z.union([z.number(), z.string().regex(/^-?\d+$/).transform(Number)])
const Size = Numeric.pipe(z.number().finite().nonnegative())

const Torrent = z.object({
  info_hash: z.string().min(1),
  torrent_name: z.string().min(1),
  file_size: Size.optional(),
  file_count: Numeric.pipe(z.number().int().nonnegative()).optional(),
  torrent_filelist_web: z.array(z.object({
    path: z.string().min(1),
    size: Size,
    wanted: Numeric.pipe(z.union([z.literal(-1), z.literal(0), z.literal(1)])),
  }).passthrough()).nonempty(),
}).passthrough()

/** 失败响应交由统一错误边界处理；成功响应的原始文件顺序必须完整保留。 */
export function parseTorrent(raw: unknown) {
  if (!raw || typeof raw !== 'object' || !('state' in raw) || !raw.state)
    return raw
  const result = Torrent.safeParse(raw)
  if (!result.success)
    throw new Drive115Error('种子解析响应无效，请重新解析', Drive115ErrorCode.DecodeError, { cause: result.error })
  return {
    ...result.data,
    file_count: result.data.file_count ?? result.data.torrent_filelist_web.length,
    file_size: result.data.file_size ?? result.data.torrent_filelist_web.reduce((total, file) => total + file.size, 0),
  }
}
