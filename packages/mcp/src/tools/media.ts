import type { BusinessToolContext } from './definition.ts'
import { Api } from '@115master/drive115'
import { z } from 'zod'
import { create, defineTool, readOnly } from './definition.ts'
import { bit, id, ids, json, nonemptyText, pagination, pickcode, positiveInteger, sorting } from './schemas.ts'

const byPickcode = z.strictObject({ pickcode })
const byArchive = z.strictObject({ pick_code: pickcode })
const transcodeFile = byPickcode.extend({
  sha1: z.string().regex(/^[a-f0-9]{40}$/i).describe('SHA-1 of the video, returned by video_info'),
})

export function mediaTools(context: BusinessToolContext) {
  return [
    defineTool({
      name: 'files_download',
      description: 'Get a download link for the original file, with compatibility fallback.',
      ...readOnly,
      inputSchema: byPickcode,
      run: async ({ pickcode }) => context.download(await context.drive.video.getFileDownloadUrl(pickcode)),
    }),
    defineTool({
      name: 'files_download_web',
      description: 'Get an original file download link using the standard web endpoint, subject to its size limit.',
      ...readOnly,
      inputSchema: byPickcode,
      run: async ({ pickcode }) => context.download(await context.drive.video.webApiFilesDownload(pickcode)),
    }),
    defineTool({
      name: 'files_download_pro',
      description: 'Get an original file download link using the Pro endpoint.',
      ...readOnly,
      inputSchema: byPickcode,
      run: async ({ pickcode }) => context.download(await context.drive.video.proPostAppChromeDownurl(pickcode)),
    }),
    defineTool({
      name: 'video_info',
      description: 'Get video metadata, including duration, dimensions and available qualities.',
      ...readOnly,
      inputSchema: byPickcode.extend({ share_id: id.default('0'), local: z.literal(['0', '1']).default('1') }),
      run: (input, signal) => context.drive.video.getFilesVideo(input, signal),
    }),
    defineTool({
      name: 'video_streams',
      description: 'List HLS stream variants for a video by its pickcode.',
      ...readOnly,
      inputSchema: byPickcode,
      run: ({ pickcode }) => context.drive.video.getM3u8(pickcode),
    }),
    defineTool({
      name: 'video_transcode_candidates',
      description: 'Find videos awaiting transcoding in the same directory as the given video. The response includes the total count and any file IDs available for batch acceleration.',
      ...readOnly,
      inputSchema: byPickcode,
      run: ({ pickcode }, signal) => context.drive.video.getTranscodeCandidates({ pick_code: pickcode }, signal),
    }),
    defineTool({
      name: 'video_transcode_accelerate',
      description: 'Submit VIP acceleration for one video awaiting transcoding.',
      ...create,
      inputSchema: transcodeFile,
      run: (input, signal) => context.drive.video.accelerateTranscode({ ...input, op: 'vip_push' }, signal),
    }),
    defineTool({
      name: 'video_transcode_accelerate_paid',
      description: 'Spend 100 maple coins to accelerate transcoding for one video.',
      ...create,
      destructive: true,
      inputSchema: transcodeFile,
      run: (input, signal) => context.drive.video.accelerateTranscode({ ...input, op: 'pay_push' }, signal),
    }),
    defineTool({
      name: 'video_transcode_accelerate_batch',
      description: 'Submit VIP acceleration for selected videos awaiting transcoding in one directory.',
      ...create,
      inputSchema: z.strictObject({
        file_ids: ids.max(Api.VideoApi.CONSTANT.TRANSCODE_BATCH_LIMIT).describe('File IDs from video_transcode_candidates'),
      }),
      run: (input, signal) => context.drive.video.batchAccelerateTranscode(input, signal),
    }),
    defineTool({
      name: 'images_list',
      description: 'List images around an image in the given directory.',
      ...readOnly,
      inputSchema: z.strictObject({
        ...pagination,
        ...sorting,
        cid: id,
        file_id: id,
        next: bit,
        format: json.optional(),
      }),
      run: input => context.drive.image.getFilesImglist(input),
    }),
    defineTool({
      name: 'images_list_pro',
      description: 'List images in a directory using the Pro endpoint.',
      ...readOnly,
      inputSchema: z.strictObject({ ...pagination, ...sorting, cid: id, cur: bit.optional() }),
      run: input => context.drive.image.getAndroidFilesImglist(input),
    }),
    defineTool({
      name: 'images_info',
      description: 'Get image metadata and URLs by its pickcode.',
      ...readOnly,
      inputSchema: byPickcode,
      run: input => context.drive.image.getFilesImage(input),
    }),
    defineTool({
      name: 'archive_status',
      description: 'Check the status and progress of archive extraction.',
      ...readOnly,
      inputSchema: byArchive,
      run: ({ pick_code }) => context.drive.extract.getExtractStatus(pick_code),
    }),
    defineTool({
      name: 'archive_extract',
      description: 'Start opening an archive. Set passwordRequired to enter a password on a local page; never send passwords to MCP. Query operation_status for the pending operation result.',
      ...create,
      inputSchema: byArchive.extend({ passwordRequired: z.boolean().default(false) }),
      run: ({ pick_code, passwordRequired }) => passwordRequired
        ? context.authorize({ kind: 'archive_extract', pick_code })
        : context.drive.extract.startExtract({ pick_code }),
    }),
    defineTool({
      name: 'archive_list',
      description: 'List files in an opened archive directory with cursor pagination.',
      ...readOnly,
      inputSchema: byArchive.extend({
        file_name: z.string().default('').describe('Relative directory path inside the archive'),
        paths: z.literal('文件').default('文件'),
        next_marker: z.string().default(''),
        page_count: positiveInteger.max(999).default(100),
      }),
      run: input => context.drive.extract.getExtractInfo(input),
    }),
    defineTool({
      name: 'archive_save_files',
      description: 'Save selected files or folders from an opened archive to a drive directory.',
      ...create,
      inputSchema: byArchive.extend({
        extract_file: z.array(nonemptyText).optional(),
        extract_dir: z.array(nonemptyText).optional(),
        to_pid: id,
        paths: nonemptyText.default('文件').describe('Current archive path, starting with 文件/ for a subdirectory'),
      }).refine(input => Boolean(input.extract_file?.length || input.extract_dir?.length), {
        message: 'Select at least one archive file or folder',
        path: ['extract_file'],
      }),
      run: input => context.drive.extract.addExtractFile(input),
    }),
    defineTool({
      name: 'archive_save_progress',
      description: 'Check progress of saving files from an archive to the drive.',
      ...readOnly,
      inputSchema: z.strictObject({ extract_id: nonemptyText }),
      run: input => context.drive.extract.getAddExtractProgress(input),
    }),
    defineTool({
      name: 'archive_folder_contents',
      description: 'List the expanded contents of a folder inside an opened archive.',
      ...readOnly,
      inputSchema: byArchive.extend({ full_dir_name: nonemptyText }),
      run: input => context.drive.extract.getExtractFolders(input),
    }),
    defineTool({
      name: 'archive_verify_count',
      description: 'Check whether an archive file selection is within the service limit.',
      ...readOnly,
      inputSchema: byArchive.extend({
        full_dir_name: z.string().describe('Comma-separated directory paths inside the archive'),
        full_file_name: z.string().describe('Comma-separated file paths inside the archive'),
      }),
      run: input => context.drive.extract.verifyExtractCount(input),
    }),
    defineTool({
      name: 'archive_download_file',
      description: 'Get a download link for a file inside an opened archive.',
      ...readOnly,
      inputSchema: byArchive.extend({ full_name: nonemptyText.describe('Full file path inside the archive') }),
      run: async (input) => {
        const { state, data, code } = await context.drive.extract.getExtractDownFile({ ...input, dl: 1 })
        if (!state)
          return { state: false, code, message: '压缩包内文件下载失败' }
        const url = data?.url || data?.file_url_302
        if (!url)
          throw new Error('压缩包内文件缺少下载地址')
        return context.download({ url: { url } })
      },
    }),
  ]
}
