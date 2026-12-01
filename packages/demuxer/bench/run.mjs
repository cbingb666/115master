function consume(create, chunks, record = false) {
  let frames = 0
  let bytes = 0
  let done = 0
  const trace = []
  const demux = create({
    onAvcFrameData({ avcFrame, rawData }) {
      frames++
      bytes += rawData.byteLength
      if (record)
        trace.push({ metadata: [avcFrame.pts, avcFrame.dts, avcFrame.duration, avcFrame.keyframe], rawData })
    },
    onConfig(config) {
      if (record)
        trace.push({ metadata: [config.codec, config.width, config.height] })
    },
    onDone() {
      done++
      if (record)
        trace.push({ metadata: ['done'] })
    },
  })
  try {
    for (let i = 0; i < chunks.length; i++) {
      demux.push(chunks[i], { done: i === chunks.length - 1, takeOwnership: true })
      if (record)
        trace.push({ metadata: ['chunk', i] })
    }
  }
  finally {
    demux.destroy()
  }
  return { frames, bytes, done, trace }
}

function check(expected, actual) {
  if (!expected.frames || !expected.bytes || !expected.done || actual.trace.length !== expected.trace.length)
    throw new Error('缺少帧、解码配置或完成事件，或事件数与 2.4.1 不同')
  expected.trace.forEach(({ metadata, rawData }, index) => {
    const event = actual.trace[index]
    if (metadata.length !== event.metadata.length || !metadata.every((value, i) => Object.is(value, event.metadata[i])))
      throw new Error(`第 ${index + 1} 个事件与 2.4.1 不同`)
    if (rawData && (event.rawData?.length !== rawData.length || !rawData.every((value, i) => value === event.rawData[i])))
      throw new Error(`第 ${index + 1} 个事件的帧数据与 2.4.1 不同`)
  })
}

function measure(create, chunks, count, expected) {
  const inputs = Array.from({ length: count }, () => chunks.map(chunk => chunk.slice(0)))
  const start = performance.now()
  for (const blocks of inputs) {
    const result = consume(create, blocks)
    if (result.frames !== expected.frames || result.bytes !== expected.bytes || result.done !== expected.done)
      throw new Error('计时期间的输出与校验阶段不同')
  }
  return (performance.now() - start) / count
}

export function compare(old, current, input) {
  /** ChunkReader.DEFAULT_LIMIT */
  const chunkSize = 188 * 2048
  const chunks = []
  for (let offset = 0; offset < input.length; offset += chunkSize)
    chunks.push(Uint8Array.from(input.subarray(offset, offset + chunkSize)).buffer)
  const expected = consume(old, chunks.map(chunk => chunk.slice(0)), true)
  check(expected, consume(current, chunks.map(chunk => chunk.slice(0)), true))
  const batch = Math.max(4, Math.min(200, Math.ceil(8_000_000 / input.length)))
  const before = []
  const after = []
  for (let run = -3; run < 9; run++) {
    const order = run % 2 ? [[old, before], [current, after]] : [[current, after], [old, before]]
    for (const [implementation, samples] of order) {
      const time = measure(implementation, chunks, batch, expected)
      if (run >= 0)
        samples.push(time)
    }
  }
  const median = samples => samples.toSorted((a, b) => a - b)[4]
  const medianBefore = median(before)
  const medianAfter = median(after)
  return { input: input.length, chunkSize, frames: expected.frames, bytes: expected.bytes, batch, before, after, medianBefore, medianAfter, speedup: medianBefore / medianAfter }
}
