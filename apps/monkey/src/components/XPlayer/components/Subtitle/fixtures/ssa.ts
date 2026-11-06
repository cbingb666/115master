/** SSA V4：与用户文件相同的零分辨率、空样式表和 Marked 事件结构。 */
export const ssa = `[Script Info]
ScriptType: V4.00
PlayResX: 0
PlayResY: 0

[v4 Styles]
Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,TertiaryColour,BackColour,Bold,Italic,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,AlphaLevel,Encoding

[Events]
Format: Marked,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text
Dialogue: Marked=0,0:00:01.00,0:00:05.00,Default,NTP,0000,0000,0000,,SSA 字幕,包含逗号\\N第二行
Dialogue: Marked=0,0:00:06.00,0:00:09.00,Default,NTP,0000,0000,0000,,SSA 后续字幕
`

export const styledSsa = ssa.replace('[Events]', `Style: Default,Arial,28,65535,255,16711680,255,0,0,1,2,1,6,20,20,20,0,1

[Events]`)
