import type { Api, Drive115 } from '@115master/drive115'
import type { BusinessToolContext } from './definition.ts'
import { Core } from '@115master/drive115'
import { z } from 'zod'
import { create, defineTool, readOnly, remove } from './definition.ts'
import { bit, empty, id, indexed, nonemptyText, nonnegativeInteger, pageLimit, positiveInteger } from './schemas.ts'

const taskPage = z.strictObject({ page: positiveInteger.optional() })
const taskUrl = z.url({ protocol: /^(?:https?|ftp|magnet|ed2k|thunder)$/i })

async function offlineSign(drive: Drive115, signal?: AbortSignal): Promise<Api.OfflineApi.Req.OfflineSign> {
  const result = await drive.offline.getOfflineSpace()
  signal?.throwIfAborted()
  if (!result.state)
    throw new Core.Drive115Error('Could not authorize the cloud download operation.', result.code)
  if (typeof result.sign !== 'string' || !result.sign || !Number.isSafeInteger(result.time))
    throw new Core.Drive115Error('The cloud download service did not return a valid signature.', Core.Drive115ErrorCode.DecodeError)
  return { sign: result.sign, time: result.time }
}

export function offlineTools(context: BusinessToolContext) {
  return [
    defineTool({
      name: 'offline_space',
      description: 'Get information about cloud download storage and its limits.',
      ...readOnly,
      inputSchema: empty,
      async run() {
        const { state, code, data, limit, size } = await context.drive.offline.getOfflineSpace()
        return { state, code, data, limit, size }
      },
    }),
    defineTool({
      name: 'offline_quota',
      description: 'Get the cloud download quota and package details.',
      ...readOnly,
      inputSchema: empty,
      run: () => context.drive.offline.getOfflineGetQuotaPackageInfo(),
    }),
    defineTool({
      name: 'offline_paths',
      description: 'List default destination directories for cloud downloads.',
      ...readOnly,
      inputSchema: z.strictObject({ limit: pageLimit.optional() }),
      run: input => context.drive.offline.getOfflineDownloadPath(input),
    }),
    defineTool({
      name: 'offline_tasks',
      description: 'List cloud download tasks and their status.',
      ...readOnly,
      inputSchema: taskPage,
      run: input => context.drive.offline.getOfflineTaskLists(input),
    }),
    defineTool({
      name: 'offline_tasks_legacy',
      description: 'List cloud download tasks via the legacy signed endpoint.',
      ...readOnly,
      inputSchema: taskPage,
      async run(input, signal) {
        const { drive } = context
        return drive.offline.postOfflineTaskLists({ ...input, ...await offlineSign(drive, signal) })
      },
    }),
    defineTool({
      name: 'offline_add_url',
      description: 'Create a cloud download task for a URL or magnet link.',
      ...create,
      inputSchema: z.strictObject({ url: taskUrl, wp_path_id: id.describe('Destination directory ID') }),
      run: input => context.drive.offline.postOfflineAddUrl(input),
    }),
    defineTool({
      name: 'offline_add_urls',
      description: 'Create several cloud download tasks in the same directory.',
      ...create,
      inputSchema: z.strictObject({ urls: z.array(taskUrl).nonempty(), wp_path_id: id.describe('Destination directory ID') }),
      run: ({ urls, wp_path_id }) => context.drive.offline.postOfflineAddUrls({ wp_path_id, ...indexed('url', urls) }),
    }),
    defineTool({
      name: 'offline_torrent_info',
      description: 'Inspect the files inside a torrent already uploaded to the drive. Supply the SHA-1 of the torrent file itself.',
      ...readOnly,
      inputSchema: z.strictObject({ sha1: z.string().regex(/^[0-9a-f]{40}$/i) }),
      run: input => context.drive.offline.getOfflineTorrent(input),
    }),
    defineTool({
      name: 'offline_add_torrent',
      description: 'Create a cloud download task for the selected files in a parsed torrent.',
      ...create,
      inputSchema: z.strictObject({
        info_hash: nonemptyText,
        wanted: z.array(nonnegativeInteger).nonempty().describe('Zero-based indices from the torrent file list'),
        wp_path_id: id.optional().describe('Destination parent directory ID'),
        savepath: z.string().describe('Relative path under the destination directory'),
      }),
      run: ({ wanted, ...input }) => context.drive.offline.postOfflineAddTaskBt({ ...input, wanted: wanted.join(',') }),
    }),
    defineTool({
      name: 'offline_delete_tasks',
      description: 'Delete cloud download tasks by info hash, optionally deleting their files too.',
      ...remove,
      inputSchema: z.strictObject({
        hashes: z.array(nonemptyText).nonempty(),
        flag: bit.default(0).describe('Use 1 to also delete downloaded files'),
      }),
      async run({ hashes, flag }, signal) {
        const { drive } = context
        return drive.offline.postOfflineTaskDel({
          ...await offlineSign(drive, signal),
          ...indexed('hash', hashes),
          flag,
        })
      },
    }),
    defineTool({
      name: 'offline_clear_tasks',
      description: 'Clear cloud download tasks by status. Use 0 for all, 1 for completed, or 2 for failed.',
      ...remove,
      inputSchema: z.strictObject({ flag: nonnegativeInteger }),
      async run(input, signal) {
        const { drive } = context
        return drive.offline.postOfflineTaskClear({ ...input, ...await offlineSign(drive, signal) })
      },
    }),
  ]
}
