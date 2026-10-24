# 验证平台

面向 AI agent 的操作手册：验证链路、命令速查、并行规约、扩展指南与已知限制。

## 验证范围

本节是本仓库选择验证范围的唯一来源；其他指引和 Story 检查清单引用本节，不另设全量验证要求。先按改动选择最小有效范围，失败、出现新改动或发现未覆盖风险时再扩大。

Agent 默认按受影响的 Story 和环境定向验证。全仓库或整包的全量 Storybook 矩阵（含 `pnpm verify`、手动完整 CI 及等效拆分执行）须先说明原因、范围和命令，取得用户明确同意；下表触发条件不构成授权。

| 改动范围 | 本地完成条件 |
| --- | --- |
| 纯文档 | 检查差异、链接与适用的格式规则 |
| 普通逻辑或缺陷修复 | 相关回归测试、改动文件 lint、受影响包类型检查 |
| 开发脚本或构建配置 | 相关脚本测试、改动文件 lint、受影响配置的类型检查；按改动验证任务图、环境变量、缓存或构建产物 |
| 局部 UI | 改动文件 lint、相关 Story 与视觉目检；涉及 TS/Vue 时加受影响包类型检查，逻辑改动加相关单测；只选择受影响的主题、尺寸或动画环境 |
| 公共主题、响应式布局系统、动画或浮层机制 | 扩大到受影响组件及消费者的浏览器矩阵；只按下面的触发条件增加其他检查 |
| 发布前、升级 Storybook / 浏览器测试依赖、修改影响所有 Story 的加载或执行机制 | 完整验证一次：`pnpm verify` 或手动完整 CI |

补充触发条件：

- 新增、删除或重命名带 `.test()` 的父 Story 或其测试子项时，检查子项是否仍附着在对应父 Story 下。修改 Storybook 配置或公共导出时，构建受影响包的 Storybook；共享配置影响两套 Storybook 时再运行根 `pnpm build-storybook`。
- 局部主题、尺寸或动画修复先覆盖相关 Story 的受影响环境；不因出现这些关键词就触发全仓库完整 CI。
- 同一版本已通过的检查不重复执行；实现或测试变化后重跑受影响检查。达到所选完成条件后交付，不追加无关检查。
- 提交 PR 后等待仓库要求的 CI。只有命中完整验证条件时才额外触发手动完整 CI；同一提交已有成功完整验证时不再重跑本地 `verify`。

## Red-Green-Refactor

新增或改变可通过公共接口观察的行为，或修复可通过公共接口复现的缺陷时，先通过公开接口写出表达目标行为的失败测试（Red），再完成使其通过的最小实现（Green），最后按需重构（Refactor）。以一个纵向切片为单位推进，mock 仅用于系统边界。

Agent 根据已明确的需求与现有公共接口选择测试接缝，无需为常规实现选择单独请求确认。只有目标行为有影响验收结果的歧义时才询问。纯文档和不改变公开行为的机械调整不要求制造失败测试；纯视觉变化用真实浏览器中的可观察结果验证，不为 CSS 实现细节补镜像断言。

## 开发与准备

- 定向测试前，使用 Turbo 准备需要的 workspace 产物，例如 `pnpm exec turbo run build --filter=@115master/ui`；Monkey 的依赖可用 `pnpm exec turbo run build --filter='@115master/monkey^...'` 准备。已准备且源码未变时直接运行测试。
- 同一任务复用 `pnpm dev` 的 workspace watch build。不要同时启动另一个构建写入同一 `dist`；需要完整重建时先停止对应 watcher，完成后再恢复。
- `pnpm dev` 的默认端口按工作目录路径派生，端口占用时自动选择可用端口，以 Vite 输出的实际 URL 为准。`BRANCH_PORT=5260 pnpm dev` 固定端口并在占用时明确报错；dev 任务显式透传 `BRANCH_PORT`，无需 `--env-mode=loose`。
- 开发页面与源码不一致时，先核对服务所属 worktree 及实际返回的模块，再按证据重启；不要每轮重新安装依赖、清缓存或启动整套服务。

## 验证入口

完整链路是 `type-check → test → test:stories → build-storybook`。下面的入口可独立运行，执行范围由上表决定。

### ① 单元测试（`pnpm test`）

- 逻辑改动按上表运行相关单测；纯文档、纯视觉改动不额外要求单测。UI / monkey 的包级 `test` 使用 `vitest run --project=unit`，其他包沿用各自的单测配置。
- UI / monkey 的 `test:watch` 也仅运行 unit project；monkey 的 `test:ui` / `test:coverage` 同样限定为单测。
- 定向运行：`pnpm --filter @115master/monkey test src/app/__tests__/captcha.test.ts`。过滤参数追加到包级脚本；根命令由 Turbo 调度，不接收 Vitest 文件过滤参数。
- 默认测试不会运行 Storybook 浏览器矩阵。

### ② Storybook 浏览器测试（`pnpm test:stories`）

- monkey：`storybook-dark`、`storybook-light`。
- monkey 的浏览器文件串行运行，避免原生指针与滚轮用例在多页面并发下偶发超时；仍执行两个主题的完整矩阵，不放宽断言或测试超时。
- ui：`storybook-light`、`storybook-dark`、`storybook-reduced-motion`、`storybook-mobile`。
- 两个包均使用 `vitest run --project="storybook-*"`，不会重复运行 unit project。
- main 推送 CI 使用独立的 `test:stories:ci`：ui 仅运行 `storybook-light`，monkey 仅运行 `storybook-dark`，并保留 monkey 的浏览器文件串行限制。PR 不运行 Storybook 浏览器测试；完整命令与矩阵不变。
- a11y：monkey 侧 `a11y.test: 'todo'`（存量违规，见「已知限制」），ui 侧 `'error'`。
- 定向运行：`pnpm --filter <pkg> exec vitest run --project=storybook-dark <story>`，Monkey 追加 `--browser.fileParallelism=false`。包级 `test:stories <story>` 只限制文件，仍运行该文件的全部环境。

### ③ Storybook 静态构建（`pnpm build-storybook`）

- 构建 `packages/ui/storybook-static` 与 `apps/monkey/storybook-static`，验证两套 Storybook 能作为静态站点交付。
- `storybook-static/` 是共享构建产物且已 gitignore；构建不可并行写入同一输出目录。

## 命令速查

| 命令 | 作用 | 备注 |
| ---- | ---- | ---- |
| `pnpm test` | 单元测试（全包） | 日常定向运行 `pnpm --filter <pkg> test <file>` |
| `pnpm test:watch` | 单元测试监听模式 | Turbo 常驻任务，不缓存 |
| `pnpm test:stories` | 完整 Storybook 浏览器矩阵 | 按包过滤 `pnpm --filter @115master/ui test:stories` |
| `pnpm test:stories:ci` | UI light / Monkey dark 浏览器测试 | 独立 Turbo 缓存；CI 按包拆成两个 job |
| `pnpm build-storybook` | 构建两套静态 Storybook | 两个包可并行；同一输出目录不可重复构建 |
| `pnpm verify` | 总闸门 | `type-check && test && test:stories && build-storybook` |

## CI 分层

`.github/workflows/ci.yml` 提供两种验证范围：

| 触发方式 | 验证范围 |
| -------- | -------- |
| push main | Lint、类型检查、单测、生产构建；UI light 与 Monkey dark 分别在独立 job 运行 |
| pull_request | Lint、类型检查、单测、生产构建；跳过全部 Storybook 任务；Build 成功后，由独立的 Upload PR Test Build 任务上传普通版测试包 |
| workflow_dispatch | 上述基础检查、UI 四种环境与 Monkey 两种主题的完整矩阵、两套静态 Storybook 构建 |

完整 CI 的入口是 GitHub Actions → CI → Run workflow；可选择待验证分支。它不会自动发布，也不会被同一分支的日常 CI 取消。何时运行由上方「验证范围」决定；局部 UI 调整不自动触发完整 CI。

仅修改 `README.md`、`CHANGELOG.md`（含各级子目录）或 `docs/` 下 Markdown 文档时，日常 CI 只执行变更检测和 Lint。源码、MDX、依赖、配置、脚本与工作流变化仍执行全部日常检查；无法确定比较基线时也执行全部检查。手动完整 CI 不受文档过滤影响。

`Storybook Tests` 在 main 推送与手动完整 CI 中汇总两个包的结果，保留原有检查名称；任一包失败或变更检测失败时，汇总检查失败。PR 跳过浏览器测试及汇总任务，不分配对应 runner。

`Upload PR Test Build` 依赖 Build 成功，使用 `actions/upload-artifact@v7` 上传两份产物：`archive: false` 的单文件 `115master.user.js`，以及包含该脚本和 `115master.meta.js`、以 PR 编号和构建 SHA 命名的 ZIP。保留时长使用仓库 Actions 的默认设置，不设置固定天数，到期自动删除。PR 的 Checks 提示提供脚本直接下载链接，任务摘要同时提供单文件和 ZIP 链接，操作步骤见 [下载 PR 测试包](../../CONTRIBUTING.md#下载-pr-测试包)。main 推送与手动 CI 不上传 PR 测试包；Build 跳过或失败时也不上传。

`Comment PR Test Build` 为同仓库的普通 PR 在上传成功后创建或更新一条 `github-actions[bot]` 评论。`.github/workflows/pr-build-comment.yml` 通过 `workflow_run` 在 CI 结束后处理 Fork、Dependabot 等只读令牌场景，使用默认分支的通知脚本，只读取工件元数据，不下载或执行 PR 代码。该通知工作流须先合并到默认分支才会自动触发。脚本验证 PR 仍打开且头提交、来源仓库匹配；缺少有效工件时跳过，旧运行不覆盖新链接，重复通知不重复修改评论。评论脚本的 Node 测试随 CI Lint 任务运行。

精简浏览器测试、完整浏览器测试和单测使用独立的 Turbo 任务缓存。setup action 使用 `actions/cache` 保存 `.turbo`，默认按系统、架构、Node 版本、workflow、job、矩阵包和事件类型隔离，按提交保存并恢复同一命名空间的历史缓存；同一次冷启动的并行 job 不共享尚未保存的结果。PR 上传任务通过 `cache-job: build` 复用 Build 的缓存命名空间，在 Build 完成后恢复构建产物，缓存不可用时重新构建。

共享 ESLint / TypeScript 配置纳入全局缓存输入；`CI` / `NODE_ENV`、构建的 `VITE_*` / `ANALYZE`、浏览器测试的 `VITEST_STORYBOOK` 参与相应任务哈希。UI build 的缓存输入排除包根目录 Markdown 说明文档；Story、测试、样式与构建配置仍保留，防止遗漏实际构建依赖。依赖安装使用冻结锁文件。

PR CI 不拦截 Storybook 浏览器测试覆盖的问题；main 推送仅检查 UI light / Monkey dark。完整主题、窄屏和减弱动画的保障保留在手动完整 CI 与本地 `pnpm verify` 中。

## 并行 agent 规约

多个 agent 同时在本仓库工作时，按以下规约避免互相干扰。

### 串行准备（任一 agent 先做一次）

测试依赖的 workspace 包先完成构建。根 `pnpm test` 通过 Turbo 的 `dependsOn: ["^build"]` 准备依赖；UI 包还会先构建自身。

直接按包运行测试前，先准备测试需要的 workspace 构建产物。构建产物共享，不可并行写入同一输出目录。

### 并行执行

| 支柱 | 并行方式 |
| ---- | ---- |
| 单测 | 按包分工：`pnpm --filter <pkg> test` |
| Storybook 浏览器测试 | 按包、相关文件及受影响环境分工，命令见上方「Storybook 浏览器测试」 |

### 共享资源的独占操作

- `pnpm add` / `pnpm install` —— 同一 worktree 的锁文件和依赖目录不能并发修改。
- workspace / userscript / Storybook 构建 —— 不可同时写入同一输出目录；依赖构建完成后，不同包的独立输出目录可以并行构建。

输出目录（`coverage/`、`storybook-static/`、`__diffs__/`）已 gitignore，不会污染提交。

## 扩展指南

### 新增 story

- 编写与评审规则见 [组件 Stories 规范](./component-stories.md)。
- Storybook 浏览器测试按各包 `.storybook/main.ts` 动态发现 story，无需另建 Vitest 用例清单；改动 Story ID 后检查显式 `.test()` 子项是否仍附着在对应父 Story 下。

## 已知限制与后续路线

- monkey 13 个 story 存在 a11y 违规（select-name / button-name / label / image-alt / color-contrast），`a11y.test` 暂为 `'todo'`；修复后切回 `'error'`（ui 侧已是）。

后续路线：

修复 monkey 侧 13 个 a11y 违规，`a11y.test` 切回 `'error'`。
