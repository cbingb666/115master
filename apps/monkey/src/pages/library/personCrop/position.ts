interface DetectionBox {
  x: number
  y: number
  width: number
  height: number
  score: number
}

function overlaps(a: DetectionBox, b: DetectionBox) {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  const area = Math.max(0, width) * Math.max(0, height)
  return area > 0.45 * (a.width * a.height + b.width * b.height - area)
}

function cropPosition(center: number, crop: number) {
  const start = Math.max(0, Math.min(1 - crop, center - crop / 2))
  return Math.round(100 * start / (1 - crop))
}

/** 人脸坐标已映回原图。优先保留占画面面积最大的可信人脸。 */
export function facePosition(boxes: DetectionBox[], aspect: number): number | undefined {
  const faces: DetectionBox[] = []
  for (const box of [...boxes].sort((a, b) => b.score - a.score)) {
    if (!faces.some(other => overlaps(other, box)))
      faces.push(box)
  }
  const area = (box: DetectionBox) => box.width * box.height
  const main = faces.sort((a, b) => area(b) - area(a))[0]
  if (!main)
    return

  const crop = 2 / 3 / aspect
  const comparable = faces.filter(face => area(face) >= 0.6 * area(main))
  const left = Math.min(...comparable.map(face => face.x))
  const right = Math.max(...comparable.map(face => face.x + face.width))
  /** 多个可辨认的人脸能够一起放入画面时，保留合照。 */
  const center = right - left <= crop ? (left + right) / 2 : main.x + main.width / 2
  return cropPosition(center, crop)
}

/** 输出 2:3 海报的 object-position 横向百分比。100 同时表示无法判断时的右裁。 */
export function posterPosition(boxes: DetectionBox[], aspect: number): number {
  const people: DetectionBox[] = []
  const candidates = boxes.filter(box => box.score >= 0.6 && box.height >= 0.25 && box.width * box.height >= 0.06)
  for (const box of candidates.sort((a, b) => b.score - a.score)) {
    if (!people.some(other => overlaps(other, box)))
      people.push(box)
  }
  const main = people.sort((a, b) => b.width * b.height - a.width * a.height)[0]
  if (!main)
    return 100
  const center = main.x + main.width / 2
  // 比较单人，防止封底的多个小格累加超过封面主角。
  if (people.some(other =>
    (other.x + other.width / 2 - 0.5) * (center - 0.5) < 0
    && other.width * other.height >= main.width * main.height * 0.8)) {
    return 100
  }

  const crop = 2 / 3 / aspect
  if (crop < 0.55 * main.width)
    return 100

  return cropPosition(center, crop)
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x))

/** YuNet 在三个步长网格上输出分类、目标置信度和四个框参数。 */
export function faceBoxes(prediction: Float32Array, size: number): DetectionBox[] {
  const boxes: DetectionBox[] = []
  let offset = 0
  for (const stride of [8, 16, 32]) {
    const grid = size / stride
    for (let i = 0; i < grid * grid; i++, offset += 6) {
      const score = Math.sqrt(sigmoid(prediction[offset]) * sigmoid(prediction[offset + 1]))
      if (score < 0.82)
        continue
      const width = Math.exp(prediction[offset + 4]) * stride
      const height = Math.exp(prediction[offset + 5]) * stride
      if (width < 10 || height < 10)
        continue
      const x = (i % grid + prediction[offset + 2]) * stride - width / 2
      const y = (Math.floor(i / grid) + prediction[offset + 3]) * stride - height / 2
      boxes.push({ x, y, width, height, score })
    }
  }
  return boxes
}

/** 将带留边的模型输入坐标反投影到原图，包含旋转后人脸框的四角。 */
export function faceProjection(width: number, height: number, size: number, angle: number) {
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const absCos = Math.abs(cos)
  const absSin = Math.abs(sin)
  const scale = size / Math.max(absCos * width + absSin * height, absSin * width + absCos * height)
  function toSource(box: DetectionBox): DetectionBox[] {
    const dx = box.x + box.width / 2 - size / 2
    const dy = box.y + box.height / 2 - size / 2
    const x = 0.5 + (cos * dx + sin * dy) / (scale * width)
    const y = 0.5 + (cos * dy - sin * dx) / (scale * height)
    if (x < 0 || x > 1 || y < 0 || y > 1)
      return []
    const halfWidth = (absCos * box.width + absSin * box.height) / (2 * scale * width)
    const halfHeight = (absSin * box.width + absCos * box.height) / (2 * scale * height)
    const left = Math.max(0, x - halfWidth)
    const top = Math.max(0, y - halfHeight)
    return [{
      x: left,
      y: top,
      width: Math.min(1, x + halfWidth) - left,
      height: Math.min(1, y + halfHeight) - top,
      score: box.score,
    }]
  }
  return { cos, sin, scale, toSource }
}

/** FastestDet 每格给出目标分数、四个框参数和 80 个 COCO 类别，person 是第 0 类。 */
export function personBoxes(prediction: Float32Array) {
  const boxes: DetectionBox[] = []
  const grid = 14
  for (let i = 0; i < grid * grid; i++) {
    const row = prediction.subarray(i * 85, (i + 1) * 85)
    const object = sigmoid(row[0])
    if (object < 0.4)
      continue
    const person = 1 / row.subarray(5).reduce((sum, value) => sum + Math.exp(value - row[5]), 0)
    const score = object ** 0.6 * person ** 0.4
    if (person < 0.5 || score < 0.6)
      continue
    const width = sigmoid(row[3])
    const height = sigmoid(row[4])
    const x = (i % grid + Math.tanh(row[1])) / grid - width / 2
    const y = (Math.floor(i / grid) + Math.tanh(row[2])) / grid - height / 2
    boxes.push({ x, y, width, height, score })
  }
  return boxes
}
