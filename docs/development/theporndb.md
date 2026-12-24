# 在本地调试 ThePornDB

在 [ThePornDB 的 API Tokens 页面](https://theporndb.net/user/api-tokens) 创建只读令牌。复制令牌本身，省略 `Bearer` 前缀。

在「偏好设置 → 影片外部源 → 需要 Key → ThePornDB」填写 API Key 并点击「保存并连接」，保存后会自动加入「番号」分类并启用。令牌保存在用户脚本管理器中。要关闭这个来源，展开「番号」的「调整」关闭对应开关，或在 ThePornDB 的「管理」面板中点击「移除 Key」。

开启「展示影片信息」后，在播放器的影片信息中选择 ThePornDB。播放器优先用文件名中提取的番号搜索 JAV，并在本地核对番号和可用的时长信息。没有番号或无法确定唯一匹配时，再用视频指纹查询。播放器不会向 ThePornDB 发送完整文件名或视频内容。

## 配置本地命令

运行 `pnpm dev:setup theporndb`（详见[开发环境凭据配置](../../CONTRIBUTING.md#开发环境凭据配置)），连接验证通过后会自动将 `THEPORNDB_API_KEY` 保存到 `0600` 权限的用户级文件 `~/.config/115master/credentials.env`（支持 `XDG_CONFIG_HOME` 与 `MASTER_115_CREDENTIALS_FILE` 覆盖）。配置后可用于 `pnpm --silent theporndb` 命令行调试，以及 `pnpm dev` 下播放器、长廊/影库与偏好设置直接使用。

同名进程环境变量优先。旧版 `.env.local` 已不再支持，请重新运行 `pnpm dev:setup theporndb`。令牌不会写入正式版用户脚本或发布包。

## 验证连接和查询

如果刚安装依赖、还没有构建过项目，先运行 `pnpm --filter @115master/utils build`。

```bash
pnpm --silent theporndb
pnpm --silent theporndb 0123456789abcdef
```

第一条命令验证令牌，成功时返回 `connected`，不会输出账号资料。第二条接受 16 位十六进制 OSHASH，依次查询场景、电影和 JAV。匹配后返回 `matched` 和详情链接，全部未命中时返回 `not_found`。只发送指纹，不上传文件名或视频内容。

出现错误时命令以非零状态退出。`MISSING_API_KEY` 表示未配置令牌或无法读取文件，`UNAUTHORIZED` 表示请求被拒绝，`INVALID_OSHASH` 表示指纹格式错误。`UPSTREAM_UNREACHABLE` 和 `UPSTREAM_INVALID` 分别表示请求失败和响应格式异常。
