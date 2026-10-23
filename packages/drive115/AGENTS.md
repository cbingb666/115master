# @115master/drive115

## 架构

门面模式：`Drive115` 聚合领域 API Client，统一通过依赖注入配置。现有领域与公开 API 以源码入口为准：

| 入口 | 职责 |
|------|------|
| [drive115.ts](src/drive115.ts) | `Drive115` 门面与 `Drive115Deps` |
| [index.ts](src/index.ts) | 包的公开导出 |
| [clients/index.ts](src/clients/index.ts) | 领域 Client 与类型命名空间 |
| [clients/base.ts](src/clients/base.ts) | 统一响应处理与 Pro API 编码 |
| [core/index.ts](src/core/index.ts) | 依赖、错误、响应与加密运行时 |
| [share/index.ts](src/share/index.ts) | 共享参数、常量与领域实体 |

## 核心概念

### 依赖注入

`Drive115` 通过 `Drive115Deps` 接收请求、加密、日志与错误回调等外部依赖；具体类型见 [Drive115CoreDeps](src/core/deps.ts)。领域 Client 继承 `BaseApiClient`，复用这些依赖。

### BaseApiClient.handle()

API 响应通过 `this.handle(promise, schema?)` 统一处理：

1. `await` 原始响应
2. `normalizeResponse()` 收敛后端不一致的响应形状 → `Drive115Response<T>`
3. 通用错误码检查（SessionExpired、CaptchaRequired）
4. 可选 Zod schema 校验
5. 异常归一为 `Drive115Error`，将 `ErrorResult` 投影交给 `this.deps.onError`，随后重新抛出

### normalizeResponse

将后端不一致的响应字段收敛为统一的 `Drive115Response<T>`，保留原始数据并提供 `state`、`code`、`message`。字段映射与校验见 [response.ts](src/core/response.ts)。

### 错误处理

错误边界见 [error.ts](src/core/error.ts)：

- `toDrive115Error` 将基础设施错误及其他抛出值归一为 `Drive115Error`。
- `Drive115Error.action` 统一决定 UI 行动；`toResult` 提供包含该行动的 `ErrorResult`，供 `onError` 与日志消费。
- 调用方按 `action`（`relogin / verify / retry / none`）处理，不识别具体错误码。

### Pro API 编码

需要走 Pro API 的请求复用 `BaseApiClient.proApiEncodeData()`，不在领域 Client 中重复编码流程。实现见 [base.ts](src/clients/base.ts) 与 [crypto.ts](src/core/crypto.ts)。

### Client 文件约定

领域目录按以下职责拆分；仅在需要响应校验时增加 `schema.ts`：

| 文件 | 职责 |
|------|------|
| `client.ts` | Client 类实现，继承 `BaseApiClient` |
| `req.ts` | 请求参数类型（`Req.*`） |
| `res.ts` | 响应数据类型（`Res.*`） |
| `schema.ts` | 可选的 Zod 校验 schema（`Schema.*`） |
| `index.ts` | 导出领域 Client，以及 `Req` / `Res` 和存在时的 `Schema` 命名空间 |

### 共享参数

通用请求、分页与排序参数复用 [share/base.ts](src/share/base.ts)，领域实体见 [share/entity.ts](src/share/entity.ts)。
