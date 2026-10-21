# 验证平台架构图解

两幅图看懂验证平台：整体架构与并行 agent 工作流。操作手册见 [verification.md](./verification.md)。

## 平台架构总览

```mermaid
flowchart LR
  subgraph SRC[源码]
    M[apps/monkey]
    P[packages/*]
  end

  TC["类型检查<br/>vue-tsc / tsc --noEmit"]
  T1["单元测试<br/>unit project"]
  STORIES["Storybook 浏览器测试<br/>完整主题与设备矩阵"]
  INERT["父 Canvas 检查<br/>inertness"]
  SB["storybook-static × 2<br/>packages/ui + apps/monkey<br/>显式测试索引校验"]
  GATE["pnpm verify 总闸门<br/>type-check && test && test:stories && test:inertness && build-storybook"]

  M & P -- "pnpm type-check" --> TC
  M & P -- "pnpm test" --> T1
  M & P -- "pnpm test:stories" --> STORIES
  M & P -- "pnpm test:inertness" --> INERT
  M & P -- "pnpm build-storybook" --> SB
  TC & T1 & STORIES & INERT & SB --> GATE
```

## 并行 agent 工作流

```mermaid
flowchart TD
  PRE["串行准备<br/>构建测试需要的 workspace 包<br/>同一输出目录只构建一次"]

  PRE --> GO{"按包分工"}

  subgraph TESTS[按需选择测试阶段]
    UI["UI：test / test:stories / test:inertness"]
    MONKEY["Monkey：test / test:stories / test:inertness"]
    OTHER["其他包：pnpm --filter &lt;pkg&gt; test"]
  end

  GO --> TESTS
  TESTS --> SB["单独执行 pnpm build-storybook<br/>构建两套静态站点并校验索引"]

  subgraph LOCK["独占操作 · 任何时刻只允许一个 agent"]
    L1["pnpm add / pnpm install（锁文件）"]
    L2["同一输出目录的 workspace / Storybook 构建"]
  end
```

要点：

- 日常默认只运行单测；Storybook 浏览器矩阵和父 Canvas 检查使用独立命令、独立缓存。
- 单测与 Storybook 验证按包分工，避免重复执行相同矩阵；日常 CI 仅运行 UI light / Monkey dark，手动完整 CI 与本地 `verify` 保留完整矩阵和父 Canvas 检查。触发方式与缓存策略见 [CI 分层](./verification.md#ci-分层)。
- 根 `pnpm test` 通过 Turbo 准备依赖；直接按包运行时，先准备测试需要的 workspace 构建产物。
- 构建产物（workspace dist、storybook-static）共享，同一输出目录不可并行写入。
