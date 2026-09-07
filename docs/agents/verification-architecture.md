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
  T1["单元 + Storybook 浏览器测试<br/>vitest projects + inertness"]
  SB["storybook-static × 2<br/>packages/ui + apps/monkey<br/>显式测试索引校验"]
  GATE["pnpm verify 总闸门<br/>type-check && test && build-storybook"]

  M & P -- "pnpm type-check" --> TC
  M & P -- "pnpm test" --> T1
  M & P -- "pnpm build-storybook" --> SB
  TC & T1 & SB --> GATE
```

## 并行 agent 工作流

```mermaid
flowchart TD
  PRE["串行准备<br/>构建测试需要的 workspace 包<br/>同一输出目录只构建一次"]

  PRE --> GO{"按包分工"}

  subgraph TESTS[单测 / Storybook]
    UI["UI：pnpm --filter @115master/ui test"]
    MONKEY["Monkey：pnpm --filter @115master/monkey test"]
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

- 单测与 Storybook 浏览器测试按包分工，避免重复执行相同矩阵。
- 根 `pnpm test` 通过 Turbo 准备依赖；直接按包运行时，先准备测试需要的 workspace 构建产物。
- 构建产物（workspace dist、storybook-static）共享，同一输出目录不可并行写入。
