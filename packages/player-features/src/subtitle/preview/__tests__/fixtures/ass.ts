/** 包含乱序、重叠台词、重复特效层和纯绘图事件的时间轴。 */
export const assTimeline = String.raw`[Script Info]
ScriptType: v4.00+
PlayResX: 640
PlayResY: 360

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:01:12.04,0:01:14.60,Default,,0,0,0,,下一句
Dialogue: 0,0:01:08.50,0:01:11.20,Default,,0,0,0,,{\b1}你好,朋友\NHello, friend
Dialogue: 1,0:01:08.50,0:01:11.20,Default,,0,0,0,,{\bord4}你好,朋友\NHello, friend
Dialogue: 0,0:01:08.50,0:01:12.00,Default,,0,0,0,,另一位说话者
Dialogue: 0,0:01:08.50,0:01:11.20,Default,,0,0,0,,{\p1}m 0 0 l 20 20
Comment: 0,0:01:08.50,0:01:11.20,Default,,0,0,0,,不显示的注释
`

export const ssaTimeline = assTimeline
  .replace('ScriptType: v4.00+', 'ScriptType: V4.00')
  .replace('Format: Layer', 'Format: Marked')
  .replace(/Dialogue: \d+,/g, 'Dialogue: Marked=0,')
