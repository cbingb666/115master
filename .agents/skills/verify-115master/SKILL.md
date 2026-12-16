---
name: verify-115master
description: 用 Playwright 验证 MASTER 本地演示的目录、文件与媒体操作，或只读检查真实文件页。
---

# 验证 115Master

[本地演示](../../../docs/development/local-mock.md)只覆盖 MASTER 虚构数据。扩展注入、登录态与 115 文件接口按[真实文件页](features/live-file-page.md)的授权限制处理。HOME 增强与 MCP CLI 另行验证。

从仓库根目录调用 `.agents/skills/verify-115master/scripts/verify.sh`。核对 Vite 工作目录，复用本工作树服务，缺少时另开终端传入 `launch 5262`。按实际地址传入 `browse URL` 或换用[对应场景](../../../docs/development/local-mock.md#验证页面)。

报告入口、退出状态与证据路径。保留失败现场，只停止本次启动的服务。
