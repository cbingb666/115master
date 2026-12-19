# Drive115 API 覆盖

下表逐项列出 Drive115 各领域客户端的 102 个公开方法（不含构造函数），以及它们对应的 MCP 入口。工具参数使用 JSON 对象，文件、目录和回收站 ID 使用字符串，以保留完整精度。批量工具接收数组，由服务端转换为 115 请求格式。

## 文件、目录和回收站

| Drive115 方法               | MCP 入口               |
| --------------------------- | ---------------------- |
| `file.getFileInfo`          | `files_info`           |
| `file.getShortcuts`         | `shortcuts_list`       |
| `file.getMoveTargets`       | `files_move_targets`   |
| `file.setShortcuts`         | `shortcuts_set`        |
| `file.sortShortcut`         | `shortcuts_sort`       |
| `file.topShortcut`          | `shortcuts_top`        |
| `file.getFilesWithFallback` | `files_list`           |
| `file.apsGetNatsortFiles`   | `files_list_natural`   |
| `file.getFiles`             | `files_list_web`       |
| `file.getPlaylist`          | `video_playlist`       |
| `file.getVideoHistory`      | 暂未提供 MCP 工具      |
| `file.deleteVideoHistory`   | 暂未提供 MCP 工具      |
| `file.getFilesHistory`      | `video_history`        |
| `file.updateFilesHistory`   | `video_history_update` |
| `file.starFiles`            | `files_star`           |
| `file.getMoviesSubtitle`    | `video_subtitles`      |
| `file.getFilesIndexInfo`    | `files_index_info`     |
| `file.setFilesOrder`        | `files_set_order`      |
| `file.batchRenameFiles`     | `files_rename`         |
| `file.addFolder`            | `folders_create`       |
| `file.deleteFiles`          | `files_trash`          |
| `file.getRbList`            | `trash_list`           |
| `file.restoreRbFiles`       | `trash_restore`        |
| `file.cleanRbFiles`         | `trash_delete`         |
| `file.cleanAllRbFiles`      | `trash_empty`          |
| `file.getRbInfo`            | `trash_info`           |
| `file.moveFiles`            | `files_move`           |
| `file.getFilesMoveProgress` | `files_move_progress`  |
| `file.searchFiles`          | `files_search`         |
| `file.topFiles`             | `files_top`            |
| `file.scoreFiles`           | `files_score`          |

## 视频、图片与下载

| Drive115 方法                    | MCP 入口                                                        |
| -------------------------------- | --------------------------------------------------------------- |
| `video.webApiFilesDownload`      | `files_download_web`                                            |
| `video.proPostAppChromeDownurl`  | `files_download_pro`                                            |
| `video.getFilesVideo`            | `video_info`                                                    |
| `video.getTranscodeCandidates`   | `video_transcode_candidates`                                    |
| `video.accelerateTranscode`      | `video_transcode_accelerate`、`video_transcode_accelerate_paid` |
| `video.batchAccelerateTranscode` | `video_transcode_accelerate_batch`                              |
| `video.getM3u8Url`               | 由 `video_streams` 构造 115 播放地址                            |
| `video.getM3u8Info`              | 由 `video_streams` 解析 115 播放列表                            |
| `video.getM3u8`                  | `video_streams`                                                 |
| `video.getFileDownloadUrl`       | `files_download`                                                |
| `image.getFilesImglist`          | `images_list`                                                   |
| `image.getAndroidFilesImglist`   | `images_list_pro`                                               |
| `image.getFilesImage`            | `images_info`                                                   |

## 压缩包

| Drive115 方法                   | MCP 入口                  |
| ------------------------------- | ------------------------- |
| `extract.getExtractStatus`      | `archive_status`          |
| `extract.startExtract`          | `archive_extract`         |
| `extract.getExtractInfo`        | `archive_list`            |
| `extract.addExtractFile`        | `archive_save_files`      |
| `extract.getAddExtractProgress` | `archive_save_progress`   |
| `extract.getExtractFolders`     | `archive_folder_contents` |
| `extract.verifyExtractCount`    | `archive_verify_count`    |
| `extract.getExtractDownFile`    | `archive_download_file`   |

## 云下载

| Drive115 方法                           | MCP 入口                                      |
| --------------------------------------- | --------------------------------------------- |
| `offline.getOfflineSpace`               | `offline_space`，也用于在服务端取得签名       |
| `offline.getOfflineGetQuotaPackageInfo` | `offline_quota`                               |
| `offline.getOfflineDownloadPath`        | `offline_paths`                               |
| `offline.getOfflineTaskLists`           | `offline_tasks`                               |
| `offline.postOfflineTaskLists`          | `offline_tasks_legacy`，签名由服务端取得      |
| `offline.postOfflineAddUrl`             | `offline_add_url`                             |
| `offline.postOfflineAddUrls`            | `offline_add_urls`                            |
| `offline.getOfflineTorrent`             | `offline_torrent_info`                        |
| `offline.postOfflineTorrent`            | 兼容旧调用的别名，对应 `offline_torrent_info` |
| `offline.postOfflineAddTaskBt`          | `offline_add_torrent`                         |
| `offline.postOfflineTaskRestart`        | 暂未提供 MCP 工具                             |
| `offline.postOfflineTaskDel`            | `offline_delete_tasks`                        |
| `offline.postOfflineTaskClear`          | `offline_clear_tasks`，签名由服务端取得       |

## 标签与账号信息

| Drive115 方法               | MCP 入口                   |
| --------------------------- | -------------------------- |
| `tag.getLabels`             | `labels_list`              |
| `tag.searchLabels`          | `labels_search`            |
| `tag.addLabels`             | `labels_create`            |
| `tag.editLabel`             | `labels_edit`              |
| `tag.deleteLabel`           | `labels_delete`            |
| `tag.setFileLabels`         | `files_set_labels`         |
| `tag.clearFileLabels`       | `files_clear_labels`       |
| `tag.setLabelOrder`         | `labels_set_order`         |
| `tag.getFilesByLabel`       | `labels_files`             |
| `user.getRecentPrivacy`     | 暂未提供 MCP 工具          |
| `user.getSecurityKeyStatus` | `user_security_key_status` |
| `user.getUserAq`            | `user_info`                |

## 上传

`files_upload` 接收服务器所在机器上的本地文件路径、目标目录 ID 和可选的断点标识。`uploads_list` 列出可续传的任务及其断点标识。OSS 凭证与上传协议数据留在服务端。

| Drive115 方法                | MCP 入口或用途                                            |
| ---------------------------- | --------------------------------------------------------- |
| `upload.transfer`            | `files_upload` 的 OSS 分片传输                            |
| `upload.shouldRetryTransfer` | `files_upload` 的 OSS 分片传输重试判定（由 MCP 会话注入） |
| `upload.registered`          | `files_upload` 的登记结果核对                             |
| `upload.credentials`         | `files_upload` 的临时 OSS 凭证                            |
| `upload.account`             | `files_upload` 的上传账号核对                             |
| `upload.initialize`          | `files_upload` 的分片上传初始化                           |
| `upload.initUpload`          | 简易上传协议内部初始化                                    |
| `upload.getToken`            | 旧版凭证接口，分片上传通过 `credentials` 获取凭证         |
| `upload.getUploadInfo`       | 旧版 OSS 配置接口，分片上传通过 `initialize` 获取对象配置 |
| `upload.resumeUpload`        | 旧版恢复接口，`files_upload` 使用断点标识继续分片上传     |
| `upload.buildOssParams`      | 简易上传协议的表单参数助手                                |
| `upload.upload`              | Drive115 简易上传入口，对应高层工具 `files_upload`        |

## 登录与会话

`auth_login` 提供本地登录页和 115Master 浏览器会话授权。`auth_status` 检查当前会话，`auth_logout` 清除 MCP 会话。

| Drive115 方法               | MCP 入口或用途                                               |
| --------------------------- | ------------------------------------------------------------ |
| `auth.login`                | `auth_login` 本地页的账号密码登录                            |
| `auth.getQrcodeToken`       | `auth_login` 本地页创建二维码                                |
| `auth.getQrcodeStatus`      | `auth_login` 本地页查询扫码状态                              |
| `auth.loginQrcode`          | `auth_login` 本地页完成扫码登录                              |
| `auth.getQrcodeImage`       | `auth_login` 本地页取得二维码图像                            |
| `auth.getCaptchaSign`       | 登录页加载验证码                                             |
| `auth.getCaptchaImage`      | 登录页取得验证码图像                                         |
| `auth.verifyCaptcha`        | `auth_verify` 打开已有会话的点选验证码页面，提交网页风控验证 |
| `auth.sendSms`              | `auth_login` 本地页发送短信验证码                            |
| `auth.isSmsCaptchaRequired` | 登录页判断是否需要先完成图形验证码                           |
| `auth.verify`               | `auth_login` 本地页提交二次验证                              |
| `auth.cancelClose`          | `auth_login` 本地页处理撤销注销挑战                          |
| `auth.logout`               | 115 远端退出接口。MCP 通过 `auth_logout` 管理自身会话        |
