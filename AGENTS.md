# 115Master

- `pnpm changeset` 仅由用户执行。默认 fast-forward 或 rebase，只有用户明确要求才创建 merge commit。保留现有钩子和 CI，不额外要求每次交付前在本地重跑。
- 代码、注释、文档、测试与示例只用虚构或脱敏数据。原始个人信息、Cookie、令牌和密码只可留在仓库外、Git 忽略的文件或当前会话。
- 用 `rg` / `rg --files` 检索。迭代时先跑相关单测或 `pnpm lint:changed`，收口前再做全量检查。
- 在 [GitHub Issues](https://github.com/cbingb666/115master/issues) 先查重，每个问题单独记录。缺陷需有复现步骤、实际与预期、证据及验收条件。
- [README](README.md) 面向用户，每项功能用一句话概括，外部应用注明安装前提和平台。贡献流程放 [CONTRIBUTING](CONTRIBUTING.md)，开发与[发版](docs/development/release-notes.md)放 `docs/development/`，对外接口放 `docs/integrations/`。完整说明只维护一处，其余入口给摘要和链接。
