# 回收站实现记录

- 分支：b。
- 起点：809812463252989b5eb8f1a862b764fdc813bd0f。
- 规格：spec.md；需求讨论：requirements.md。
- 用户已授权 implement：按既定测试接缝开发，完整验证后进行 Standards / Spec 双轴审查，提交当前分支。
- 本次已有的工作区文档变化属于同一需求讨论，应随实现提交。

## 验证记录

- 入口与条目信息：E2E Red（缺少回收站侧栏入口），Green（1 个测试通过）。大小显示沿用现有格式 1.00 KB。
- 首次 Chromium 启动受沙箱限制，使用已获自动审核允许的提升权限运行离线 E2E。
- 回收站路由需同步维护 Vue Router 的具名路由类型。
- 浏览与选择：分页 / 卡片 / 无限滚动 / 排序的 Red → Green 完成，3 条 E2E 通过。
- 安全密钥状态：公开 User API 的 Red → Green 完成，3 个契约场景通过。
- 单项右键还原与批量确认还原：Red → Green 完成，E2E 通过。
- 发现现有 normalizeResponse 对普通业务 state=false 仍返回对象；回收站需检查归一化后的 state / message，不能依赖所有失败都会抛异常。
- 彻底删除与清空：Red → Green 完成，密钥错误保留弹窗、按项范围与清空请求均通过 E2E。
- 还原中自动跟进：Red → Green 完成，5 秒刷新、一分钟上限及手动刷新通过 E2E。
- 提交超时：Red → Green 完成；测试发现 Modal 中 Escape 会透传到 CollectionSelection，已在弹窗 / 锁定期间暂停列表交互容器，保证失败后保留选择。
- 空页回退：Red → Green 完成；末页最后一项还原后回到最近有效页。
- 手机交互与错误重试：Red → Green 完成；滚动后的操作使用现有 FloatingDock / ActionBar，刷新成功后清除过期错误。
- 新组件已提供 CSF Next Stories、显式交互测试及 inertness 登记；明暗主题共 26 项检查通过。
- ESLint 格式化暴露 JSX 数量文案空格被改变的问题，已改为完整模板字符串保护显示契约。
- 审查回归：跨页还原保护、整体失败后的部分执行核对、核对期间的提交锁、后台发现状态立即禁用选择、列表总数不变但条目前移，均通过真实页面先验证 Red 再实现。
- 已知还原任务通过重叠锚点核对跨批次范围，不能安全推进时保留清空保护；后台观测也约束当前页的条目操作。
- 弹窗失败后同步剩余范围；核对失败时留在弹窗提供刷新入口；传输结果未知时回到页面核对。关闭动画期间不渲染重复的刷新入口。
- 新侧栏入口改变了主导航末项，原快捷入口间距测试已改为测量回收站与快捷入口之间的间距。
- Standards / Spec 双轴审查完成并复审通过，见 [review.md](./review.md)。

## 最终验证

- `pnpm lint`：通过。
- `pnpm verify`：通过，包含全包类型检查、单测与 Storybook 浏览器测试、业务 E2E、两套静态 Storybook 构建与索引校验。
- 单测与 Storybook：1,355 项通过；其中 Monkey 266 项、Drive115 148 项。
- 业务 E2E：182 项全部通过，其中回收站 22 项。
- Standards / Spec 独立审查及修复后复审通过；本次实现、测试和需求文档一并提交当前分支。

## 接口证据

- 官方首页引用的网盘核心脚本：https://cdnres.115.com/site/static/js/wl_disk2014/min/core-min.js 。
- 该脚本确认密钥状态端点 `/app/1.0/web/8.2/user/security_key_status`，读取 `data.is_new` / `data.is_set`。
- 官方设置入口使用 `https://115.com/?nav=safe&mode=my_set&open=superpwd`；旧密钥重置使用 `open=forgot_superpwd`。
- 该脚本确认还原传 `rid[index]`，按项删除传这些 ID 和 password，清空仅传 password。
- [p115client 自身接口文档](https://p115client.readthedocs.io/en/latest/reference/module/client.html#p115client.client.P115Client.recyclebin_list) 指明回收站排序请求字段为 `o=dtime`；仓库原文档误写为 `order`，后者是响应字段。已通过 E2E 外部请求断言保护并修正。
