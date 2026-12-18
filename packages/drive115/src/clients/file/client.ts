import type { Drive115Response } from '../../core/response.ts'
import type { HandleOptions } from '../base.ts'
import type { Req, Res } from './index.ts'
import { Drive115Error, Drive115ErrorCode } from '../../core/error.ts'
import { URL_115 } from '../../share/constant.ts'
import { BaseApiClient } from '../base.ts'
import { SCORE_FILES_BATCH_SIZE } from './req.ts'
import { DeleteVideoHistoryResponseSchema, FileInfoResponseSchema, VideoHistoryResponseSchema } from './schema.ts'

export interface GetFilesHistoryOptions {
  signal?: AbortSignal
}

export interface UpdateFilesHistoryOptions extends HandleOptions {
  keepalive?: boolean
  signal?: AbortSignal
}

function normalizeScoreFileIds(fileId: string | readonly string[]): string[] {
  const inputs = typeof fileId === 'string' ? [fileId] : fileId
  return inputs
    .flatMap(item => item.split(','))
    .map(id => id.trim())
    .filter(Boolean)
}

type ShortcutAction
  = | Req.SetShortcuts
    | (Req.SortShortcut & { op: 'sort' })
    | (Req.TopShortcut & { op: 'top' })

/**
 * 文件相关 API
 */
export class FileApiClient extends BaseApiClient {
  /** 文件/目录属性和服务端目录统计（不支持根目录）。 */
  async getFileInfo(params: Req.GetFileInfo, signal?: AbortSignal): Promise<Drive115Response<Res.FileInfo>> {
    return this.handle<Res.FileInfo>(
      this.fetchRequest.get(new URL('/category/get', URL_115.WEB_API).href, {
        params: { aid: 1, ...params },
        signal,
      }),
      FileInfoResponseSchema,
      { signal },
    )
  }

  /** 获取快捷入口列表 */
  async getShortcuts(params: Req.GetShortcuts = {}): Promise<Drive115Response<Res.GetShortcuts>> {
    return this.handle<Res.GetShortcuts>(
      this.fetchRequest.get(
        new URL('/category/shortcut', URL_115.WEB_API).href,
        {
          params: {
            offset: params.offset ?? 0,
            limit: params.limit ?? 115,
          },
        },
      ),
    )
  }

  /** 获取最近移动目标目录 */
  async getMoveTargets(params: Req.GetMoveTargets = {}): Promise<Drive115Response<Res.GetMoveTargets>> {
    return this.handle<Res.GetMoveTargets>(
      this.fetchRequest.get(
        new URL('/history/move_target_list', URL_115.WEB_API).href,
        {
          params: {
            aid: 1,
            cid: '0',
            max_size: '',
            offset: params.offset ?? 0,
            limit: params.limit ?? 50,
            show_dir: 1,
            o: '',
            asc: '',
            nf: 1,
            qid: 0,
            natsort: 1,
            source: '',
            format: 'json',
            type: '',
            search_value: '',
          },
        },
      ),
    )
  }

  /** 添加或取消快捷入口 */
  async setShortcuts(params: Req.SetShortcuts): Promise<Drive115Response<Res.SetShortcuts>> {
    return this.updateShortcut(params)
  }

  /** 重排快捷入口 */
  async sortShortcut(params: Req.SortShortcut): Promise<Drive115Response<Res.SetShortcuts>> {
    return this.updateShortcut({ ...params, op: 'sort' })
  }

  /** 置顶快捷入口 */
  async topShortcut(params: Req.TopShortcut): Promise<Drive115Response<Res.SetShortcuts>> {
    return this.updateShortcut({ ...params, op: 'top' })
  }

  /** 获取文件列表，主接口失败时回退到 APS 接口 */
  async getFilesWithFallback(params: Req.GetFiles, signal?: AbortSignal): Promise<Drive115Response<Res.Files>> {
    const primary = await this.handle<Res.Files>(this.getFilesRaw(params, signal), undefined, { signal })
    if (primary.state)
      return primary
    if (signal?.aborted)
      throw signal.reason ?? new DOMException('请求已取消', 'AbortError')

    if (this.deps.allowFileFallback?.(primary) === false)
      return primary

    const fallback = await this.handle<Res.Files>(
      this.apsGetNatsortFilesRaw(params, primary.order, primary.is_asc, signal),
      undefined,
      { signal },
    )
    if (fallback.state)
      return fallback

    throw new Drive115Error(
      `获取播放列表失败: ${JSON.stringify(fallback)}`,
      Drive115ErrorCode.Unknown,
    )
  }

  /** 获取文件列表 (以前老旧的文件夹需要使用它来获取) */
  async apsGetNatsortFiles(params: Req.GetFiles): Promise<Drive115Response<Res.Files>> {
    return this.handle<Res.Files>(this.apsGetNatsortFilesRaw(params))
  }

  /** 获取文件列表 */
  async getFiles(params: Req.GetFiles, signal?: AbortSignal): Promise<Drive115Response<Res.Files>> {
    return this.handle<Res.Files>(this.getFilesRaw(params, signal), undefined, { signal })
  }

  /** 获取播放列表 */
  async getPlaylist(cid: string, offset = 0): Promise<Drive115Response<Res.Files>> {
    const params: Req.GetFiles = {
      aid: 1,
      cid,
      offset,
      limit: 1150,
      show_dir: 0,
      nf: '',
      qid: 0,
      type: 4,
      source: '',
      format: 'json',
      is_q: '',
      is_share: '',
      r_all: 1,
      o: 'file_name',
      asc: 1,
      cur: 1,
      natsort: 1,
    }

    return this.getFilesWithFallback(params)
  }

  /** 仅列出 Web 视频历史事件，分页偏移量按原始行数推进。 */
  async getVideoHistory({ offset, limit }: Req.GetVideoHistory, signal?: AbortSignal): Promise<Drive115Response<Res.VideoHistory>> {
    return this.handle<Res.VideoHistory>(
      this.fetchRequest.get(new URL('/history/list', URL_115.WEB_API).href, {
        params: { type: 3, offset, limit },
        signal,
      }),
      VideoHistoryResponseSchema,
      { signal },
    )
  }

  /** 只删除指定的视频历史事件。id 对应 history/list 的 id，不能使用 file_id。 */
  async deleteVideoHistory(eventIds: readonly string[], signal?: AbortSignal) {
    signal?.throwIfAborted()
    const ids = Array.isArray(eventIds) ? [...new Set(eventIds)] : []
    if (!ids.length || ids.some(id => typeof id !== 'string' || !/^[1-9]\d*$/.test(id)))
      throw new Drive115Error('播放记录 ID 无效', Drive115ErrorCode.Unknown)

    return this.handle(
      this.fetchRequest.post(new URL('/history/delete', URL_115.WEB_API).href, {
        data: { id: ids.join(','), type: 3, with_file: 0 },
        signal,
      }),
      DeleteVideoHistoryResponseSchema,
      { signal },
    )
  }

  /** 获取单个文件的播放断点 */
  async getFilesHistory(
    params: Req.GetFilesHistory,
    options?: GetFilesHistoryOptions,
  ): Promise<Drive115Response<Res.FilesHistory>> {
    return this.handle<Res.FilesHistory>(
      this.fetchRequest.get(
        new URL('/files/history', URL_115.WEB_API).href,
        {
          params,
          ...(options?.signal !== undefined ? { signal: options.signal } : {}),
        },
      ),
      undefined,
      options,
    )
  }

  /** 更新播放历史 */
  async updateFilesHistory(
    data: Req.PostFilesHistory,
    options?: UpdateFilesHistoryOptions,
  ): Promise<Drive115Response<Res.FilesHistory>> {
    return this.handle<Res.FilesHistory>(
      this.fetchRequest.post(
        new URL('/files/history', URL_115.WEB_API).href,
        {
          data,
          ...(options?.keepalive !== undefined ? { keepalive: options.keepalive } : {}),
          ...(options?.signal !== undefined ? { signal: options.signal } : {}),
        },
      ),
      undefined,
      options,
    )
  }

  /** 设置文件收藏 */
  async starFiles(params: Req.FilesStar): Promise<Drive115Response<Res.FilesStar>> {
    return this.handle<Res.FilesStar>(
      this.fetchRequest.post(
        new URL('/files/star', URL_115.WEB_API).href,
        { data: params },
      ),
    )
  }

  /** 获取电影字幕 */
  async getMoviesSubtitle(params: Req.GetMoviesSubtitle): Promise<Drive115Response<Res.MoviesSubtitle>> {
    return this.handle<Res.MoviesSubtitle>(
      this.fetchRequest.get(
        new URL('/movies/subtitle', URL_115.WEB_API).href,
        { params },
      ),
    )
  }

  /** 获取文件信息 */
  async getFilesIndexInfo(params: Req.GetFilesIndexInfo = {}): Promise<Drive115Response<Res.FilesIndexInfo>> {
    return this.handle<Res.FilesIndexInfo>(
      this.fetchRequest.get(
        new URL('/files/index_info', URL_115.WEB_API).href,
        { params },
      ),
    )
  }

  /** 设置文件排序 */
  async setFilesOrder(params: Req.PostFilesOrder): Promise<Drive115Response<Res.PostFilesOrder>> {
    return this.handle<Res.PostFilesOrder>(
      this.fetchRequest.post(
        new URL('/files/order', URL_115.WEB_API).href,
        { data: params },
      ),
    )
  }

  /** 重命名文件 (批量) */
  async batchRenameFiles(params: Req.PostFilesBatchRename): Promise<Drive115Response<Res.PostFilesBatchRename>> {
    return this.handle<Res.PostFilesBatchRename>(
      this.fetchRequest.post(
        new URL('/files/batch_rename', URL_115.WEB_API).href,
        { data: params },
      ),
    )
  }

  /** 添加文件夹 */
  async addFolder(params: Req.PostFilesAdd): Promise<Drive115Response<Res.PostFilesAdd>> {
    return this.handle<Res.PostFilesAdd>(
      this.fetchRequest.post(
        new URL('/files/add', URL_115.WEB_API).href,
        { data: params },
      ),
    )
  }

  /** 删除文件 (移入回收站) */
  async deleteFiles(params: Req.PostRbDelete): Promise<Drive115Response<Res.PostRbDelete>> {
    return this.handle<Res.PostRbDelete>(
      this.fetchRequest.post(
        new URL('/rb/delete', URL_115.WEB_API).href,
        { data: params },
      ),
    )
  }

  /** 获取回收站列表 */
  async getRbList(params: Req.GetRbList): Promise<Drive115Response<Res.GetRbList>> {
    return this.handle<Res.GetRbList>(
      this.fetchRequest.get(
        new URL('/rb', URL_115.WEB_API).href,
        { params },
      ),
    )
  }

  /** 还原回收站文件 */
  async restoreRbFiles(params: Req.PostRbRevert): Promise<Drive115Response<Res.PostRbRevert>> {
    return this.handle<Res.PostRbRevert>(
      this.fetchRequest.post(
        new URL('/rb/revert', URL_115.WEB_API).href,
        { data: params },
      ),
    )
  }

  /** 彻底删除回收站文件 (需安全密钥) */
  async cleanRbFiles(params: Req.PostRbClean): Promise<Drive115Response<Res.PostRbClean>> {
    return this.handle<Res.PostRbClean>(
      this.fetchRequest.post(
        new URL('/rb/clean', URL_115.WEB_API).href,
        { data: params },
      ),
    )
  }

  /** 清空回收站 (需安全密钥) */
  async cleanAllRbFiles(params: Req.PostRbCleanAll): Promise<Drive115Response<Res.PostRbCleanAll>> {
    return this.handle<Res.PostRbCleanAll>(
      this.fetchRequest.post(
        new URL('/rb/clean', URL_115.WEB_API).href,
        { data: params },
      ),
    )
  }

  /** 获取回收站文件属性 */
  async getRbInfo(params: Req.GetRbInfo): Promise<Drive115Response<Res.GetRbInfo>> {
    return this.handle<Res.GetRbInfo>(
      this.fetchRequest.get(
        new URL('/rb/rb_info', URL_115.WEB_API).href,
        { params },
      ),
    )
  }

  /** 移动文件 */
  async moveFiles(params: Req.PostFilesMove): Promise<Drive115Response<Res.PostFilesMove>> {
    return this.handle<Res.PostFilesMove>(
      this.fetchRequest.post(
        new URL('/files/move', URL_115.WEB_API).href,
        { data: params },
      ),
    )
  }

  /** 获取移动进度 */
  async getFilesMoveProgress(params: Req.GetFilesMoveProgress): Promise<Drive115Response<Res.GetFilesMoveProgress>> {
    return this.handle<Res.GetFilesMoveProgress>(
      this.fetchRequest.get(
        new URL('/files/move_progress', URL_115.WEB_API).href,
        { params },
      ),
    )
  }

  /** 搜索 */
  async searchFiles(params: Req.GetFilesSearch, signal?: AbortSignal): Promise<Drive115Response<Res.GetFilesSearch>> {
    return this.handle<Res.GetFilesSearch>(
      this.fetchRequest.get(
        new URL('/files/search', URL_115.WEB_API).href,
        { params, signal },
      ),
      undefined,
      { signal },
    )
  }

  /** 置顶文件 */
  async topFiles(params: Req.PostFilesTop): Promise<Drive115Response<Res.PostFilesTop>> {
    return this.handle<Res.PostFilesTop>(
      this.fetchRequest.post(
        new URL('/files/top', URL_115.WEB_API).href,
        { data: params },
      ),
    )
  }

  async scoreFiles(params: Req.FilesScore, signal?: AbortSignal): Promise<Drive115Response<Res.FilesScore>> {
    const fileIds = normalizeScoreFileIds(params.file_id)
    if (fileIds.length === 0) {
      return this.guard(
        Promise.reject(new Drive115Error('至少需要提供一个文件或目录 ID', Drive115ErrorCode.Unknown)),
      )
    }

    const url = new URL('/files/score', URL_115.WEB_API).href
    let index = 0
    let response: Drive115Response<Res.FilesScore>

    do {
      if (signal?.aborted)
        throw signal.reason ?? new DOMException('请求已取消', 'AbortError')

      const batch = fileIds.slice(index, index + SCORE_FILES_BATCH_SIZE)
      response = await this.handle<Res.FilesScore>(
        this.fetchRequest.post(url, {
          data: {
            file_id: batch.join(','),
            score: params.score,
          },
          ...(signal ? { signal } : {}),
        }),
        undefined,
        { signal },
      )
      if (!response.state)
        return response
      index += SCORE_FILES_BATCH_SIZE
    } while (index < fileIds.length)

    return response
  }

  private async updateShortcut(params: ShortcutAction): Promise<Drive115Response<Res.SetShortcuts>> {
    return this.handle<Res.SetShortcuts>(
      this.fetchRequest.post(
        new URL('/category/shortcut', URL_115.WEB_API).href,
        { data: params },
      ),
    )
  }

  private async apsGetNatsortFilesRaw(
    params: Req.GetFiles,
    order?: string,
    isAsc?: number,
    signal?: AbortSignal,
  ) {
    return this.fetchRequest.get(
      new URL('/natsort/files.php', URL_115.APS).href,
      {
        signal,
        params: {
          ...params,
          ...(order !== undefined && { o: order }),
          ...(isAsc !== undefined && { asc: isAsc }),
        },
      },
    )
  }

  private async getFilesRaw(params: Req.GetFiles, signal?: AbortSignal) {
    return this.fetchRequest.get(
      new URL('/files', URL_115.WEB_API).href,
      { params, signal },
    )
  }
}
