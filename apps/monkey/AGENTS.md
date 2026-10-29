# @115master/monkey

Vue 3 + Vite + `vite-plugin-monkey` 用户脚本。代码使用 Vue SFC 与 TSX，`@/` 指向 `src/`。

## 按改动查阅

[CONTEXT.md](CONTEXT.md) 保存架构与行为契约。只读取涉及的章节；定位明确的小改动无需通读。

| 任务 | 章节 / 入口 |
| --- | --- |
| 页面注入与用户脚本配置 | 架构、Mod 系统、用户脚本机制；`src/main.ts`、`src/pages/home/` |
| 网盘导航、文件列表、会话与文件操作 | MASTER SPA、状态管理；`src/app/`、`src/store/driveList/`、`src/hooks/useDrive*` |
| 115 API 调用与异常处理 | drive115 集成；`src/utils/drive115Instance.ts` |
| 视频播放、字幕与快捷键 | XPlayer、用户设置与主题；`src/components/XPlayer/`、`src/pages/video/` |
| Dialog、Drawer、导航与页面布局 | 约定；公共组件契约见 `packages/ui/CONTEXT.md` 的相关主题 |
| 开发服务、构建与环境问题 | 开发；`plugins/dev.ts`、`vite.config.ts` |

## 必须保持的边界

- HOME 模式增强官方页面；MASTER 模式是独立 SPA。先确认改动属于哪个入口。
- workspace 包通过真实 `dist` exports 消费，不添加源码 alias。依赖源码变更后用 Turbo 构建或复用已有 watch build。
- 网盘和文件浏览器的历史访问各自持有状态与滚动容器；涉及导航、异步请求或状态更新时先读对应会话契约。
- 业务异常由 Drive115 的 `onError` 收敛为 `action`，UI 按 action 处理，不识别具体错误码。
- UI 设计与实现遵循根 [UI/UX 设计原则](../../docs/agents/ui-ux-principles.md)；应用自有 UI 与公共 UI Foundation 保持所有权边界。

## 迭代入口

- 从根目录运行 `pnpm dev`；同一任务复用已有服务，以启动输出的实际 URL 为准。需要固定端口时使用 `BRANCH_PORT=5260 pnpm dev`。
- 开发页面与源码不一致时，先检查该服务实际返回的模块；确认监听或转换缓存失效后再重启。
- 验证范围和命令只按 [验证平台](../../docs/agents/verification.md) 选择。
