# UI/UX 提炼记录

记录日期：2026-10-30。目标是从当前设计中筛选长期有效的判断，供 [UI/UX 设计原则](../../docs/agents/ui-ux-principles.md)制定与复审使用。

## 方法与边界

团队分别审计视觉基础、应用交互与规范结构，再交叉审阅原则是否被证据支持。抽样覆盖主题、表面、输入、按钮、导航、浮层、文件浏览、上传、设置、字幕和错误恢复。

本次阅读源码、Story 和已有测试，没有启动浏览器、执行测试或进行截图目检。下文的“保留”表示值得提炼的局部设计，不代表整个组件合规；测试引用只证明存在相应验证设计，不表示本次运行通过。行号对应本次审计时的源码。

## 值得保留的设计

| 当前实例与证据 | 提炼的长期原则 | 不进入抽象规范的细节 |
| --- | --- | --- |
| [主题](../../packages/ui/src/styles/themes.css)与[动效 token](../../packages/ui/src/styles/tokens.css)按语义命名 | 公共视觉决策表达用途，集中维护取值 | 当前色值、曲线和 token 全集 |
| [surface.css](../../packages/ui/src/styles/surface.css)（1–20 行）统一表面；[Input.css](../../packages/ui/src/components/Input/Input.css)（180 行起）提供嵌入表面 | 同一区域由一个层级拥有背景、边界与阴影，背景变化下保持对比 | 材质类名、具体阴影；不透明选择由 ADR-0016 持有 |
| [Input.css](../../packages/ui/src/components/Input/Input.css)（24–88 行）统一尺寸与状态几何；[Input Stories](../../packages/ui/src/components/Input/Input.stories.ts)提供对齐场景 | 密度成组变化，焦点与校验不推动布局 | 像素表与变体参数 |
| [ResponsiveMenu](../../packages/ui/src/components/ResponsiveMenu/ResponsiveMenu.tsx)（157 行起）按视口改变承载形式；[NavigationStack.css](../../packages/ui/src/components/NavigationStack/NavigationStack.css)表达前进与返回方向 | 响应式保留任务语义，动效解释结构 | 当前断点、位移与时长 |
| [Button](../../packages/ui/src/components/Button/Button.tsx)（144 行起）保留原生按钮；[Input](../../packages/ui/src/components/Input/Input.tsx)保留原生属性与输入法处理 | 公共包装不牺牲平台语义 | 当前框架与透传实现 |
| [文件浏览器宿主](../../apps/monkey/src/components/FileBroswer/FileBroswer.tsx)（35–49、101–127 行）与 [FileBrowserView](../../apps/monkey/src/components/FileBroswer/FileBrowserView.tsx)（235–257 行）保留访问状态 | 返回恢复工作上下文，隐藏访问不能覆盖当前意图 | 缓存结构、history 标记、组件保活方式 |
| [SubtitleSearch](../../apps/monkey/src/components/XPlayer/components/Controls/SubtitleSearch.vue)（53–80、126–158 行）区分预览和使用，返回恢复位置 | 查看不提交，应用有明确意图，返回恢复焦点与滚动 | 字幕来源和播放器结构 |
| [useSubtitleSearch](../../apps/monkey/src/components/XPlayer/hooks/useSubtitleSearch.ts)（15–56 行）取消旧请求并拒绝迟到结果；[已有测试](../../apps/monkey/src/components/XPlayer/hooks/__tests__/useSubtitleSearch.test.ts)（16–49 行）覆盖取消、局部失败与离开后的迟到响应，本次未运行 | 异步结果归属于发起它的任务与上下文 | AbortController 等技术选择 |
| [UploadPanel](../../apps/monkey/src/components/Uploads/UploadPanel.vue)（50–59、116–143、182–203 行）区分作用范围、说明取消后果、按原因提供恢复 | 范围可见，授权、重试与核对不能混为一谈 | 具体分类、状态枚举和每批条目数量 |
| [PreferencesContent](../../apps/monkey/src/components/Preferences/PreferencesContent.tsx)（76–155 行）与 [PreferencesDialog](../../apps/monkey/src/components/Preferences/PreferencesDialog.tsx)保持桌面与移动任务结构 | 可以重排承载方式，不丢失层级和当前任务 | 双栏比例、Dialog size |
| [KeyRecorder](../../apps/monkey/src/components/XPlayer/components/Shortcuts/components/KeyRecorder.vue)（140–245 行）具有显式录入、取消和提交边界 | 聚焦不等于修改，取消不提交半成品 | 快捷键槽位、录制 token |
| [FileBrowserView](../../apps/monkey/src/components/FileBroswer/FileBrowserView.tsx)（798–834 行）提供原地重试、错误详情和不可选原因 | 失败保留恢复入口，技术详情按需查看 | 原因目前主要在可访问名称中，可见解释仍有不足 |

## 待收敛的存量偏差

以下是本次识别的设计偏差，供后续相关改动评审。本次未修改运行行为、创建 issue 或承诺这些问题已经修复。

| 模式与证据 | 为什么不应继承 | 后续设计方向 |
| --- | --- | --- |
| [ActionMenu](../../packages/ui/src/components/ActionMenu/ActionMenu.tsx)（131 行）hint 使用 `opacity-50`；[Empty](../../packages/ui/src/components/Empty/Empty.tsx)（122 行）和 [StatusFeedback](../../packages/ui/src/components/StatusFeedback/StatusFeedback.tsx)（120 行）使用半透明内容色 | 次级内容可读性随承载背景变化，与已有次级文字规范不一致 | 采用语义化前景色，在真实主题与背景上检查对比；不能仅由代码判定具体对比度不达标 |
| [StatusFeedback](../../packages/ui/src/components/StatusFeedback/StatusFeedback.tsx)（168 行起）重试直接继承 `props.status` 色彩 | 失败状态与恢复动作的后果被混为一谈 | 错误消息保留严重程度，重试按恢复动作层级表达 |
| [Button](../../packages/ui/src/components/Button/Button.tsx)（155 行）active 仅映射视觉类 | 若调用方将它直接当作切换状态，辅助技术得不到持续状态 | 调用方根据实际模式提供选择或切换语义；Button 的 active API 本身不是缺陷证明 |
| [Modal 服务](../../packages/ui/src/components/Modal/service.tsx)（514–545 行）在取消按钮有焦点时仍拦截 Enter 确认；[对应 Story](../../packages/ui/src/components/Modal/ModalService.stories.ts)（403–469 行）明确记录并测试此行为 | 与焦点动作可预测及危险操作风险控制存在张力 | 作为待复审的公共契约处理，同步契约、实现、消费者和测试；不能只在新规范中宣称已改变 |
| [useDeleteAction](../../apps/monkey/src/hooks/useDriveAction/useDeleteAction.ts)（12–16 行）仅显示“提示 / 确定删除吗？” | 缺少对象、数量和后果，无法支持可靠判断 | 以具体动作、对象和实际恢复能力组织确认；对照 UploadPanel 的范围说明 |
| [useMoveAction](../../apps/monkey/src/hooks/useDriveAction/useMoveAction.tsx)（118–140 行）默认勾选提升后删除原目录，包含剩余内容 | 主要操作捆绑了额外破坏性后果 | 附带删除须主动选择，并明确范围 |
| [useMoveAction](../../apps/monkey/src/hooks/useDriveAction/useMoveAction.tsx)（92–103 行）成功前调用 `onConfirm`；[drive.tsx](../../apps/monkey/src/pages/drive/drive.tsx)（371–374 行）传入退出选择模式 | 用户确认与操作完成混淆，失败可能先失去选择上下文 | 成功后收尾，失败保留选择和恢复路径 |
| [errorFeedback](../../apps/monkey/src/utils/errorFeedback.ts)（17–24、39–63 行）以技术错误为主消息，查看详情自动复制并连续 alert | 主要反馈不帮助恢复；查看行为暗含覆盖剪贴板的副作用 | 主反馈面向任务，详情按需展开；复制具有独立、明确的入口 |
| [FileBrowserView](../../apps/monkey/src/components/FileBroswer/FileBrowserView.tsx)（814–834 行）不可选原因主要进入可访问名称 | 语义声明不能替代视觉用户所需的原因解释 | 在影响选择判断时提供可发现的可见说明，并保持键盘与辅助技术路径 |

## 文档取舍

- 设计原则集中在一份文档中，涵盖交互要求、文案和评审标准，旧《UI 编码规范》废弃。组件参数与具体值按已有契约和源码查阅；本记录仅保留审计证据。
- [ADR-0016](../../docs/adr/0016-remove-glass-material.md)已取代旧 Glass 选择，不能从历史 ADR 恢复已废弃材质。
- Monkey Context 原先把 Dialog 取消写为 `soft`，与 [Modal 服务](../../packages/ui/src/components/Modal/service.tsx)（811 行）的 `ghost` 不一致，本次同步这处文档漂移。
- 无障碍最低基线引用 W3C 的[文本对比度](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)、[目标尺寸](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)和[模态焦点模式](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)，不将项目某个控件的当前尺寸提升为通用合格线。
- 本记录是抽样审计快照，不是逐页面验收报告或长期问题清单。后续修复应更新对应契约与实例，不依赖本记录推断实时实现状态。
