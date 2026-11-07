# @115master/monkey

Vue 3 + Vite + `vite-plugin-monkey` 用户脚本。代码使用 Vue SFC 与 TSX，`@/` 指向 `src/`。

## 按改动查阅

| 任务 | 入口 |
| --- | --- |
| 页面注入与用户脚本配置 | `src/main.ts`、`src/pages/home/`、`vite.config.ts` |
| 网盘导航、文件列表、会话与文件操作 | `src/app/`、`src/store/driveList/`、`src/hooks/useDrive*` |
| 115 API 调用与异常处理 | `src/utils/drive115Instance.ts` |
| 视频播放、字幕与快捷键 | `src/components/XPlayer/`、`src/pages/video/` |
| Dialog、Drawer、导航与页面布局 | `src/components/`、`packages/ui/src/components/` 的相关实现与 Stories |
| 开发服务、构建与环境问题 | `plugins/dev.ts`、`vite.config.ts` |

## 必须保持的边界

- HOME 模式增强官方页面；MASTER 模式是独立 SPA。先确认改动属于哪个入口。
- workspace 包通过真实 `dist` exports 消费，不添加源码 alias。需要运行应用或验证时，用 Turbo 构建已变更依赖或复用已有 watch build。
- 网盘和文件浏览器的历史访问各自持有状态与滚动容器；涉及导航、异步请求或状态更新时先读对应会话实现与测试。
- 业务异常由 Drive115 的 `onError` 收敛为 `action`，UI 按 action 处理，不识别具体错误码。
- UI 设计与实现遵循根 [UI/UX 设计原则](../../docs/agents/ui-ux-principles.md)；应用自有 UI 与公共 UI Foundation 保持所有权边界。

## 迭代入口

- 从根目录运行 `pnpm dev`；同一任务复用已有服务，以启动输出的实际 URL 为准。需要固定端口时使用 `BRANCH_PORT=5260 pnpm dev`。
- 开发页面与源码不一致时，先检查该服务实际返回的模块；确认监听或转换缓存失效后再重启。
- 按仓库[验证指引](../../AGENTS.md#验证)确定所需检查，按对应 skill 执行。
