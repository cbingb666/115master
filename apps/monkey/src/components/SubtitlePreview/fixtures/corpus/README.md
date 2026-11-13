# 公开字幕回归样本

`cases.json` 固定上游提交、来源路径、SHA256、预期时间和纯文本。样本保留原始字节，包括 BOM、CR 和 CRLF。运行 `pnpm --filter @115master/monkey test src/components/SubtitlePreview/__tests__/parseSubtitleCorpus.test.ts`。

WPT 样本依据固定提交中同目录相邻 HTML 的断言和原始字幕人工核对。ids 与 ids-across-style-block 的 HTML 只断言数量和 ID，正文和时间按字幕原文核对。预览会去掉正文首尾空白，因此 whitespace-chars 的期望正文也去掉首尾空白。stylesheets 的 HTML 没有 cue 断言，该文件的两条正文按文件内容人工核对。SubtitleEdit 和 libass 的短样本按文件中的 Dialogue 或时间区间人工核对。未用解析器输出生成期望。

- SubtitleEdit 使用 MIT，见 subtitleedit/LICENSE。
- libass 使用 ISC，见 libass/COPYING。
- WPT 使用 BSD-3-Clause，见 wpt/LICENSE.md。

这些样本检验解析后的时间和对白，不证明 ASS 原始排版与字形渲染正确，也不代表电影字幕总体兼容率。

Sintel 的四份完整成片字幕来自 [Blender 官方目录](https://download.blender.org/durian/subs/) 和官方链接的 [Xiph 镜像](https://media.xiph.org/sintel/subtitles/)。每份 26 条对白，包含 GBK、UTF-16LE BOM 和 UTF-8。测试先经过实际 `convertToUtf8Blob` 再解析。期望由独立的编号、时间行和正文读取生成，每份核对连续编号 1 至 26，不调用被测解析器。

[Blender 官方分享政策](https://durian.blender.org/sharing/) 将项目在线发布的数据纳入 CC BY 3.0，适用于这三份官方中文字幕。Xiph 的英文字幕许可见随文件保存的声明。署名为 Copyright (c) Blender Foundation | durian.blender.org。原文件未修改，许可声明见 sintel/LICENSE.txt，在线声明见 [Xiph README](https://media.xiph.org/sintel/subtitles/README.txt)，许可条款见 [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)。这些源站没有 Git ref，因此用 SHA256 固定原始字节。
