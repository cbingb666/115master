/**
 * 将 SRT 格式转换为 VTT 格式
 */
export function srtToVtt(srt: string): string {
  let vtt = 'WEBVTT\n\n'
  const timing = /^[ \t]*(\d+)(:\d{2}:\d{2})[,.](\d{3})[ \t]*-->[ \t]*(\d+)(:\d{2}:\d{2})[,.](\d{3})[ \t]*$/

  const blocks = srt.replace(/\r\n?/g, '\n').split(/\n\s*\n/)

  for (const block of blocks) {
    const lines = block.trim().split('\n')
    for (const [index, line] of lines.entries()) {
      const match = line.match(timing)
      if (!match)
        continue

      const [, startHours, startClock, startMilliseconds, endHours, endClock, endMilliseconds] = match
      const text = lines.slice(index + 1).join('\n').replace(/-->/g, '--&gt;')
      if (text.trim()) {
        const start = `${startHours.padStart(2, '0')}${startClock}.${startMilliseconds}`
        const end = `${endHours.padStart(2, '0')}${endClock}.${endMilliseconds}`
        vtt += `${start} --> ${end}\n${text}\n\n`
      }
      break
    }
  }

  return vtt
}
