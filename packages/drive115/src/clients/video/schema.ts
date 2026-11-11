import { z } from 'zod'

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
