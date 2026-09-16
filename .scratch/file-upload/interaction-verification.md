# 上传任务中心交互验证

实现起点：`c2dc91964671a5cd6ee540abe8e726b517bb3a90`。
规格：[interaction.md](./interaction.md)。

## 验证结果

- 公共上传队列：17 项通过。新增批次目标持久化、暂停与失败重试分离、部分文件匹配、目录映射保留、重新上传源文件校验与实际目标路径测试。
- 上传 Storybook：Panel 14 项、Window 6 项、Dropzone 8 项通过，覆盖深浅主题；新增行为先观察失败后实现。
- Monkey 全量 Storybook 在复核修正前 144 项通过；复核后的上传变更使用上述定向测试验证。
- Monkey 类型检查、变更文件 lint、生产构建、静态 Storybook 构建与显式测试索引校验通过。
- 上传相关 5 个父 Canvas 场景通过初次进入、刷新和切换返回检查；窗口就绪定位器改为明确的 Story 输出元素。
- Chrome 实际查看深色上传面板的批次折叠/展开和桌面浮窗，布局可读，无操作遮挡。

完整验证未全绿：Monkey 单测 365 项通过、1 项失败，仍为未修改的 `FileItemThumbnail.test.ts:88` 对 `bg-black` 的既有断言；全量父 Canvas 两次在 `app-trashitem--cards` 的列表数量断言失败。本次未修改回收站或缩略图实现。

真实云端验收仍见 [manual-verification.md](./manual-verification.md)，本轮未上传真实文件。

## Standards

初审 1 项，已关闭：补齐分类控件的方向键、Home/End、焦点和 roving tabindex，并恢复 Story 中的 Enter 操作断言。复核未发现新增规范问题。

## Spec

初审 2 项，均已关闭：剩余时间排除取消及未调度任务，恢复后重新采样；取消目录时确认后代影响范围。另补齐重新上传的原文件校验、实际父目录及重命名路径。复核未发现新增规格问题。

总结：Standards 剩余 0 项，Spec 剩余 0 项；全量验证限制如上。
