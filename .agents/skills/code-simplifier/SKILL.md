---
name: code-simplifier
description: 精简本次改动，保留既有行为和公开接口。
disable-model-invocation: true
---

默认只处理本次会话改过的部分。优先消除重复、深层嵌套和含糊命名。多条件分支用易跟踪的控制流，保留有助于区分职责或调试的抽象。验证输出、错误路径和副作用保持一致，只说明影响理解的重要取舍。
