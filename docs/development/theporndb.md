# 在本地调试 ThePornDB

在 [ThePornDB 的 API Tokens 页面](https://theporndb.net/user/api-tokens) 创建只读令牌。复制令牌本身，省略 `Bearer` 前缀。

在「偏好设置 → 影片外部源 → ThePornDB」填写 API Key，测试连接后保存。令牌保存在用户脚本管理器中。要关闭这个来源，点击分组右上角的「清除 API Key」图标并保存。

开启「展示影片信息」后，在播放器的影片信息中选择 ThePornDB。播放器优先用文件名中提取的番号搜索 JAV，并在本地核对番号和可用的时长信息。没有番号或无法确定唯一匹配时，再用视频指纹查询。播放器不会向 ThePornDB 发送完整文件名或视频内容。

## 配置本地命令

`pnpm --silent theporndb` 从进程环境变量 `THEPORNDB_API_KEY` 读取令牌。未设置该变量时，命令读取当前用户目录下的配置文件。两种方式均独立于浏览器偏好，令牌不会写入用户脚本或发布包。

在仓库根目录运行以下命令，随后用本地编辑器在新文件中填写 `THEPORNDB_API_KEY`。请勿将令牌写入命令行、项目源码或 `VITE_*` 环境变量。

```bash
mkdir -p "$HOME/.config/115master"
(umask 077 && cp -n scripts/theporndb.env.example "$HOME/.config/115master/theporndb.env.local")
```

## 验证连接和查询

```bash
pnpm --silent theporndb
pnpm --silent theporndb 0123456789abcdef
```

第一条命令验证令牌，成功时返回 `connected`，不会输出账号资料。第二条接受 16 位十六进制 OSHASH，依次查询场景、电影和 JAV。匹配后返回 `matched` 和详情链接，全部未命中时返回 `not_found`。只发送指纹，不上传文件名或视频内容。

出现错误时命令以非零状态退出。`MISSING_API_KEY` 表示未配置令牌或无法读取文件，`UNAUTHORIZED` 表示请求被拒绝，`INVALID_OSHASH` 表示指纹格式错误。`UPSTREAM_UNREACHABLE` 和 `UPSTREAM_INVALID` 分别表示请求失败和响应格式异常。
