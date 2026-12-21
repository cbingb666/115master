type TF = typeof import('@tensorflow/tfjs')

async function check(data: ArrayBuffer, digest: string) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  if (Array.from(hash, n => n.toString(16).padStart(2, '0')).join('') !== digest)
    throw new Error('RETVec v1 校验失败')
}

export async function loadRetvec(tf: TF, graph: ArrayBuffer, weights: ArrayBuffer) {
  if (tf.version.tfjs !== '4.22.0')
    throw new Error('TFJS 版本不兼容')
  await check(graph, '50e05946b4a8cd724ff683a291d8cefb69c08f4cf9cf313242a890c43ef53a6e')
  await check(weights, 'd6b63b479e2777797ec606a732afc166949cd9d910503d0756e5a087f0b80491')
  const json = JSON.parse(new TextDecoder().decode(graph))
  const model = await tf.loadGraphModel(tf.io.fromMemory({
    ...json,
    weightSpecs: json.weightsManifest[0].weights,
    weightData: weights,
  }))

  function embed(names: string[]) {
    const vectors = names.map(() => Array.from({ length: 256 }, () => 0))
    const input = new Float32Array(64 * 16 * 24)
    const owners: number[] = []
    function flush() {
      const rows = owners.length
      tf.tidy(() => {
        const x = tf.tensor3d(input.subarray(0, rows * 384), [rows, 16, 24])
        const y = model.predict(x) as import('@tensorflow/tfjs').Tensor
        if (y.rank !== 2 || y.shape[0] !== rows || y.shape[1] !== 256)
          throw new Error('RETVec 输出维度异常')
        const data = y.dataSync()
        owners.forEach((owner, i) => {
          for (let j = 0; j < 256; j++)
            vectors[owner][j] += data[i * 256 + j]
        })
      })
      owners.length = 0
      input.fill(0)
    }
    names.forEach((name, i) => {
      if (!name.length)
        throw new Error('缺少文件名')
      // 对齐 retvecjs 的 UTF-16 码元和 24 位大端编码，每块独立补零。
      for (let start = 0; start < name.length; start += 16) {
        for (let j = start; j < Math.min(start + 16, name.length); j++) {
          const offset = owners.length * 384 + (j - start) * 24
          const unit = name.charCodeAt(j)
          for (let bit = 0; bit < 16; bit++)
            input[offset + 23 - bit] = (unit >>> bit) & 1
        }
        owners.push(i)
        if (owners.length === 64)
          flush()
      }
    })
    if (owners.length)
      flush()
    return vectors.map((v, i) => v.map(n => n / Math.ceil(names[i].length / 16)))
  }

  return { embed, dispose: () => model.dispose() }
}
