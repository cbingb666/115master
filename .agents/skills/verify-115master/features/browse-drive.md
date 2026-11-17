# 浏览网盘

从「全部文件」打开图片目录，刷新后继续浏览当前目录，再返回根目录。

## Sub-features

- `drive-root` 显示根目录的欢迎文件。
- `drive-open-folder` 打开图片目录并显示目录内文件。
- `drive-reload-folder` 刷新目录深链后保留当前目录。
- `drive-back-root` 通过侧栏返回根目录。

## How to get to it (user POV)

- 打开本地演示首页或侧栏的「全部文件」。
- 在文件列表点击「图片」，也可通过浏览器直接打开 `/#/drive/101`。

## Driving it with Playwright

先运行 [Doctor](../SKILL.md#doctor)。

```bash
"$verify_runner" "$verify_output/browse.log" \
  .agents/skills/verify-115master/scripts/mock-browser.mjs browse "$verify_url" "$verify_output"
```

1. 打开首页，等待「文件列表」出现「欢迎使用本地演示.txt」。
2. 点击「图片」。地址进入 `/#/drive/101`，文件列表出现「演示图片.svg」，欢迎文件消失。
3. 刷新当前页面。地址和「演示图片.svg」仍在。
4. 点击「全部文件」。地址回到 `/#/drive`，欢迎文件重新出现。

退出码 0 表示四步均通过。保留 `browse.log`、根目录截图 `browse-root.png`、刷新后截图 `browse-images.png` 和 `browse-images.aria.txt`。

## Gotchas

- 本场景使用默认数据。若缺少「图片」或「演示图片.svg」，记录失败并核对启动的实例和演示资源。
- 本地演示刷新时会重建虚构文件树。此场景检查目录地址及初始数据的加载。
