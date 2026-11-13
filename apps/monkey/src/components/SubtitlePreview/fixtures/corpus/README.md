# 公开字幕回归样本

`cases.json` 固定上游提交、来源路径、SHA256、预期时间和纯文本。样本保留原始字节，包括 BOM、CR 和 CRLF。运行 `pnpm --filter @115master/monkey test src/components/SubtitlePreview/__tests__/parseSubtitleCorpus.test.ts`。

WPT 样本依据固定提交中同目录相邻 HTML 的断言和原始字幕人工核对。ids 与 ids-across-style-block 的 HTML 只断言数量和 ID，正文和时间按字幕原文核对。预览会去掉正文首尾空白，因此 whitespace-chars 的期望正文也去掉首尾空白。stylesheets 的 HTML 没有 cue 断言，该文件的两条正文按文件内容人工核对。SubtitleEdit 和 libass 的短样本按文件中的 Dialogue 或时间区间人工核对。未用解析器输出生成期望。

- SubtitleEdit 使用 MIT，见 subtitleedit/LICENSE。
- libass 使用 ISC，见 libass/COPYING。
- WPT 使用 BSD-3-Clause，见 wpt/LICENSE.md。

这些样本检验解析后的时间和对白，不证明 ASS 原始排版与字形渲染正确，也不代表电影字幕总体兼容率。

Sintel 的四份完整成片字幕来自 [Blender 官方目录](https://download.blender.org/durian/subs/) 和官方链接的 [Xiph 镜像](https://media.xiph.org/sintel/subtitles/)。每份 26 条对白，包含 GBK、UTF-16LE BOM 和 UTF-8。测试先经过实际 `convertToUtf8Blob` 再解析。期望由独立的编号、时间行和正文读取生成，每份核对连续编号 1 至 26，不调用被测解析器。

[Blender 官方分享政策](https://durian.blender.org/sharing/) 将项目在线发布的数据纳入 CC BY 3.0，适用于这三份官方中文字幕。Xiph 的英文字幕许可见随文件保存的声明。署名为 Copyright (c) Blender Foundation | durian.blender.org。原文件未修改，许可声明见 sintel/LICENSE.txt，在线声明见 [Xiph README](https://media.xiph.org/sintel/subtitles/README.txt)，许可条款见 [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)。这些源站没有 Git ref，因此用 SHA256 固定原始字节。

## 疑难与多语言扩展

第二轮增加20种语言的完整Sintel字幕，包含阿拉伯语、希伯来语、波斯语、俄语、法语、日语、韩语、泰语、孟加拉语、马拉雅拉姆语、旁遮普语、越南语、土耳其语、希腊语、波兰语、乌克兰语、保加利亚语、匈牙利语、德语和西班牙语。原始529个事件中，马拉雅拉姆语末尾2条结束早于开始，保留原文件但不算有效cue。其余527条逐条比较时间和Unicode正文。字幕中的缺空行、重复编号、RTL标记、组合符号和零宽连接符均原样保留。

`recovery.json` 的22组输入依据固定提交的 SubtitleEdit 与 pysubs2 测试，逐项记录来源及行号。pysubs2 使用MIT，见pysubs2/LICENSE。ASS示例将对白替换为虚构文本，不复制歌词；预览期望按起始时间排序，负时间排除。

短小数存在不同工具约定。项目将逗号或点后的1至3位小数解释为十进制秒，不推测帧率。因此 `0:0:1,5` 到 `0:0:2,25` 的项目期望是1.5到2.25秒，与部分SubtitleEdit断言不同。冒号和分号后的非三位末段可能是帧数，不无依据换算。

SRT以时间锚点恢复，正文内空行不会结束cue。未知帧率、不可辨认时间、倒置区间不虚构修复。数字对白与序号在某些无分隔输入中完全同形时仍有歧义，解析器利用分隔和连续编号尽量保留对白。

原样ASS渲染与纯文本解析共用有序文档读取。仅规范化事件的字段与时间，保留样式、层、边距、Effect、原始覆盖标签、绘图和附件；SSA样式单独适配。损坏声明不会清空最后可用布局，没有可用声明时只对完整标准字段和有效时间尝试默认布局。Format尾部多余逗号可以恢复，内部空列不自行搬移。

编码候选通过原生严格解码后才采用。ISO-8859-8候选严格失败时会尝试Windows-1255，弥补探测库仅按C1字节区分两者的缺口。自动探测仍可能遇到同字节不同语言都能成立的歧义；逐句期望是这批样本的证据，不是对任意编码的正确率承诺。

供原样渲染的规范副本统一使用LF换行，避免第三方渲染器忽略裸CR文件。原始下载和语料字节保持不变，附件正文和作者字段不因换行规范化丢失。
