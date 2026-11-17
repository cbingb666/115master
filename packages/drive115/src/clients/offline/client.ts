import type { Drive115Response } from '../../core/response.ts'
import type { Req, Res } from './index.ts'
import { URL_115 } from '../../share/constant.ts'
import { BaseApiClient } from '../base.ts'
import { parseTorrent } from './schema.ts'

/**
 * 离线下载（云下载）相关 API
 */
export class OfflineApiClient extends BaseApiClient {
  /** 获取离线空间 */
  async getOfflineSpace(data: Req.OfflineSpace = {}): Promise<Drive115Response<Res.OfflineSpace>> {
    return this.handle<Res.OfflineSpace>(
      this.fetchRequest.get(
        new URL('/web/lixian/space', URL_115.NORMAL).href,
        {
          params: {
            ct: 'lixian',
            ac: 'space',
            _: Date.now(),
          },
          data,
        },
      ).then(r => r.json()),
    )
  }

  /** 获取离线配额 */
  async getOfflineGetQuotaPackageInfo(data: Req.OfflineGetQuotaPackageInfo = {}): Promise<Drive115Response<Res.OfflineGetQuotaPackageInfo>> {
    return this.handle<Res.OfflineGetQuotaPackageInfo>(
      this.fetchRequest.get(
        new URL('/web/lixian', URL_115.NORMAL).href,
        {
          params: {
            ct: 'lixian',
            ac: 'get_quota_package_info',
          },
          data,
        },
      ).then(r => r.json()),
    )
  }

  /** 获取云下载默认保存目录 */
  async getOfflineDownloadPath(data: Req.OfflineDownloadPath = {}): Promise<Drive115Response<Res.OfflineDownloadPath>> {
    return this.handle<Res.OfflineDownloadPath>(
      this.fetchRequest.get(
        new URL('/offine/downpath', URL_115.WEB_API).href,
        {
          params: {
            limit: 1150,
            ...data,
          },
        },
      ).then(r => r.json()),
    )
  }

  /** 获取当前云下载任务列表（用于核对不确定的提交结果）。 */
  async getOfflineTaskLists(data: Pick<Req.OfflineTaskLists, 'page' | 'stat'> = {}): Promise<Drive115Response<Res.OfflineTaskLists>> {
    return this.handle<Res.OfflineTaskLists>(
      this.fetchRequest.get(
        new URL('/web/', URL_115.CLOUD_DOWNLOAD).href,
        {
          params: { ac: 'task_lists', page: 1, ...data },
          credentials: 'include',
        },
      ).then(r => r.json()),
    )
  }

  /** 获取离线任务列表（旧签名接口） */
  async postOfflineTaskLists(data: Req.OfflineTaskLists): Promise<Drive115Response<Res.OfflineTaskLists>> {
    return this.handle<Res.OfflineTaskLists>(
      this.fetchRequest.post(
        new URL('/web/lixian/', URL_115.NORMAL).href,
        {
          params: {
            ct: 'lixian',
            ac: 'task_lists',
          },
          data: {
            page: 1,
            ...data,
          },
          credentials: 'include',
        },
      ).then(r => r.json()),
    )
  }

  /** 添加单个离线任务 */
  async postOfflineAddUrl(data: Req.OfflineAddUrl): Promise<Drive115Response<Res.OfflineAddUrl>> {
    return this.handle<Res.OfflineAddUrl>(
      this.fetchRequest.post(
        new URL('/web/', URL_115.CLOUD_DOWNLOAD).href,
        {
          data: {
            ...data,
            ac: 'add_task_url',
          },
          credentials: 'include',
        },
      ).then(r => r.json()),
    )
  }

  /** 添加一组离线任务 */
  async postOfflineAddUrls(data: Req.OfflineAddUrls): Promise<Drive115Response<Res.OfflineAddUrls>> {
    return this.handle<Res.OfflineAddUrls>(
      this.fetchRequest.post(
        new URL('/web/', URL_115.CLOUD_DOWNLOAD).href,
        {
          data: {
            ...data,
            ac: 'add_task_urls',
          },
          credentials: 'include',
        },
      ).then(r => r.json()),
    )
  }

  /** 解析已上传种子，使用整个种子文件的 SHA1（不是 info_hash）。 */
  async getOfflineTorrent(data: Pick<Req.OfflineTorrent, 'sha1'>): Promise<Drive115Response<Res.OfflineTorrent>> {
    return this.handle<Res.OfflineTorrent>(
      this.fetchRequest.get(
        new URL('/web/', URL_115.CLOUD_DOWNLOAD).href,
        {
          params: {
            ac: 'torrent',
            sha1: data.sha1,
          },
          credentials: 'include',
        },
      ).then(r => r.json()).then(parseTorrent),
    )
  }

  /** @deprecated 使用 getOfflineTorrent；保留旧入口并转发到当前解析接口。 */
  async postOfflineTorrent(data: Req.OfflineTorrent): Promise<Drive115Response<Res.OfflineTorrent>> {
    return this.getOfflineTorrent(data)
  }

  /** 添加 BT 离线任务 */
  async postOfflineAddTaskBt(data: Req.OfflineAddTaskBt): Promise<Drive115Response<Res.OfflineAddTaskBt>> {
    return this.handle<Res.OfflineAddTaskBt>(
      this.fetchRequest.post(
        new URL('/web/', URL_115.CLOUD_DOWNLOAD).href,
        {
          data: {
            ...data,
            ac: 'add_task_bt',
          },
          credentials: 'include',
        },
      ).then(r => r.json()),
    )
  }

  /** 重试已有离线任务，不删除任务或重新提交来源链接。 */
  async postOfflineTaskRestart(data: Req.OfflineTaskRestart): Promise<Drive115Response<Res.OfflineTaskRestart>> {
    return this.handle<Res.OfflineTaskRestart>(
      this.fetchRequest.post(
        new URL('/web/', URL_115.CLOUD_DOWNLOAD).href,
        {
          data: { ...data, ac: 'restart' },
          credentials: 'include',
        },
      ).then(r => r.json()),
    )
  }

  /** 删除离线任务 */
  async postOfflineTaskDel(data: Req.OfflineTaskDel): Promise<Drive115Response<Res.OfflineTaskDel>> {
    return this.handle<Res.OfflineTaskDel>(
      this.fetchRequest.post(
        new URL('/web/lixian/', URL_115.NORMAL).href,
        {
          params: {
            ct: 'lixian',
            ac: 'task_del',
          },
          data,
          credentials: 'include',
        },
      ).then(r => r.json()),
    )
  }

  /** 清空离线任务 */
  async postOfflineTaskClear(data: Req.OfflineTaskClear): Promise<Drive115Response<Res.OfflineTaskClear>> {
    return this.handle<Res.OfflineTaskClear>(
      this.fetchRequest.post(
        new URL('/web/lixian/', URL_115.NORMAL).href,
        {
          params: {
            ct: 'lixian',
            ac: 'task_clear',
          },
          data,
          credentials: 'include',
        },
      ).then(r => r.json()),
    )
  }
}
